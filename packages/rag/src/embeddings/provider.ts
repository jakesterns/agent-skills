/**
 * provider.ts — Embedding tier resolution
 *
 * Picks the best available embedding backend at runtime based on what
 * credentials are present in the SecretBackend. The resolution order is:
 *
 *   1. VOYAGE_API_KEY      → Voyage voyage-3 (1024 dim, highest quality)
 *   2. OPENAI_API_KEY      → OpenAI text-embedding-3-small (1536 dim)
 *   3. COHERE_API_KEY      → Cohere embed-english-v3.0 (1024 dim)
 *   4. GOOGLE_AI_API_KEY   → Google text-embedding-004 (768 dim)
 *   5. MISTRAL_API_KEY     → Mistral mistral-embed (1024 dim)
 *   6. OLLAMA_BASE_URL     → Local Ollama nomic-embed-text (768 dim)
 *   7. (always available)  → Bundled local model all-MiniLM-L6-v2 (384 dim)
 *   8. lm-fallback         → VS Code LLM extensions as retriever (384 dim)
 *
 * The lm-fallback tier is injected externally by the VS Code extension
 * via the `externalLmProvider` option. It uses whatever chat model is
 * available through vscode.lm (Copilot, Claude Code, etc.) as a
 * keyword-extraction-based pseudo-embedder.
 *
 * Tier resolution is sticky for the lifetime of the RagIndex instance.
 * If a user adds an OPENAI_API_KEY mid-session, they need to either reload
 * the extension or call `find --reindex` for it to take effect, because
 * the existing index entries are in the local model's vector space.
 */

import { SECRET_KEYS, type SecretBackend } from '@agent-skills/core';
import type { EmbeddingProvider, EmbeddingTier, ResolvedTier } from '../types.js';
import { CohereEmbeddingProvider } from './cohere.js';
import { GoogleEmbeddingProvider } from './google.js';
import { LocalEmbeddingProvider } from './local.js';
import { MistralEmbeddingProvider } from './mistral.js';
import { OllamaEmbeddingProvider } from './ollama.js';
import { OpenAiEmbeddingProvider } from './openai.js';
import { OpenAiCompatibleEmbeddingProvider } from './openai-compatible.js';
import { VoyageEmbeddingProvider } from './voyage.js';

// ============================================================
// Tier resolution
// ============================================================

export interface ResolveTierOptions {
  /** Force a specific tier regardless of available credentials */
  forceTier?: EmbeddingTier;
}

/**
 * Inspect the secrets and pick the best tier. Returns the resolved tier
 * descriptor without actually constructing the provider — call
 * `createEmbeddingProvider()` for that.
 */
