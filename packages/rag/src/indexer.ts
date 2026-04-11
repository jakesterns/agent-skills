/**
 * indexer.ts — High-level RagIndex orchestrator
 *
 * Implements the RagIndex interface from types.ts. The orchestrator owns
 * three collaborators:
 *
 *   1. EmbeddingProvider — turns text into vectors (local or cloud)
 *   2. VectorStore       — persists vectors and runs similarity search
 *   3. Chunker           — slices skill.md / reference.md into ChunkInputs
 *
 * The class is a thin coordinator. All real work happens in the
 * collaborators, which keeps each unit independently testable and lets us
 * swap implementations (e.g. JSON store instead of LanceDB) without
 * touching the indexer logic.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type LibraryPaths,
  type RagConfig,
  type ReferenceEntry,
  type SecretBackend,
  type SkillEntry,
  readManifest,
} from '@agent-skills/core';
import type {
  ChunkInput,
  ChunkRecord,
  EmbeddingProvider,
  RagIndex,
  ResolvedTier,
  SearchOptions,
  SearchResult,
} from './types.js';
import { chunkReference, chunkSkill } from './chunker.js';
import { createEmbeddingProvider, resolveTier } from './embeddings/provider.js';
import { openStore, type VectorStore } from './store.js';

// ============================================================
// Public factory
// ============================================================

export interface CreateRagIndexOptions {
  paths: LibraryPaths;
  secrets: SecretBackend;
  config: RagConfig;
  /** Override cache dir for the local model */
  modelCacheDir?: string;
  /**
   * External embedding provider for the lm-fallback tier (vscode.lm).
   * Injected by the extension when the user opts to use their existing
   * AI extension instead of installing the native model.
   */
  externalLmProvider?: import('./types.js').EmbeddingProvider;
}

/**
 * Build a RagIndex instance ready for use. The local model is NOT loaded
 * here — it's lazy-initialized on the first `embedBatch()` call to keep
 * activation snappy.
 */
export async function createRagIndex(options: CreateRagIndexOptions): Promise<RagIndex> {
  const { paths, secrets, config } = options;

  // Pick the embedding tier based on what credentials exist
  const forceTier = config.default_model === 'auto' ? undefined : config.default_model;
  const tier = await resolveTier(secrets, { forceTier });

  const provider = await createEmbeddingProvider(secrets, {
    cacheDir: options.modelCacheDir ?? join(paths.indexDir, 'models'),
    forceTier,
    externalLmProvider: options.externalLmProvider,
  });

  // Open or create the LanceDB table at the resolved dimensionality
  const store = await openStore({
    indexDir: paths.indexDir,
    dim: tier.dim,
    modelId: tier.modelId,
  });

  return new RagIndexImpl(paths, config, provider, store, tier);
}

// ============================================================
// Implementation
// ============================================================

class RagIndexImpl implements RagIndex {
  // store is intentionally not readonly because reindexAll() drops and
  // recreates the underlying table, which yields a fresh handle
  private store: VectorStore;

  constructor(
    private readonly paths: LibraryPaths,
    private readonly config: RagConfig,
    private readonly provider: EmbeddingProvider,
    initialStore: VectorStore,
    private readonly tier: ResolvedTier,
  ) {
    this.store = initialStore;
  }

  async isReady(): Promise<boolean> {
    return true;
  }

  async chunkCount(): Promise<number> {
    return this.store.count();
  }

  // ============================================================
  // Index a single skill
  // ============================================================

  async indexSkill(skill: SkillEntry, content: string): Promise<void> {
    if (!this.config.enabled) return;

    const chunks = chunkSkill(skill, content, {
      chunkSize: this.config.chunk_size,
      chunkOverlap: this.config.chunk_overlap,
    });
    if (chunks.length === 0) return;

    // Always remove the existing entries for this skill first so re-indexing
    // a renamed-or-recategorized skill doesn't leave dangling chunks behind
    await this.store.removeBy({ name: skill.name, type: 'skill' });

    const records = await this.embedChunks(chunks);
    await this.store.addRecords(records);
  }

