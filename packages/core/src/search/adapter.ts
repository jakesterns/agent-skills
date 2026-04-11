/**
 * adapter.ts — Common interface for marketplace adapters
 *
 * Every marketplace (SkillsMP, Vercel skills.sh, Anthropic claude-plugins-official,
 * GitHub topic search) implements this interface. The meta orchestrator and the
 * VS Code extension only depend on this contract — never on the concrete
 * adapters — which keeps it trivial to add a new marketplace in the future.
 *
 * Adapters are NOT responsible for installation. They only deal with discovery
 * and source resolution. Once an adapter resolves a search hit to a concrete
 * GitHub repo + path + ref, the install pipeline takes over.
 */

import type { SearchResult } from '../types.js';
import type { SecretBackend } from '../secrets.js';

// ============================================================
// Search options
// ============================================================

export interface SearchOptions {
  /** Free-form keyword query */
  query?: string;
  /** Optional category filter (devops, code-quality, etc.) */
  category?: string;
  /** Optional tag filter */
  tags?: string[];
  /** Maximum number of results to return per adapter */
  limit?: number;
  /** Sort key — adapter-specific ("stars" | "updated" | "name" | etc.) */
  sortBy?: string;
  /** Force a refresh, bypassing the in-memory cache (if any) */
  noCache?: boolean;

  // ── Rich filter dimensions (Phase 9) ──────────────────────

  /** Filter by tool name (e.g. "dbt", "docker") */
  tools?: string[];
  /** Filter by target role (e.g. "backend-engineer", "devops") */
  roles?: string[];
  /** Filter by functionality (e.g. "code-review", "testing") */
  functionality?: string[];
  /** Filter by methodology (e.g. "static-analysis", "llm-driven") */
  methodology?: string[];
  /** Filter by interest/topic area (e.g. "web3-crypto", "gaming") */
  interests?: string[];
  /** Only return vendor-official results */
  vendorOnly?: boolean;
  /** Filter by specific vendor name */
  vendor?: string;
  /** Filter by quality badge type (e.g. "official-company", "high-stars", "trending") */
  badges?: string[];
  /** Exclude results with these caution badges (e.g. "stale", "low-stars") */
  excludeBadges?: string[];
}

// ============================================================
// Resolved source (after lookup)
// ============================================================

export interface ResolvedSource {
  /** GitHub repo URL ending in .git */
  repo: string;
  /** Path inside the repo where SKILL.md lives */
  path: string;
  /** Git ref (tag, branch, or sha) */
  ref: string;
  /** Marketplace identifier this resolved through */
  marketplace: string;
  /** Optional commit SHA for exact pinning */
  sha?: string;
}

// ============================================================
// Trust tiers (used by meta orchestrator for ranking)
// ============================================================

export type TrustTier =
  | 'vendor-official' // Anthropic, Vercel
  | 'verified' // Vercel skills.sh curated packages
  | 'aggregator' // SkillsMP scrapes
  | 'community'; // GitHub topic search

export const TRUST_SCORES: Record<TrustTier, number> = {
  'vendor-official': 100,
  verified: 80,
  aggregator: 50,
  community: 25,
};

// ============================================================
// Adapter interface
// ============================================================

export interface MarketplaceAdapter {
  /** Stable identifier matching the key in marketplace.json */
  readonly id: string;
  /** Human-readable name for UI display */
  readonly displayName: string;
  /** Trust tier — meta orchestrator ranks results by this */
  readonly trustTier: TrustTier;
  /** Optional icon name (used by the VS Code extension's tree view) */
  readonly icon?: string;

  /**
   * Returns true if the adapter has the credentials it needs to function.
   * Adapters that don't need authentication should always return true.
   */
  isAvailable(): Promise<boolean>;

  /**
   * Search the marketplace for skills.
   * Implementations should handle their own rate limiting and caching.
   * Errors should be thrown so the meta orchestrator can decide whether
   * to surface a partial result set.
   */
  search(options: SearchOptions): Promise<SearchResult[]>;

  /**
   * Resolve a search result (or a free-form identifier) to a concrete
   * GitHub repo + path + ref so the install pipeline can fetch it.
   *
   * The `id` parameter is the same value that comes back in
   * `SearchResult.id` from this adapter's `search()` method.
   */
  resolveSource(id: string): Promise<ResolvedSource>;
}

// ============================================================
// Adapter context (injected at construction time)
// ============================================================

export interface AdapterContext {
  /** Secret backend for API keys, GitHub tokens, etc. */
  secrets: SecretBackend;
  /** Optional override for testing — defaults to global fetch() */
  fetch?: typeof globalThis.fetch;
  /** User-Agent header sent on all requests */
  userAgent?: string;
  /** Paths to the pre-built skills catalog (Phase 9) */
  catalogPaths?: {
    /** Bundled with the extension .vsix */
    bundled: string;
    /** User-local refreshed copy at ~/.agent-skills/catalog/ */
    local: string;
  };
}

/**
 * Helper to compose the User-Agent header. The VS Code extension and CLI
 * each set their own version string here.
 */
export function defaultUserAgent(): string {
  return 'agent-skills/0.1.0 (+https://github.com/jakesterns/agent-skills)';
}