export async function resolveTier(
  secrets: SecretBackend,
  options: ResolveTierOptions = {},
): Promise<ResolvedTier> {
  if (options.forceTier === 'voyage') {
    return { tier: 'voyage', modelId: 'voyage-3', dim: 1024 };
  }
  if (options.forceTier === 'openai') {
    return { tier: 'openai', modelId: 'text-embedding-3-small', dim: 1536 };
  }
  if (options.forceTier === 'local') {
    return { tier: 'local', modelId: 'all-MiniLM-L6-v2', dim: 384 };
  }
  if (options.forceTier === 'lm-fallback') {
    return { tier: 'lm-fallback', modelId: 'vscode-lm', dim: 384 };
  }
  if (options.forceTier === 'cohere') {
    return { tier: 'cohere', modelId: 'embed-english-v3.0', dim: 1024 };
  }
  if (options.forceTier === 'google') {
    return { tier: 'google', modelId: 'text-embedding-004', dim: 768 };
  }
  if (options.forceTier === 'mistral') {
    return { tier: 'mistral', modelId: 'mistral-embed', dim: 1024 };
  }
  if (options.forceTier === 'ollama') {
    return { tier: 'ollama', modelId: 'nomic-embed-text', dim: 768 };
  }
  if (options.forceTier === 'jina') {
    return { tier: 'jina', modelId: 'jina-embeddings-v3', dim: 1024 };
  }
  if (options.forceTier === 'together') {
    return { tier: 'together', modelId: 'BAAI/bge-large-en-v1.5', dim: 1024 };
  }
  if (options.forceTier === 'fireworks') {
    return { tier: 'fireworks', modelId: 'nomic-ai/nomic-embed-text-v1.5', dim: 768 };
  }
  if (options.forceTier === 'openrouter') {
    return { tier: 'openrouter', modelId: 'openai/text-embedding-3-small', dim: 1536 };
  }
  if (options.forceTier === 'huggingface') {
    return { tier: 'huggingface', modelId: 'sentence-transformers/all-MiniLM-L6-v2', dim: 384 };
  }
  if (options.forceTier === 'azure-openai') {
    return { tier: 'azure-openai', modelId: 'text-embedding-3-small', dim: 1536 };
  }
  if (options.forceTier === 'cloudflare') {
    return { tier: 'cloudflare', modelId: '@cf/baai/bge-large-en-v1.5', dim: 1024 };
  }
  if (options.forceTier === 'lm-studio') {
    return { tier: 'lm-studio', modelId: 'lm-studio-embed', dim: 768 };
  }

  // Auto-resolution: check credentials in priority order
  const get = (k: string) => secrets.get(k).catch(() => undefined);
  const has = async (k: string) => { const v = await get(k); return v && v.length > 0 ? v : undefined; };

  const voyageKey = await has(SECRET_KEYS.VOYAGE_API_KEY);
  if (voyageKey) return { tier: 'voyage', modelId: 'voyage-3', dim: 1024 };

  const openaiKey = await has(SECRET_KEYS.OPENAI_API_KEY);
  if (openaiKey) return { tier: 'openai', modelId: 'text-embedding-3-small', dim: 1536 };

  const cohereKey = await has(SECRET_KEYS.COHERE_API_KEY);
  if (cohereKey) return { tier: 'cohere', modelId: 'embed-english-v3.0', dim: 1024 };

  const jinaKey = await has(SECRET_KEYS.JINA_API_KEY);
  if (jinaKey) return { tier: 'jina', modelId: 'jina-embeddings-v3', dim: 1024 };

  const googleKey = await has(SECRET_KEYS.GOOGLE_AI_API_KEY);
  if (googleKey) return { tier: 'google', modelId: 'text-embedding-004', dim: 768 };

  const mistralKey = await has(SECRET_KEYS.MISTRAL_API_KEY);
  if (mistralKey) return { tier: 'mistral', modelId: 'mistral-embed', dim: 1024 };

  const togetherKey = await has(SECRET_KEYS.TOGETHER_API_KEY);
  if (togetherKey) return { tier: 'together', modelId: 'BAAI/bge-large-en-v1.5', dim: 1024 };

  const fireworksKey = await has(SECRET_KEYS.FIREWORKS_API_KEY);
  if (fireworksKey) return { tier: 'fireworks', modelId: 'nomic-ai/nomic-embed-text-v1.5', dim: 768 };

  const openrouterKey = await has(SECRET_KEYS.OPENROUTER_API_KEY);
  if (openrouterKey) return { tier: 'openrouter', modelId: 'openai/text-embedding-3-small', dim: 1536 };

  const hfToken = await has(SECRET_KEYS.HF_TOKEN);
  if (hfToken) return { tier: 'huggingface', modelId: 'sentence-transformers/all-MiniLM-L6-v2', dim: 384 };

  const azureKey = await has(SECRET_KEYS.AZURE_OPENAI_API_KEY);
  const azureEndpoint = await has(SECRET_KEYS.AZURE_OPENAI_ENDPOINT);
  if (azureKey && azureEndpoint) return { tier: 'azure-openai', modelId: 'text-embedding-3-small', dim: 1536 };

  const cfToken = await has(SECRET_KEYS.CLOUDFLARE_API_TOKEN);
  const cfAccount = await has(SECRET_KEYS.CLOUDFLARE_ACCOUNT_ID);
  if (cfToken && cfAccount) return { tier: 'cloudflare', modelId: '@cf/baai/bge-large-en-v1.5', dim: 1024 };

  const ollamaUrl = await has(SECRET_KEYS.OLLAMA_BASE_URL);
  if (ollamaUrl) return { tier: 'ollama', modelId: 'nomic-embed-text', dim: 768 };

  const lmStudioUrl = await has(SECRET_KEYS.LM_STUDIO_BASE_URL);
  if (lmStudioUrl) return { tier: 'lm-studio', modelId: 'lm-studio-embed', dim: 768 };

  return { tier: 'local', modelId: 'all-MiniLM-L6-v2', dim: 384 };
}

