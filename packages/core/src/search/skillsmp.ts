/**
 * skillsmp.ts — SkillsMP marketplace adapter
 *
 * Wraps the SkillsMP REST API. Uses a Bearer token from the SecretBackend
 * (typically VS Code SecretStorage in the extension, or the SKILLSMP_API_KEY
 * env var in the CLI). The legacy bash `scripts/lib/search.sh` covered the
 * same surface area but used curl + jq under the hood.
 *
 * Endpoints used (per the existing marketplace.json):
 *   GET /api/v1/skills/search?q=<query>&sortBy=<key>
 *   GET /api/v1/skills/ai-search?q=<natural-language>
 *
 * Both return JSON of shape:
 *   { success: bool, data: SkillResult[] | { skills: SkillResult[] } }
 *
 * The bash version handled multiple response shapes via jq's `// []`
 * pattern. We do the same here in `extractSkillsArray`.
 */

import { SECRET_KEYS } from '../secrets.js';
import type { SearchResult } from '../types.js';
import type {
  AdapterContext,
  MarketplaceAdapter,
  ResolvedSource,
  SearchOptions,
} from './adapter.js';
import { defaultUserAgent, TRUST_SCORES } from './adapter.js';

// ============================================================
// Configuration
// ============================================================

export interface SkillsMpAdapterConfig {
  /** API base URL — defaults to the public SkillsMP endpoint */
  apiBase?: string;
  /** Override the keyword search path */
  searchEndpoint?: string;
  /** Override the AI search path */
  aiSearchEndpoint?: string;
}

const DEFAULTS: Required<SkillsMpAdapterConfig> = {
  apiBase: 'https://skillsmp.com/api/v1',
  searchEndpoint: '/skills/search',
  aiSearchEndpoint: '/skills/ai-search',
};

// ============================================================
// API response types
// ============================================================

interface SkillsMpRawSkill {
  id?: string;
  name?: string;
  description?: string;
  /** Field varies between snake_case and camelCase in the API */
  stars?: number;
  stargazers_count?: number;
  /** Source repo URL */
  repo?: string;
  repository?: string;
  /** Path inside the source repo */
  path?: string;
  skill_path?: string;
  /** Git ref */
  ref?: string;
  version?: string;
  category?: string;
  tags?: string[];
}

interface SkillsMpResponse {
  success?: boolean;
  data?: SkillsMpRawSkill[] | { skills: SkillsMpRawSkill[] };
  skills?: SkillsMpRawSkill[];
  error?: { code?: string; message?: string };
}

// ============================================================
// Adapter implementation
// ============================================================

export class SkillsMpAdapter implements MarketplaceAdapter {
  readonly id = 'skillsmp';
  readonly displayName = 'SkillsMP';
  readonly trustTier = 'aggregator' as const;
  readonly icon = 'database';

  private readonly cfg: Required<SkillsMpAdapterConfig>;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly userAgent: string;
  private cachedResults: Map<string, SearchResult[]> = new Map();

  constructor(
    private readonly ctx: AdapterContext,
    config?: SkillsMpAdapterConfig,
  ) {
    this.cfg = { ...DEFAULTS, ...config };
    this.fetchFn = ctx.fetch ?? globalThis.fetch;
    this.userAgent = ctx.userAgent ?? defaultUserAgent();
  }

  async isAvailable(): Promise<boolean> {
    const token = await this.ctx.secrets.get(SECRET_KEYS.SKILLSMP_API_KEY);
    return typeof token === 'string' && token.length > 0;
  }

