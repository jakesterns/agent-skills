/**
 * ollama.ts — Local Ollama embedding backend
 *
 * Wraps a locally-running Ollama instance. Uses `nomic-embed-text` by default
 * (768 dimensions), which is a high-quality open-source embedding model.
 *
 * Users must have Ollama installed and running with the model pulled:
 *   ollama pull nomic-embed-text
 *
 * The base URL defaults to http://localhost:11434 but can be overridden
 * via the OLLAMA_BASE_URL secret/env var for remote or Docker setups.
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const DEFAULT_BASE_URL = 'http://localhost:11434';
const MODEL = 'nomic-embed-text';
const DIM = 768;

interface OllamaEmbedResponse {
  embedding: number[];
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'ollama' as const;

  private readonly baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    // Ollama's /api/embeddings only supports one input at a time
    const out: Float32Array[] = [];
    for (const text of texts) {
      const response = await request(`${this.baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, prompt: text }),
      });

      if (response.statusCode !== 200) {
        const body = await response.body.text().catch(() => '');
        throw new Error(
          `Ollama embedding failed: HTTP ${response.statusCode}. ` +
            `Is Ollama running at ${this.baseUrl}? Have you pulled ${MODEL}? ${body.slice(0, 200)}`,
        );
      }

      const payload = (await response.body.json()) as OllamaEmbedResponse;
      out.push(new Float32Array(payload.embedding));
    }

    return out;
  }
}
