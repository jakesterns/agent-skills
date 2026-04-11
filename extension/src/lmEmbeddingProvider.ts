/**
 * lmEmbeddingProvider.ts — VS Code Language Model embedding fallback
 *
 * Uses whatever chat model is available through VS Code's `vscode.lm` API
 * to generate pseudo-embeddings. This covers all LLM extensions that
 * publish models via the Language Model API:
 *
 *   - GitHub Copilot (most common — publishes `copilot-*` models)
 *   - Claude Code (publishes `claude-*` models when installed)
 *   - Any future extensions using the vscode.lm contribution point
 *
 * How it works:
 *   Chat models don't produce embeddings natively. Instead, we ask the
 *   model to compress each text into a fixed set of semantic keywords,
 *   then hash those keywords into a consistent vector. This produces
 *   lower-quality vectors than a real embedding model (MiniLM, OpenAI,
 *   Voyage) but is good enough for coarse skill retrieval.
 *
 * This provider is ONLY used when:
 *   1. No cloud API key is set (VOYAGE_API_KEY, OPENAI_API_KEY)
 *   2. The local embedding model hasn't been installed yet
 *   3. A vscode.lm model IS available
 *
 * Once the user installs the local model (via the "Build Index" prompt),
 * this fallback is never used again — the local model is always preferred.
 */

import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '@agent-skills/rag';

const DIM = 384; // Match local model dimensionality for index compatibility
const MODEL_ID = 'vscode-lm';

/**
 * Known vendor IDs registered via vscode.lm.
 *
 * As of 2026-04, GitHub Copilot Chat is the primary extension that
 * registers language model providers. It registers ALL of these vendors
 * including BYOK (Bring Your Own Key) models:
 *
 *   copilot     — Copilot's own models (GPT-4.1, Claude via Copilot, etc.)
 *   anthropic   — BYOK Anthropic models via Copilot
 *   openai      — BYOK OpenAI models via Copilot
 *   gemini      — BYOK Google models via Copilot
 *   ollama      — Local Ollama models via Copilot
 *   xai         — BYOK xAI/Grok models via Copilot
 *   openrouter  — BYOK OpenRouter models via Copilot
 *   azure       — Azure OpenAI models via Copilot
 *
 * Extensions that do NOT register vscode.lm models:
 *   - Claude Code (runs as separate process)
 *   - Cursor (VS Code fork, not an extension)
 *   - Cline (consumer of vscode.lm, not a provider)
 *   - Continue (own model config system)
 *   - Codex CLI (separate process)
 */
const VENDOR_PRIORITY = [
  'copilot',     // Most common — nearly every VS Code user has Copilot
  'anthropic',   // Copilot BYOK with Anthropic key
  'openai',      // Copilot BYOK with OpenAI key
  'gemini',      // Copilot BYOK with Google key
  'ollama',      // Copilot BYOK with local Ollama
  'azure',       // Copilot BYOK with Azure OpenAI
  'xai',         // Copilot BYOK with xAI key
  'openrouter',  // Copilot BYOK with OpenRouter key
] as const;

/**
 * Attempt to get a chat model from vscode.lm. Tries vendors in priority
 * order, then falls back to any available model.
 */
async function selectModel(): Promise<vscode.LanguageModelChat | null> {
  // Try each known vendor in priority order
  for (const vendor of VENDOR_PRIORITY) {
    try {
      const models = await vscode.lm.selectChatModels({ vendor });
      if (models.length > 0) return models[0];
    } catch {
      // Vendor not available — try next
    }
  }

  // Last resort: any model from any provider
  try {
    const allModels = await vscode.lm.selectChatModels();
    if (allModels.length > 0) return allModels[0];
  } catch {
    // No models available at all
  }

  return null;
}

/**
 * Convert a keyword string into a deterministic vector component.
 * Uses a hash to spread keywords across the vector space.
 */
