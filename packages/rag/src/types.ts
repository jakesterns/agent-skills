/**
 * @agent-skills/rag — type definitions
 *
 * The retrieval engine is intentionally generic about the embedding backend
 * and the underlying vector store. The types in this file define the
 * contract every backend must satisfy and the shape of the records that
 * flow through the indexer and query layer.
 *
 * The actual data flow is:
 *
 *   Skill on disk
 *      │
 *      ▼  chunker.ts splits skill.md into ChunkInput records
 *   ChunkInput[]
 *      │
 *      ▼  EmbeddingProvider.embedBatch() turns text → vectors
 *   ChunkRecord[] (now with `vector` populated)
 *      │
 *      ▼  store.ts adds them to LanceDB
 *   LanceDB
 *      │
 *      ▼  query.ts embeds the query and runs vector search
 *   SearchResult[]
 */

import type { SkillEntry, ReferenceEntry } from '@agent-skills/core';

// ============================================================
// Configuration (mirrors RagConfig in @agent-skills/core)
// ============================================================

export type EmbeddingTier =
  // Cloud providers (highest quality, require API key)
  | 'voyage'          // Voyage AI voyage-3 (1024 dim, highest quality)
  | 'openai'          // OpenAI text-embedding-3-small (1536 dim)
  | 'cohere'          // Cohere embed-v3 (1024 dim)
  | 'google'          // Google text-embedding-004 (768 dim)
  | 'mistral'         // Mistral mistral-embed (1024 dim)
  | 'jina'            // Jina AI jina-embeddings-v3 (1024 dim, best free tier)
  | 'together'        // Together AI bge-large-en-v1.5 (1024 dim)
  | 'fireworks'       // Fireworks AI (1024 dim)
  | 'openrouter'      // OpenRouter embedding proxy (varies)
  | 'huggingface'     // Hugging Face Inference API (varies)
  | 'azure-openai'    // Azure OpenAI (1536 dim)
  | 'cloudflare'      // Cloudflare Workers AI (1024 dim)
  // Local providers (free, no API key)
  | 'ollama'          // Local Ollama (nomic-embed-text, 768 dim)
  | 'lm-studio'       // Local LM Studio (768 dim)
  | 'local'           // Bundled all-MiniLM-L6-v2 (384 dim, default)
  | 'lm-fallback';    // VS Code LLM extensions as retriever (384 dim)

export interface ResolvedTier {
  tier: EmbeddingTier;
  /** Identifier the store records on each chunk */
  modelId: string;
  /** Vector dimensionality */
  dim: number;
}

// ============================================================
// Chunking
// ============================================================

/**
 * One pre-embed text record produced by the chunker. The fields here are
 * everything the indexer needs to construct a ChunkRecord later (after
 * embedding) without re-reading the source file.
 */
export interface ChunkInput {
  /** Stable primary key, e.g. "skill:code-review:typescript:0" */
  id: string;
  /** "skill" or "reference" */
  type: 'skill' | 'reference';
  /** Skill name OR reference filename */
  name: string;
  /** Category (skills) or topic (references) */
  category: string;
  /** Subcategory (skills) or subtopic (references); empty string if none */
  subcategory: string;
  /** Relative install path */
  installPath: string;
  /** Zero-based chunk index within the source document */
  chunkIndex: number;
  /** The raw text that will be embedded */
  chunkText: string;
}

/**
 * A ChunkInput plus its embedding vector. This is what `store.add()` accepts.
 */
export interface ChunkRecord extends ChunkInput {
  vector: Float32Array | number[];
  embeddedAt: string;
  embeddingModel: string;
}

// ============================================================
// Embedding provider contract
// ============================================================

/**
 * Every backend (local, openai, voyage, lm-fallback) implements this.
 *
 * `embedBatch` is the hot path — every install indexes 1-10 chunks at a
 * time. Cloud backends should batch up to their API limit. The local
 * backend processes them in a tight loop because there's no API overhead
 * to amortize.
 */
export interface EmbeddingProvider {
  /** Identifier recorded in the chunk's `embedding_model` field */
  readonly modelId: string;
  /** Output vector dimensionality (e.g. 384, 768, 1536) */
  readonly dim: number;
  /** Which tier this provider satisfies */
  readonly tier: EmbeddingTier;

  /** Embed a batch of texts in order. The output array length matches input. */
  embedBatch(texts: string[]): Promise<Float32Array[]>;

  /** Free any resources (close model files, etc.). Optional. */
  dispose?(): Promise<void>;
}

// ============================================================
// Search
// ============================================================

export interface SearchOptions {
  /** Maximum number of results to return (default 10) */
  limit?: number;
  /** Filter by record type */
  type?: 'skill' | 'reference' | 'any';
  /** Filter to a specific category/topic */
  category?: string;
  /** Drop results below this cosine similarity (default from RagConfig.min_score) */
  minScore?: number;
}

/**
 * One result from a query. The score is cosine similarity in [0, 1] —
 * higher is more relevant. The matched_chunk is the literal text that
 * scored highest, useful for the UI to show "this skill is relevant
 * because of this passage".
 */
export interface SearchResult {
  type: 'skill' | 'reference';
  name: string;
  category: string;
  subcategory: string;
  installPath: string;
  score: number;
  matchedChunk: string;
  /** The full ChunkRecord for power-user introspection */
  raw?: ChunkRecord;
}

// ============================================================
// Public RagIndex interface
// ============================================================

/**
 * The high-level surface that core, cli, extension, and mcp-server
 * all consume. Implementations live in `indexer.ts` (the orchestrator)
 * and delegate to `store.ts` for persistence and an `EmbeddingProvider`
 * for vector generation.
 */
export interface RagIndex {
  /** Has the underlying store been opened and is the embedding model loaded? */
  isReady(): Promise<boolean>;

  /** Index a single installed skill from its on-disk content */
  indexSkill(skill: SkillEntry, content: string): Promise<void>;

  /** Index a single installed reference */
  indexReference(ref: ReferenceEntry, content: string): Promise<void>;

  /** Remove a skill (and all its chunks) from the index */
  removeSkill(name: string): Promise<void>;

  /** Remove a reference from the index */
  removeReference(name: string, topic?: string): Promise<void>;

  /** Run a semantic search over the index */
  findSkills(query: string, options?: SearchOptions): Promise<SearchResult[]>;

  /**
   * Walk the manifest, read every skill and reference from disk, and
   * (re)build the index from scratch. Used for the v0.1 → Phase 7
   * migration bootstrap and for the `find --reindex` recovery path.
   */
  reindexAll(): Promise<{ indexed: number; failed: number }>;

  /** Total chunk count, useful for the bootstrap "is index empty?" check */
  chunkCount(): Promise<number>;

  /** Close the underlying store and free embedding resources */
  close(): Promise<void>;
}
