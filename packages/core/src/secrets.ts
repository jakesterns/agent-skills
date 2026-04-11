/**
 * secrets.ts — Abstract secret backend with VS Code and Env implementations
 *
 * The VS Code extension uses VSCodeSecretBackend (which delegates to
 * vscode.ExtensionContext.secrets — backed by the OS keychain). The standalone
 * CLI binary falls back to EnvSecretBackend so that CI environments can supply
 * credentials via SKILLSMP_API_KEY, GITHUB_TOKEN, etc., without VS Code installed.
 *
 * The backend is injected at the seam — core/ doesn't depend on the vscode
 * module, which keeps the package usable outside of an extension host.
 */

/**
 * Generic key-value store for sensitive credentials.
 * All methods are async because the VS Code SecretStorage API is async.
 */
export interface SecretBackend {
  /** Retrieve a secret. Returns undefined if not set. */
  get(key: string): Promise<string | undefined>;
  /** Store a secret. Overwrites existing values. */
  set(key: string, value: string): Promise<void>;
  /** Remove a secret. No-op if not set. */
  delete(key: string): Promise<void>;
}

/**
 * Read-only backend backed by environment variables.
 * Used by the CLI binary in CI and headless contexts.
 */
export class EnvSecretBackend implements SecretBackend {
  async get(key: string): Promise<string | undefined> {
    return process.env[key];
  }

  async set(_key: string, _value: string): Promise<void> {
    throw new Error(
      'EnvSecretBackend is read-only. Set the environment variable in your shell or CI config.',
    );
  }

  async delete(_key: string): Promise<void> {
    throw new Error('EnvSecretBackend is read-only.');
  }
}

/**
 * In-memory backend for tests and the rare interactive case where neither
 * VS Code SecretStorage nor environment variables are appropriate.
 */
export class MemorySecretBackend implements SecretBackend {
  private store = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.store.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

/**
 * Composite backend: tries each backend in order, returning the first hit.
 * Useful for dev environments where you want VS Code SecretStorage to take
 * precedence but fall back to env vars if a key isn't set in the keychain yet.
 *
 * Writes always go to the FIRST backend.
 */
export class CompositeSecretBackend implements SecretBackend {
  constructor(private backends: SecretBackend[]) {
    if (backends.length === 0) {
      throw new Error('CompositeSecretBackend requires at least one backend');
    }
  }

  async get(key: string): Promise<string | undefined> {
    for (const backend of this.backends) {
      const value = await backend.get(key);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  async set(key: string, value: string): Promise<void> {
    await this.backends[0]!.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await this.backends[0]!.delete(key);
  }
}

// ============================================================
// Well-known secret keys
// ============================================================

/**
 * Centralized constants for secret key names. Keep these in sync with
 * the keys the VS Code extension's settings UI exposes.
 */
export const SECRET_KEYS = {
  /** SkillsMP API bearer token (sk_live_*) */
  SKILLSMP_API_KEY: 'SKILLSMP_API_KEY',
  /** GitHub Personal Access Token — optional, raises rate limit */
  GITHUB_TOKEN: 'GITHUB_TOKEN',
  /** Reserved for future Vercel skills.sh authentication */
  VERCEL_API_KEY: 'VERCEL_API_KEY',
  /** OpenAI API key — cloud embedding tier */
  OPENAI_API_KEY: 'OPENAI_API_KEY',
  /** Voyage AI API key — highest-quality cloud embedding tier */
  VOYAGE_API_KEY: 'VOYAGE_API_KEY',
  /** Cohere API key — embed-v3 embedding tier */
  COHERE_API_KEY: 'COHERE_API_KEY',
  /** Google AI API key — text-embedding-004 tier */
  GOOGLE_AI_API_KEY: 'GOOGLE_AI_API_KEY',
  /** Mistral API key — mistral-embed tier */
  MISTRAL_API_KEY: 'MISTRAL_API_KEY',
  /** Jina AI API key — jina-embeddings-v3 (best free tier) */
  JINA_API_KEY: 'JINA_API_KEY',
  /** Together AI API key — bge-large-en-v1.5 */
  TOGETHER_API_KEY: 'TOGETHER_API_KEY',
  /** Fireworks AI API key — fast inference */
  FIREWORKS_API_KEY: 'FIREWORKS_API_KEY',
  /** OpenRouter API key — routes to multiple embedding providers */
  OPENROUTER_API_KEY: 'OPENROUTER_API_KEY',
  /** Hugging Face token — inference API embeddings */
  HF_TOKEN: 'HF_TOKEN',
  /** Azure OpenAI API key (requires AZURE_OPENAI_ENDPOINT too) */
  AZURE_OPENAI_API_KEY: 'AZURE_OPENAI_API_KEY',
  /** Azure OpenAI resource endpoint URL */
  AZURE_OPENAI_ENDPOINT: 'AZURE_OPENAI_ENDPOINT',
  /** Cloudflare API token (requires CLOUDFLARE_ACCOUNT_ID too) */
  CLOUDFLARE_API_TOKEN: 'CLOUDFLARE_API_TOKEN',
  /** Cloudflare account ID */
  CLOUDFLARE_ACCOUNT_ID: 'CLOUDFLARE_ACCOUNT_ID',
  /** Ollama base URL — local embedding via nomic-embed-text etc. */
  OLLAMA_BASE_URL: 'OLLAMA_BASE_URL',
  /** LM Studio base URL — local OpenAI-compatible embedding */
  LM_STUDIO_BASE_URL: 'LM_STUDIO_BASE_URL',
} as const;

export type SecretKey = (typeof SECRET_KEYS)[keyof typeof SECRET_KEYS];
