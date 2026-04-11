/**
 * mistral.ts — Mistral AI mistral-embed backend
 *
 * Wraps the Mistral Embeddings API. Uses `mistral-embed` (1024 dimensions).
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const ENDPOINT = 'https://api.mistral.ai/v1/embeddings';
const MODEL = 'mistral-embed';
const DIM = 1024;

interface MistralEmbedResponse {
  data: Array<{ embedding: number[]; index: number }>;
}

export class MistralEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'mistral' as const;

  constructor(private readonly apiKey: string) {}

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    const response = await request(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
        'User-Agent': 'agent-skills/0.1.0 (rag)',
      },
      body: JSON.stringify({ model: MODEL, input: texts }),
    });

    if (response.statusCode !== 200) {
      const body = await response.body.text().catch(() => '');
      throw new Error(`Mistral embedding failed: HTTP ${response.statusCode} ${body.slice(0, 200)}`);
    }

    const payload = (await response.body.json()) as MistralEmbedResponse;
    const sorted = payload.data.slice().sort((a, b) => a.index - b.index);
    return sorted.map((d) => new Float32Array(d.embedding));
  }
}
