/**
 * google.ts — Google AI text-embedding-004 backend
 *
 * Wraps the Google AI Generative Language API embeddings endpoint.
 * Uses `text-embedding-004` (768 dimensions).
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const MODEL = 'text-embedding-004';
const DIM = 768;

interface GoogleEmbedResponse {
  embeddings: Array<{ values: number[] }>;
}

export class GoogleEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'google' as const;

  private readonly endpoint: string;

  constructor(private readonly apiKey: string) {
    this.endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents?key=${apiKey}`;
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    const requests = texts.map((text) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text }] },
    }));

    const response = await request(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'agent-skills/0.1.0 (rag)',
      },
      body: JSON.stringify({ requests }),
    });

    if (response.statusCode !== 200) {
      const body = await response.body.text().catch(() => '');
      throw new Error(`Google AI embedding failed: HTTP ${response.statusCode} ${body.slice(0, 200)}`);
    }

    const payload = (await response.body.json()) as GoogleEmbedResponse;
    return payload.embeddings.map((e) => new Float32Array(e.values));
  }
}