// ============================================================
// Provider construction
// ============================================================

export interface CreateEmbeddingProviderOptions {
  /** Custom model cache directory for the local backend */
  cacheDir?: string;
  /** Force a specific tier (used for testing and the cloud upgrade path) */
  forceTier?: EmbeddingTier;
  /**
   * Externally-constructed provider to use for the lm-fallback tier.
   * The extension injects a vscode.lm-backed provider here so the rag
   * package doesn't need to depend on the vscode module.
   */
  externalLmProvider?: EmbeddingProvider;
}

/**
 * Resolve the tier and construct the matching EmbeddingProvider.
 *
 * Cloud providers throw if their API key disappeared between resolution
 * and construction. The local provider lazy-loads the model on the first
 * `embedBatch()` call, so this function returns quickly even on cold start.
 */
export async function createEmbeddingProvider(
  secrets: SecretBackend,
  options: CreateEmbeddingProviderOptions = {},
): Promise<EmbeddingProvider> {
  const tier = await resolveTier(secrets, { forceTier: options.forceTier });

  switch (tier.tier) {
    case 'voyage': {
      const key = await secrets.get(SECRET_KEYS.VOYAGE_API_KEY);
      if (!key) throw new Error('Voyage tier resolved but VOYAGE_API_KEY is missing');
      return new VoyageEmbeddingProvider(key);
    }

    case 'openai': {
      const key = await secrets.get(SECRET_KEYS.OPENAI_API_KEY);
      if (!key) throw new Error('OpenAI tier resolved but OPENAI_API_KEY is missing');
      return new OpenAiEmbeddingProvider(key);
    }

    case 'cohere': {
      const key = await secrets.get(SECRET_KEYS.COHERE_API_KEY);
      if (!key) throw new Error('Cohere tier resolved but COHERE_API_KEY is missing');
      return new CohereEmbeddingProvider(key);
    }

    case 'google': {
      const key = await secrets.get(SECRET_KEYS.GOOGLE_AI_API_KEY);
      if (!key) throw new Error('Google tier resolved but GOOGLE_AI_API_KEY is missing');
      return new GoogleEmbeddingProvider(key);
    }

    case 'mistral': {
      const key = await secrets.get(SECRET_KEYS.MISTRAL_API_KEY);
      if (!key) throw new Error('Mistral tier resolved but MISTRAL_API_KEY is missing');
      return new MistralEmbeddingProvider(key);
    }

    case 'jina': {
      const key = await secrets.get(SECRET_KEYS.JINA_API_KEY);
      if (!key) throw new Error('Jina tier resolved but JINA_API_KEY is missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'jina', modelId: 'jina-embeddings-v3', dim: 1024,
        baseUrl: 'https://api.jina.ai', apiKey: key, model: 'jina-embeddings-v3',
      });
    }

    case 'together': {
      const key = await secrets.get(SECRET_KEYS.TOGETHER_API_KEY);
      if (!key) throw new Error('Together tier resolved but TOGETHER_API_KEY is missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'together', modelId: 'BAAI/bge-large-en-v1.5', dim: 1024,
        baseUrl: 'https://api.together.xyz', apiKey: key, model: 'BAAI/bge-large-en-v1.5',
      });
    }

    case 'fireworks': {
      const key = await secrets.get(SECRET_KEYS.FIREWORKS_API_KEY);
      if (!key) throw new Error('Fireworks tier resolved but FIREWORKS_API_KEY is missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'fireworks', modelId: 'nomic-ai/nomic-embed-text-v1.5', dim: 768,
        baseUrl: 'https://api.fireworks.ai/inference', apiKey: key, model: 'nomic-ai/nomic-embed-text-v1.5',
      });
    }

    case 'openrouter': {
      const key = await secrets.get(SECRET_KEYS.OPENROUTER_API_KEY);
      if (!key) throw new Error('OpenRouter tier resolved but OPENROUTER_API_KEY is missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'openrouter', modelId: 'openai/text-embedding-3-small', dim: 1536,
        baseUrl: 'https://openrouter.ai/api', apiKey: key, model: 'openai/text-embedding-3-small',
      });
    }

    case 'huggingface': {
      const key = await secrets.get(SECRET_KEYS.HF_TOKEN);
      if (!key) throw new Error('HuggingFace tier resolved but HF_TOKEN is missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'huggingface', modelId: 'sentence-transformers/all-MiniLM-L6-v2', dim: 384,
        baseUrl: 'https://router.huggingface.co/hf-inference/models/sentence-transformers/all-MiniLM-L6-v2/pipeline/feature-extraction',
        apiKey: key, model: 'sentence-transformers/all-MiniLM-L6-v2',
      });
    }

    case 'azure-openai': {
      const key = await secrets.get(SECRET_KEYS.AZURE_OPENAI_API_KEY);
      const endpoint = await secrets.get(SECRET_KEYS.AZURE_OPENAI_ENDPOINT);
      if (!key || !endpoint) throw new Error('Azure OpenAI tier resolved but credentials are missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'azure-openai', modelId: 'text-embedding-3-small', dim: 1536,
        baseUrl: endpoint, apiKey: key, model: 'text-embedding-3-small',
        extraHeaders: { 'api-key': key },
      });
    }

    case 'cloudflare': {
      const token = await secrets.get(SECRET_KEYS.CLOUDFLARE_API_TOKEN);
      const accountId = await secrets.get(SECRET_KEYS.CLOUDFLARE_ACCOUNT_ID);
      if (!token || !accountId) throw new Error('Cloudflare tier resolved but credentials are missing');
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'cloudflare', modelId: '@cf/baai/bge-large-en-v1.5', dim: 1024,
        baseUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai`,
        apiKey: token, model: '@cf/baai/bge-large-en-v1.5',
      });
    }

    case 'ollama': {
      const url = await secrets.get(SECRET_KEYS.OLLAMA_BASE_URL);
      return new OllamaEmbeddingProvider(url || undefined);
    }

    case 'lm-studio': {
      const url = await secrets.get(SECRET_KEYS.LM_STUDIO_BASE_URL);
      const baseUrl = url || 'http://localhost:1234';
      return new OpenAiCompatibleEmbeddingProvider({
        tier: 'lm-studio', modelId: 'lm-studio-embed', dim: 768,
        baseUrl, apiKey: 'lm-studio', model: 'nomic-embed-text',
      });
    }

    case 'local':
      return new LocalEmbeddingProvider({ cacheDir: options.cacheDir });

    case 'lm-fallback':
      if (options.externalLmProvider) {
        return options.externalLmProvider;
      }
      return new LocalEmbeddingProvider({ cacheDir: options.cacheDir });

    default:
      throw new Error(`Unsupported tier: ${tier.tier}`);
  }
}