function keywordToVector(keyword: string, dim: number): Float32Array {
  const hash = createHash('sha256').update(keyword.toLowerCase().trim()).digest();
  const vec = new Float32Array(dim);
  for (let i = 0; i < dim; i++) {
    // Use hash bytes cyclically to generate pseudo-random components
    vec[i] = (hash[i % hash.length] / 255) * 2 - 1; // Range [-1, 1]
  }
  return vec;
}

/**
 * Normalize a vector to unit length (for cosine similarity).
 */
function normalize(vec: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const norm = Math.sqrt(sum);
  if (norm === 0) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

/**
 * Combine multiple keyword vectors into a single embedding via averaging.
 */
function combineVectors(vectors: Float32Array[], dim: number): Float32Array {
  const combined = new Float32Array(dim);
  if (vectors.length === 0) return combined;
  for (const vec of vectors) {
    for (let i = 0; i < dim; i++) combined[i] += vec[i];
  }
  for (let i = 0; i < dim; i++) combined[i] /= vectors.length;
  return normalize(combined);
}

export class VsCodeLmEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = MODEL_ID;
  readonly dim = DIM;
  readonly tier = 'lm-fallback' as const;

  private model: vscode.LanguageModelChat | null = null;
  private modelResolved = false;

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];

    // Lazy model resolution
    if (!this.modelResolved) {
      this.model = await selectModel();
      this.modelResolved = true;
    }

    // If no model is available, generate hash-based vectors directly
    // from the input text (very low quality but deterministic)
    if (!this.model) {
      return texts.map((text) => {
        const words = text.toLowerCase().split(/\s+/).filter(w => w.length > 2);
        const vectors = words.slice(0, 20).map(w => keywordToVector(w, DIM));
        return combineVectors(vectors, DIM);
      });
    }

    // Use the chat model to extract semantic keywords, then hash them
    const results: Float32Array[] = [];

    for (const text of texts) {
      try {
        const keywords = await this.extractKeywords(text);
        const vectors = keywords.map(k => keywordToVector(k, DIM));
        results.push(combineVectors(vectors, DIM));
      } catch {
        // On any LLM error, fall back to hash-based embedding
        const words = text.toLowerCase().split(/\s+/).filter(w => w.length > 2);
        const vectors = words.slice(0, 20).map(w => keywordToVector(w, DIM));
        results.push(combineVectors(vectors, DIM));
      }
    }

    return results;
  }

  async dispose(): Promise<void> {
    this.model = null;
    this.modelResolved = false;
  }

  /**
   * Ask the chat model to extract 5-15 semantic keywords from the text.
   * These keywords are then hashed into a pseudo-embedding vector.
   */
  private async extractKeywords(text: string): Promise<string[]> {
    if (!this.model) return [];

    const truncated = text.slice(0, 2000);
    const messages = [
      vscode.LanguageModelChatMessage.User(
        `Extract 5-15 semantic keywords from this text. Return ONLY a comma-separated list of keywords, nothing else.\n\nText: ${truncated}`,
      ),
    ];

    const response = await this.model.sendRequest(
      messages,
      { maxTokens: 100 },
      new vscode.CancellationTokenSource().token,
    );

    // Collect the streamed response
    let result = '';
    for await (const chunk of response.text) {
      result += chunk;
    }

    // Parse comma-separated keywords
    return result
      .split(',')
      .map(k => k.trim().toLowerCase())
      .filter(k => k.length > 0 && k.length < 50);
  }
}

/**
 * Check if any vscode.lm chat models are available.
 * Returns the name of the first available vendor, or null if none.
 */
export async function isVsCodeLmAvailable(): Promise<string | null> {
  for (const vendor of VENDOR_PRIORITY) {
    try {
      const models = await vscode.lm.selectChatModels({ vendor });
      if (models.length > 0) {
        return vendor;
      }
    } catch {
      // Continue
    }
  }

  try {
    const allModels = await vscode.lm.selectChatModels();
    if (allModels.length > 0) {
      return allModels[0].vendor ?? 'unknown';
    }
  } catch {
    // No models
  }

  return null;
}
