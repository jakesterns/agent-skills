/**
 * openai.ts — OpenAI embeddings backend
 *
 * Wraps the OpenAI Embeddings API at v1/embeddings. Uses
 * `text-embedding-3-small` (1536 dimensions, $0.02 per million tokens) by
 * default — that's the right balance of cost and quality for skill
 * retrieval. Indexing 500 skills costs roughly $0.01 total.
 *
 * The API supports batched calls of up to 2048 inputs per request and
 * up to 8191 tokens per input. Skills are usually well under that, so
 * we batch as many as fit in the API limit and send a single round-trip
 * per `embedBatch` call.
 *
 * Failure modes handled:
 *   - 401: invalid API key (the user needs to update their secret)
 *   - 429: rate limited — surface a clean error to the caller
 *   - 5xx: transient — bubble up so the caller can retry / fall back
 */

import { request } from 'undici';
import type { EmbeddingProvider } from '../types.js';

const ENDPOINT = 'https://api.openai.com/v1/embeddings';
const MODEL = 'text-embedding-3-small';
const DIM = 1536;
const MAX_BATCH = 2048;

interface OpenAiEmbeddingResponse {
  object: string;
  data: Array<{ object: string; index: number; embedding: number[] }>;
  model: string;
  usage: { prompt_tokens: number; total_tokens: number };
}

interface OpenAiErrorResponse {
  error?: { message: string; type: string; code?: string };
}

export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL;
  readonly dim = DIM;
  readonly tier = 'openai' as const;

  constructor(private readonly apiKey: string) {
    if (!apiKey || apiKey.length === 0) {
      throw new Error('OpenAiEmbeddingProvider requires a non-empty API key');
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
        body: JSON.stringify({ model: MODEL, input: batch }),
      });

      if (response.statusCode !== 200) {
        const body = await response.body.text().catch(() => '');
        let message = `HTTP ${response.statusCode}`;
        try {
          const parsed = JSON.parse(body) as OpenAiErrorResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch {
          /* leave the default */
        }
        throw new Error(`OpenAI embedding request failed: ${message}`);
      }

      const payload = (await response.body.json()) as OpenAiEmbeddingResponse;
      // Sort by index just in case the API ever reorders the response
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
