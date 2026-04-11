/**
 * cohere.ts — Cohere embed-v3 embedding backend
 *
 * Wraps the Cohere Embed API. Uses `embed-english-v3.0` (1024 dimensions).
 * Cohere's embedding model is high quality and competitively priced.
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const ENDPOINT = 'https://api.cohere.com/v1/embed';
const MODEL = 'embed-english-v3.0';
const DIM = 1024;

interface CohereEmbedResponse {
  embeddings: number[][];
}

export class CohereEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'cohere' as const;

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
      body: JSON.stringify({
        model: MODEL,
        texts,
        input_type: 'search_document',
        truncate: 'END',
      }),
    });

    if (response.statusCode !== 200) {
      const body = await response.body.text().catch(() => '');
      throw new Error(`Cohere embedding failed: HTTP ${response.statusCode} ${body.slice(0, 200)}`);
    }

    const payload = (await response.body.json()) as CohereEmbedResponse;
    return payload.embeddings.map((e) => new Float32Array(e));
  }
}
