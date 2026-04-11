/**
 * meta.ts — Multi-marketplace orchestrator
 *
 * Runs every registered marketplace adapter in parallel, dedupes the
 * results by source repo URL, and ranks them so vendor-official entries
 * appear first. The VS Code extension and the CLI both call into this
 * orchestrator instead of the individual adapters.
 *
 * The orchestrator is fault-tolerant: if one adapter throws (rate limit,
 * missing API key, network blip), the others still return their results
 * and the failing adapter is reported in `meta.errors`.
 *
 * The dedup key is `repo` lowercase. When the same repo appears in
 * multiple marketplaces (e.g. SkillsMP scrapes a Vercel-published repo),
 * the higher-tier marketplace wins and the others are recorded under
 * `alsoFoundIn` so the UI can show "Also available on SkillsMP".
 */

import { join } from 'node:path';
import type { LibraryPaths } from '../config.js';
import type { SearchResult } from '../types.js';
import type { SecretBackend } from '../secrets.js';
import { AnthropicAdapter } from './anthropic.js';
import { GitHubCatalogAdapter } from './github-catalog.js';
import { GithubTopicAdapter } from './github.js';
import { SkillsMpAdapter } from './skillsmp.js';
import { VercelSkillsAdapter } from './vercel.js';
import type {
  AdapterContext,
  MarketplaceAdapter,
  ResolvedSource,
  SearchOptions,
} from './adapter.js';
import { defaultUserAgent } from './adapter.js';

// ============================================================
// Public types
// ============================================================

export interface MetaSearchResult extends SearchResult {
  /** Other marketplace IDs that also surfaced this same repo */
  alsoFoundIn: string[];
}

export interface MetaSearchReport {
  results: MetaSearchResult[];
  /** Per-adapter outcome (success or error) for diagnostic display */
  perAdapter: Record<
    string,
    { count: number; error?: string; durationMs: number }
  >;
}

export interface MetaOrchestratorOptions {
  /** Subset of adapter IDs to use; defaults to all four */
  enabledAdapters?: string[];
}

// ============================================================
// Orchestrator
// ============================================================

export class MetaOrchestrator {
  private readonly adapters: Map<string, MarketplaceAdapter>;

  constructor(ctx: AdapterContext, options: MetaOrchestratorOptions = {}) {
    const all: MarketplaceAdapter[] = [
      new AnthropicAdapter(ctx),
      new VercelSkillsAdapter(ctx),
      new SkillsMpAdapter(ctx),
      new GithubTopicAdapter(ctx),
      new GitHubCatalogAdapter(ctx),
    ];

    const enabled = options.enabledAdapters
      ? new Set(options.enabledAdapters)
      : new Set(all.map((a) => a.id));

    this.adapters = new Map();
    for (const adapter of all) {
      if (enabled.has(adapter.id)) {
        this.adapters.set(adapter.id, adapter);
      }
    }
  }

  /** Get a single adapter by ID (used by the install pipeline for resolution) */
  getAdapter(id: string): MarketplaceAdapter | undefined {
    return this.adapters.get(id);
  }

  /** List all configured adapters in trust-tier order */
  listAdapters(): MarketplaceAdapter[] {
    return [...this.adapters.values()].sort(
      (a, b) => trustWeight(b.trustTier) - trustWeight(a.trustTier),
    );
  }

  /**
   * Search every adapter in parallel, dedupe by source repo URL, and rank
   * by trust tier + star count.
   */
  async searchAll(options: SearchOptions): Promise<MetaSearchReport> {
    const perAdapter: MetaSearchReport['perAdapter'] = {};
    const allResults: SearchResult[] = [];

    const promises = [...this.adapters.values()].map(async (adapter) => {
      const start = Date.now();
      try {
        const results = await adapter.search(options);
        perAdapter[adapter.id] = {
          count: results.length,
          durationMs: Date.now() - start,
        };
        return results;
      } catch (err) {
        perAdapter[adapter.id] = {
          count: 0,
          error: (err as Error).message,
          durationMs: Date.now() - start,
        };
        return [] as SearchResult[];
      }
    });

    const settled = await Promise.all(promises);
    for (const batch of settled) {
      allResults.push(...batch);
    }

    const merged = mergeAndRank(allResults);
    return { results: merged, perAdapter };
  }