  async search(options: SearchOptions): Promise<SearchResult[]> {
    const query = options.query?.trim();
    if (!query) return [];

    const cacheKey = `${query}|${options.sortBy ?? 'stars'}|${options.limit ?? 25}`;
    if (!options.noCache) {
      const cached = this.cachedResults.get(cacheKey);
      if (cached) return cached;
    }

    const token = await this.ctx.secrets.get(SECRET_KEYS.SKILLSMP_API_KEY);
    if (!token) {
      throw new Error(
        `SkillsMP requires a Bearer token. Set ${SECRET_KEYS.SKILLSMP_API_KEY} via secrets backend or environment variable.`,
      );
    }

    const url = new URL(`${this.cfg.apiBase}${this.cfg.searchEndpoint}`);
    url.searchParams.set('q', query);
    if (options.sortBy) url.searchParams.set('sortBy', options.sortBy);

    const response = await this.fetchFn(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent,
      },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`SkillsMP search failed: HTTP ${response.status} ${body.slice(0, 200)}`);
    }

    const payload = (await response.json()) as SkillsMpResponse;
    if (payload.success === false) {
      throw new Error(`SkillsMP API error: ${payload.error?.message ?? 'unknown'}`);
    }

    const raw = extractSkillsArray(payload);
    const limit = options.limit ?? 25;
    const results = raw.slice(0, limit).map((r) => this.normalizeResult(r));

    this.cachedResults.set(cacheKey, results);
    return results;
  }

  /**
   * AI semantic search. Falls back to keyword search if the user-supplied
   * query is empty. Uses the same response shape as `search`.
   */
  async aiSearch(query: string): Promise<SearchResult[]> {
    if (!query.trim()) return [];

    const token = await this.ctx.secrets.get(SECRET_KEYS.SKILLSMP_API_KEY);
    if (!token) {
      throw new Error(`SkillsMP requires a Bearer token (${SECRET_KEYS.SKILLSMP_API_KEY})`);
    }

    const url = new URL(`${this.cfg.apiBase}${this.cfg.aiSearchEndpoint}`);
    url.searchParams.set('q', query);

    const response = await this.fetchFn(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent,
      },
    });

    if (!response.ok) {
      throw new Error(`SkillsMP AI search failed: HTTP ${response.status}`);
    }

    const payload = (await response.json()) as SkillsMpResponse;
    if (payload.success === false) {
      throw new Error(`SkillsMP API error: ${payload.error?.message ?? 'unknown'}`);
    }

    const raw = extractSkillsArray(payload);
    return raw.map((r) => this.normalizeResult(r));
  }

  /**
   * Resolve a skill identifier (typically the `name` field) into a concrete
   * GitHub repo + path + ref. The bash version did this by re-querying the
   * search endpoint and picking the best name match — we do the same.
   */
  async resolveSource(id: string): Promise<ResolvedSource> {
    // Try to find the skill in any cached result first
    for (const cached of this.cachedResults.values()) {
      const hit = cached.find((r) => r.id === id || r.name === id);
      if (hit) {
        return this.toResolvedSource(hit);
      }
    }

    // Fall back to a fresh search by name
    const fresh = await this.search({ query: id, limit: 5 });
    const exact = fresh.find((r) => r.name === id || r.id === id) ?? fresh[0];
    if (!exact) {
      throw new Error(`SkillsMP: could not resolve plugin '${id}'`);
    }
    return this.toResolvedSource(exact);
  }

  // ============================================================
  // Internals
  // ============================================================

  private normalizeResult(raw: SkillsMpRawSkill): SearchResult {
    const repo = raw.repo ?? raw.repository;
    const rawPath = raw.path ?? raw.skill_path;
    const stars = raw.stars ?? raw.stargazers_count;
    const id = raw.id ?? raw.name ?? '';

    // The API sometimes returns the skill name as the path (e.g. "electron")
    // instead of a repo-relative directory. A bare name with no slashes and
    // no leading dot is almost certainly not a valid repo path — treat it as
    // root-of-repo so the fetch doesn't fail.
    const path = rawPath && !rawPath.includes('/') && rawPath !== '.'
      ? '.'
      : rawPath;

    return {
      id,
      name: raw.name ?? id,
      description: raw.description ?? '',
      marketplace: this.id,
      repo,
      path,
      ref: raw.ref ?? raw.version,
      stars,
      tags: raw.tags,
      category: raw.category,
      trustScore: TRUST_SCORES[this.trustTier],
      raw,
    };
  }

  private toResolvedSource(result: SearchResult): ResolvedSource {
    if (!result.repo) {
      throw new Error(`SkillsMP result '${result.name}' has no repo URL`);
    }
    return {
      repo: result.repo,
      path: result.path ?? '.',
      ref: result.ref ?? 'HEAD',
      marketplace: this.id,
    };
  }
}

// ============================================================
// Helper: extract skills array from one of several response shapes
// ============================================================

function extractSkillsArray(payload: SkillsMpResponse): SkillsMpRawSkill[] {
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === 'object' && 'skills' in payload.data) {
    return payload.data.skills;
  }
  if (Array.isArray(payload.skills)) return payload.skills;
  return [];
}