  // ============================================================
  // Index a single reference
  // ============================================================

  async indexReference(ref: ReferenceEntry, content: string): Promise<void> {
    if (!this.config.enabled) return;

    const chunks = chunkReference(ref, content, {
      chunkSize: this.config.chunk_size,
      chunkOverlap: this.config.chunk_overlap,
    });
    if (chunks.length === 0) return;

    await this.store.removeBy({
      name: ref.name,
      type: 'reference',
      category: ref.topic,
    });

    const records = await this.embedChunks(chunks);
    await this.store.addRecords(records);
  }

  // ============================================================
  // Removal
  // ============================================================

  async removeSkill(name: string): Promise<void> {
    if (!this.config.enabled) return;
    await this.store.removeBy({ name, type: 'skill' });
  }

  async removeReference(name: string, topic?: string): Promise<void> {
    if (!this.config.enabled) return;
    await this.store.removeBy({ name, type: 'reference', category: topic });
  }

  // ============================================================
  // Query
  // ============================================================

  async findSkills(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    if (!this.config.enabled) return [];

    const vectors = await this.provider.embedBatch([query]);
    if (!vectors || vectors.length === 0) {
      console.warn('[agent-skills] embedBatch returned empty result — semantic search unavailable');
      return [];
    }
    const vector = vectors[0]!;

    return this.store.search(vector, {
      limit: options.limit ?? 10,
      type: options.type ?? 'any',
      category: options.category,
      minScore: options.minScore ?? this.config.min_score,
    });
  }

  // ============================================================
  // Bulk reindex
  // ============================================================

  async reindexAll(): Promise<{ indexed: number; failed: number }> {
    if (!this.config.enabled) return { indexed: 0, failed: 0 };

    let manifest;
    try {
      manifest = readManifest(this.paths.manifest);
    } catch (err) {
      throw new Error(`Failed to read manifest for reindex: ${(err as Error).message}`);
    }

    let indexed = 0;
    let failed = 0;

    // Wipe the store first so we don't double-index existing entries
    await this.store.dropAll();
    this.store = await openStore({
      indexDir: this.paths.indexDir,
      dim: this.tier.dim,
      modelId: this.tier.modelId,
    });

    for (const skill of manifest.skills) {
      try {
        const skillFile = join(this.paths.root, skill.path);
        if (!existsSync(skillFile)) {
          failed++;
          continue;
        }
        const content = readFileSync(skillFile, 'utf8');
        await this.indexSkill(skill, content);
        indexed++;
      } catch {
        failed++;
      }
    }

    for (const ref of manifest.references) {
      try {
        const refFile = join(this.paths.root, ref.install_path);
        if (!existsSync(refFile)) {
          failed++;
          continue;
        }
        const content = readFileSync(refFile, 'utf8');
        await this.indexReference(ref, content);
        indexed++;
      } catch {
        failed++;
      }
    }

    return { indexed, failed };
  }

  async close(): Promise<void> {
    if (this.provider.dispose) {
      await this.provider.dispose();
    }
    await this.store.close();
  }

  // ============================================================
  // Internals
  // ============================================================

  /**
   * Embed a batch of chunks and decorate them with the metadata fields
   * the store expects (vector, embeddedAt, embeddingModel).
   */
  private async embedChunks(chunks: ChunkInput[]): Promise<ChunkRecord[]> {
    const texts = chunks.map((c) => c.chunkText);
    const vectors = await this.provider.embedBatch(texts);
    const embeddedAt = new Date().toISOString();

    return chunks.map((chunk, i) => ({
      ...chunk,
      vector: vectors[i] ?? new Float32Array(this.tier.dim),
      embeddedAt,
      embeddingModel: this.provider.modelId,
    }));
  }
}