  /**
   * Resolve a free-form identifier (`name@marketplace`, raw URL, or
   * shorthand like `owner/repo`) into a concrete GitHub source. Tries
   * each adapter in trust-tier order until one succeeds.
   *
   * If the identifier carries an explicit `@marketplace` suffix, only
   * that adapter is consulted.
   */
  async resolveAny(identifier: string): Promise<ResolvedSource> {
    const trimmed = identifier
      .replace(/^claude\s+plugin\s+install\s+/i, '')
      .replace(/\s*--scope\s+\S+/g, '')
      .trim();

    // Explicit @marketplace suffix
    const explicitMatch = trimmed.match(/^([a-z0-9-]+)@([a-z0-9-]+)$/);
    if (explicitMatch) {
      const [, name, marketplaceId] = explicitMatch;
      const adapter = this.adapters.get(marketplaceId!);
      if (!adapter) {
        throw new Error(
          `No adapter registered for marketplace '${marketplaceId}'. Available: ${[...this.adapters.keys()].join(', ')}`,
        );
      }
      return adapter.resolveSource(name!);
    }

    // Plain GitHub URL
    if (/github\.com\//i.test(trimmed)) {
      // Use the GitHub adapter directly — it just looks up default branch
      const ghAdapter = this.adapters.get('github');
      if (ghAdapter) return ghAdapter.resolveSource(trimmed);
    }

    // skills.sh URL or `owner/repo` shorthand → Vercel adapter
    if (
      /skills\.sh\//i.test(trimmed) ||
      /^npx\s+skills/i.test(trimmed) ||
      /^[a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+/.test(trimmed)
    ) {
      const vercel = this.adapters.get('vercel');
      if (vercel) {
        try {
          return await vercel.resolveSource(trimmed);
        } catch {
          // Fall through to per-adapter fallback below
        }
      }
    }

    // Last resort: try every adapter in trust order until one resolves
    const errors: string[] = [];
    for (const adapter of this.listAdapters()) {
      try {
        return await adapter.resolveSource(trimmed);
      } catch (err) {
        errors.push(`${adapter.id}: ${(err as Error).message}`);
      }
    }

    throw new Error(
      `Could not resolve '${identifier}' through any marketplace.\n  ${errors.join('\n  ')}`,
    );
  }
}

// ============================================================
// Helpers
// ============================================================

function trustWeight(tier: string): number {
  switch (tier) {
    case 'vendor-official':
      return 100;
    case 'verified':
      return 80;
    case 'aggregator':
      return 50;
    case 'community':
      return 25;
    default:
      return 0;
  }
}

/**
 * Merge results from multiple adapters into a deduped, ranked list.
 * Dedup key: lowercase repo URL.
 */
function mergeAndRank(results: SearchResult[]): MetaSearchResult[] {
  const byKey = new Map<string, MetaSearchResult>();

  for (const result of results) {
    const key = (result.repo ?? result.id ?? '').toLowerCase();
    if (!key) continue;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...result, alsoFoundIn: [] });
      continue;
    }

    // The higher-tier adapter wins. If the new result has a higher trust
    // score, replace the existing entry but preserve the dedupe trail.
    const existingTrust = existing.trustScore ?? 0;
    const newTrust = result.trustScore ?? 0;

    if (newTrust > existingTrust) {
      const previousMarketplace = existing.marketplace;
      byKey.set(key, {
        ...result,
        alsoFoundIn: [...existing.alsoFoundIn, previousMarketplace],
      });
    } else {
      // Keep the existing winner but record that this adapter also found it
      if (!existing.alsoFoundIn.includes(result.marketplace)) {
        existing.alsoFoundIn.push(result.marketplace);
      }
    }
  }

  // Sort by trustScore desc, then stars desc
  return [...byKey.values()].sort((a, b) => {
    const tA = a.trustScore ?? 0;
    const tB = b.trustScore ?? 0;
    if (tA !== tB) return tB - tA;
    return (b.stars ?? 0) - (a.stars ?? 0);
  });
}

// ============================================================
// Convenience factory used by the CLI
// ============================================================

/**
 * Build a MetaOrchestrator with sensible defaults for the CLI binary.
 * The CLI passes an EnvSecretBackend; the VS Code extension constructs
 * its own with VSCodeSecretBackend.
 */
export function createMetaOrchestrator(
  secrets: SecretBackend,
  paths?: LibraryPaths,
  options?: MetaOrchestratorOptions,
): MetaOrchestrator {
  // Check multiple catalog locations: the library root's catalog dir,
  // and the extension/data dir (for when AGENT_SKILLS_HOME points at the repo root)
  const catalogLocal = paths?.catalogFile ?? '';
  const catalogBundled = paths
    ? join(paths.root, 'extension', 'data', 'catalog.json')
    : '';

  const ctx: AdapterContext = {
    secrets,
    userAgent: defaultUserAgent(),
    catalogPaths: paths
      ? { bundled: catalogBundled, local: catalogLocal }
      : undefined,
  };
  return new MetaOrchestrator(ctx, options);
}
