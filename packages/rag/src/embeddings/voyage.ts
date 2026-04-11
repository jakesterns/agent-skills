/**
 * voyage.ts — Voyage AI embeddings backend
 *
 * Anthropic officially recommends Voyage AI for embeddings since they don't
 * offer first-party embedding models. Voyage's `voyage-3` model produces
 * 1024-dimensional vectors and consistently outperforms OpenAI's small
 * models on retrieval benchmarks while being competitively priced.
 *
 * The API surface mirrors OpenAI closely — POST a JSON body with `model`
 * and `input` (a string or array of strings), receive `data: [{ embedding }]`
 * back. We send up to 128 inputs per request (Voyage's documented limit
 * for v3-class models) and reassemble the output by index.
 *
 * Voyage also has `voyage-3-large` (better quality, more expensive) and
 * `voyage-code-3` (specialized for code retrieval). For Phase 7 we default
 * to plain `voyage-3` because skills are mostly natural-language prose.
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const ENDPOINT = 'https://api.voyageai.com/v1/embeddings';
const MODEL = 'voyage-3';
const DIM = 1024;
const MAX_BATCH = 128;

interface VoyageEmbeddingResponse {
  object: string;
  data: Array<{ object: string; index: number; embedding: number[] }>;
  model: string;
  usage: { total_tokens: number };
}

interface VoyageErrorResponse {
  error?: { message: string; type?: string };
  detail?: string;
}

export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'voyage' as const;

  constructor(private readonly apiKey: string) {
    if (!apiKey || apiKey.length === 0) {
      throw new Error('VoyageEmbeddingProvider requires a non-empty API key');
    }
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    const batches = chunkArray(texts, MAX_BATCH);
    const out: Float32Array[] = [];

    for (const batch of batches) {
      const response = await request(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'User-Agent': 'agent-skills/0.1.0 (rag)',
        },
        body: JSON.stringify({
          model: MODEL,
          input: batch,
          input_type: 'document',
        }),
      });

      if (response.statusCode !== 200) {
        const body = await response.body.text().catch(() => '');
        let message = `HTTP ${response.statusCode}`;
        try {
          const parsed = JSON.parse(body) as VoyageErrorResponse;
          if (parsed.error?.message) message = parsed.error.message;
          else if (parsed.detail) message = parsed.detail;
        } catch {
          /* leave the default */
        }
        throw new Error(`Voyage embedding request failed: ${message}`);
      }

      const payload = (await response.body.json()) as VoyageEmbeddingResponse;
      const sorted = payload.data.slice().sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        out.push(new Float32Array(item.embedding));
      }
    }

    return out;
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length <= size) return [items];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
