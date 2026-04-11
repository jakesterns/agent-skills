/**
 * local.ts — Local embedding backend using @xenova/transformers
 *
 * Loads `Xenova/all-MiniLM-L6-v2`, a 22 MB sentence-transformer that
 * outputs 384-dimensional vectors. Runs in pure Node — no Python, no
 * Ollama, no API key. The model file is cached at:
 *
 *   - In the extension: bundled into the .vsix at extension/dist/models/
 *     and pointed at via env.localModelPath at startup
 *   - In the CLI: downloaded on first use into ~/.agent-skills/index/models/
 *
 * Embedding speed on a typical laptop CPU is around 5-10ms per chunk.
 * The pipeline call is async because the model loads lazily on first use,
 * but subsequent calls are synchronous-fast.
 *
 * The xenova library has its own internal cache — we just point it at the
 * right directory via the global `env.cacheDir` setting.
 */

import type { EmbeddingProvider } from '../types.js';

const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
const DIM = 384;

interface LocalEmbeddingOptions {
  /** Override the cache dir; otherwise xenova picks a sensible default */
  cacheDir?: string;
}

export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = 'all-MiniLM-L6-v2';
  readonly dim = DIM;
  readonly tier = 'local' as const;

  // The transformers pipeline is loaded lazily on first use
  // because the import itself triggers a heavy native module load.
  private pipelinePromise: Promise<EmbeddingPipeline> | null = null;

  constructor(private readonly options: LocalEmbeddingOptions = {}) {}

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const pipe = await this.getPipeline();

    const out: Float32Array[] = [];
    // Xenova's sentence-transformer pipeline supports batched calls but
    // the API still iterates internally; loop here for predictable memory
    for (const text of texts) {
      const result = await pipe(text, { pooling: 'mean', normalize: true });
      out.push(new Float32Array(result.data));
    }
    return out;
  }

  async dispose(): Promise<void> {
    // The transformers library doesn't expose a clean dispose; setting
    // pipelinePromise to null lets the GC reclaim it eventually.
    this.pipelinePromise = null;
  }

  // ============================================================
  // Internals
  // ============================================================

  private async getPipeline(): Promise<EmbeddingPipeline> {
    if (this.pipelinePromise) return this.pipelinePromise;

    this.pipelinePromise = (async () => {
      // Dynamic import keeps the heavy native module out of the cold-start
      // path for environments that don't actually use the local backend
      // (e.g. CI runs that supply VOYAGE_API_KEY).
      const transformers = (await import('@xenova/transformers')) as TransformersModule;

      if (this.options.cacheDir) {
        transformers.env.cacheDir = this.options.cacheDir;
      }

      // Make sure the runtime doesn't try to fetch from a CDN if we
      // already have the model on disk
      transformers.env.allowLocalModels = true;

      const pipe = await transformers.pipeline('feature-extraction', MODEL_ID, {
        quantized: true,
      });
      return pipe as EmbeddingPipeline;
    })();

    return this.pipelinePromise;
  }
}

// ============================================================
// Minimal type shims for @xenova/transformers
// ============================================================
//
// We avoid importing the package's types directly because they're a heavy
// dependency that drags in browser DOM types. The narrow shims below are
// all the surface we use.

interface TransformersModule {
  env: {
    cacheDir?: string;
    allowLocalModels?: boolean;
    [key: string]: unknown;
  };
  pipeline(
    task: 'feature-extraction',
    model: string,
    options?: { quantized?: boolean },
  ): Promise<EmbeddingPipeline>;
}

interface EmbeddingPipeline {
  (
    text: string,
    options: { pooling: 'mean'; normalize: boolean },
  ): Promise<{ data: Float32Array | number[] }>;
}
