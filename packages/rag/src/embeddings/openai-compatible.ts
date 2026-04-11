/**
 * openai-compatible.ts — Generic provider for any OpenAI-compatible embedding API
 *
 * Many providers expose the same `/v1/embeddings` schema as OpenAI:
 *   - Jina AI, Together AI, Fireworks AI, OpenRouter, Azure OpenAI,
 *     Cloudflare Workers AI, DeepSeek, LM Studio
 *
 * This class is parameterized by base URL, model, and dimensions so
 * a single implementation covers all of them.
 */

import { request } from 'undici';
import type { EmbeddingProvider, EmbeddingTier } from '../types.js';

interface OpenAiCompatibleResponse {
  data: Array<{ embedding: number[]; index: number }>;
}

export interface OpenAiCompatibleConfig {
  /** Tier identifier for the RAG system */
  tier: EmbeddingTier;
  /** Display name used in the embedding_model field */
  modelId: string;
  /** Output vector dimensionality */
  dim: number;
  /** Base URL (without /v1/embeddings suffix) */
  baseUrl: string;
  /** API key (sent as Bearer token) */
  apiKey: string;
  /** Model name to send in the request body */
  model: string;
  /** Optional extra headers */
  extraHeaders?: Record<string, string>;
}

export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly modelId: string;
  readonly dim: number;
  readonly tier: EmbeddingTier;

  private readonly config: OpenAiCompatibleConfig;

  constructor(config: OpenAiCompatibleConfig) {
    this.config = config;
    this.modelId = config.modelId;
    this.dim = config.dim;
    this.tier = config.tier;
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/v1/embeddings`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.apiKey}`,
      'User-Agent': 'agent-skills/0.1.0 (rag)',
      ...this.config.extraHeaders,
    };

    const response = await request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: this.config.model,
        input: texts,
      }),
    });

    if (response.statusCode !== 200) {
      const body = await response.body.text().catch(() => '');
      throw new Error(
        `${this.config.modelId} embedding failed: HTTP ${response.statusCode} ${body.slice(0, 200)}`,
      );
    }

    const payload = (await response.body.json()) as OpenAiCompatibleResponse;
    const sorted = payload.data.slice().sort((a, b) => a.index - b.index);
    return sorted.map((d) => new Float32Array(d.embedding));
  }
}
