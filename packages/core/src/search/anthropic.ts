/**
 * anthropic.ts — Anthropic claude-plugins-official adapter
 *
 * The official Anthropic-managed marketplace at
 * github.com/anthropics/claude-plugins-official ships a top-level
 * `.claude-plugin/marketplace.json` that lists every vetted plugin and
 * its source. This adapter fetches that file via GitHub raw URL, parses
 * the plugin entries, and exposes them as SearchResults.
 *
 * Highest trust tier — every entry is curated by Anthropic.
 *
 * Each plugin entry's source object can be one of:
 *   { source: "url",        url: "https://github.com/.../repo.git", sha: "..." }
 *   { source: "git-subdir", url: "...",                              path: "subdir/" }
 *   "./relative/path"  (rare, for plugins co-located in this repo)
 */

import { request } from 'undici';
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

const MARKETPLACE_URL =
  'https://raw.githubusercontent.com/anthropics/claude-plugins-official/main/.claude-plugin/marketplace.json';

/**
 * The repo that hosts co-located plugins. Any plugin whose `source` field
 * is a bare relative string (or an object with only a `path`) lives here.
 */
const ANTHROPIC_MARKETPLACE_REPO =
  'https://github.com/anthropics/claude-plugins-official.git';

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// ============================================================
// marketplace.json types
// ============================================================

interface PluginSourceObject {
  source?: 'url' | 'git-subdir' | 'github' | 'npm';
  url?: string;
  repo?: string;
  path?: string;
  ref?: string;
  sha?: string;
}

type PluginSource = PluginSourceObject | string;

interface AnthropicPluginEntry {
  name: string;
  description?: string;
  category?: string;
  source: PluginSource;
  homepage?: string;
  version?: string;
  author?: { name?: string; email?: string };
  owner?: { name?: string; email?: string };
  tags?: string[];
  keywords?: string[];
}

interface AnthropicMarketplaceFile {
  $schema?: string;
  name: string;
  description?: string;
  owner?: { name?: string; email?: string };
  plugins: AnthropicPluginEntry[];
}

// ============================================================
// Adapter implementation
// ============================================================

export class AnthropicAdapter implements MarketplaceAdapter {
  readonly id = 'anthropic';
  readonly displayName = 'Anthropic Official';
  readonly trustTier = 'vendor-official' as const;
  readonly icon = 'verified';

  private readonly userAgent: string;

  private cache: { data: AnthropicMarketplaceFile; expiresAt: number } | null = null;

  constructor(private readonly ctx: AdapterContext) {
    this.userAgent = ctx.userAgent ?? defaultUserAgent();
  }

  /** Always available — the marketplace.json is public */
  async isAvailable(): Promise<boolean> {
    return true;
  }

  /**
   * Fetch the marketplace.json (with TTL cache) and filter the plugin
   * list locally. The Anthropic catalog is small enough (~200 plugins)
   * that client-side filtering is fine.
   */
  async search(options: SearchOptions): Promise<SearchResult[]> {
    const data = await this.loadMarketplace(options.noCache === true);
    const limit = options.limit ?? 25;
    const query = options.query?.trim().toLowerCase() ?? '';
    const categoryFilter = options.category?.trim().toLowerCase();

    const filtered = data.plugins.filter((plugin) => {
      if (categoryFilter && plugin.category?.toLowerCase() !== categoryFilter) {
        return false;
      }
      if (!query) return true;

      const haystack = [
        plugin.name,
        plugin.description ?? '',
        plugin.category ?? '',
        ...(plugin.tags ?? []),
        ...(plugin.keywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });

    return filtered.slice(0, limit).map((plugin) => this.normalizeResult(plugin));
  }

  /**
   * Resolve a plugin name (or `name@anthropic`) into a concrete GitHub repo.
   */
  async resolveSource(id: string): Promise<ResolvedSource> {
    const cleaned = id.replace(/@anthropic$/i, '').trim();
    const data = await this.loadMarketplace(false);

    const plugin = data.plugins.find((p) => p.name === cleaned);
    if (!plugin) {
      throw new Error(`Anthropic adapter: plugin '${cleaned}' not found in marketplace`);
    }

    return this.toResolvedSource(plugin);
  }

  // ============================================================
  // Internals
  // ============================================================

  private async loadMarketplace(noCache: boolean): Promise<AnthropicMarketplaceFile> {
    const now = Date.now();
    if (!noCache && this.cache && this.cache.expiresAt > now) {
      return this.cache.data;
    }

    const githubToken = await this.tryGithubToken();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': this.userAgent,
    };
    if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

    let response;
    try {
      response = await request(MARKETPLACE_URL, { headers });
    } catch (err) {
      throw new Error(`Anthropic marketplace fetch failed: ${(err as Error).message}`);
    }

    if (response.statusCode !== 200) {
      throw new Error(
        `Anthropic marketplace fetch failed: HTTP ${response.statusCode}`,
      );
    }

    const data = (await response.body.json()) as AnthropicMarketplaceFile;
    this.cache = { data, expiresAt: now + CACHE_TTL_MS };
    return data;
  }

  private normalizeResult(plugin: AnthropicPluginEntry): SearchResult {
    const sourceInfo = this.extractSourceMetadata(plugin.source);

    return {
      id: plugin.name,
      name: plugin.name,
      description: plugin.description ?? '',
      marketplace: this.id,
      repo: sourceInfo.repo,
      path: sourceInfo.path,
      ref: sourceInfo.ref,
      tags: [...(plugin.tags ?? []), ...(plugin.keywords ?? [])],
      category: plugin.category,
      trustScore: TRUST_SCORES[this.trustTier],
      raw: plugin,
    };
  }

  private toResolvedSource(plugin: AnthropicPluginEntry): ResolvedSource {
    const sourceInfo = this.extractSourceMetadata(plugin.source);
    if (!sourceInfo.repo) {
      throw new Error(
        `Anthropic plugin '${plugin.name}' has no resolvable repo URL`,
      );
    }
    return {
      repo: sourceInfo.repo,
      path: sourceInfo.path ?? '.',
      ref: sourceInfo.ref ?? 'HEAD',
      marketplace: this.id,
      sha: sourceInfo.sha,
    };
  }

  /**
   * Normalize the variety of source object shapes that the Anthropic
   * marketplace.json uses (`url`, `git-subdir`, `github`, npm package, a
   * bare relative string, etc.) into a uniform { repo, path, ref, sha } shape.
   *
   * Co-located plugins in the claude-plugins-official repo use a bare
   * relative string for the source (e.g. `"./plugins/code-review"`). For
   * those, the repo URL is claude-plugins-official itself and the string
   * becomes the sparse-checkout path. Without this branch, install attempts
   * on co-located plugins fail with "no resolvable repo URL" because the
   * string path doesn't carry the implicit host repo.
   */
  private extractSourceMetadata(source: PluginSource): {
    repo?: string;
    path?: string;
    ref?: string;
    sha?: string;
  } {
    // Relative path inside claude-plugins-official (the most common case
    // for Anthropic-authored plugins like code-review, autofix-bot, etc.)
    if (typeof source === 'string') {
      return {
        repo: ANTHROPIC_MARKETPLACE_REPO,
        path: source.replace(/^\.\//, ''),
        ref: 'main',
      };
    }

    if (source.source === 'url' || source.source === 'github') {
      return {
        repo: source.url ?? source.repo,
        path: source.path,
        ref: source.ref,
        sha: source.sha,
      };
    }

    if (source.source === 'git-subdir') {
      return {
        repo: source.url ?? source.repo,
        path: source.path ?? '.',
        ref: source.ref,
        sha: source.sha,
      };
    }

    // npm sources are not currently supported by the install pipeline
    if (source.source === 'npm') {
      return {};
    }

    // Object source with no explicit `source` discriminator but an
    // explicit url/repo — use it directly
    if (source.url || source.repo) {
      return {
        repo: source.url ?? source.repo,
        path: source.path,
        ref: source.ref,
        sha: source.sha,
      };
    }

    // Object source with only a path (co-located plugin in object form)
    if (source.path) {
      return {
        repo: ANTHROPIC_MARKETPLACE_REPO,
        path: source.path.replace(/^\.\//, ''),
        ref: source.ref ?? 'main',
      };
    }

    return {};
  }

  private async tryGithubToken(): Promise<string | undefined> {
    try {
      const token = await this.ctx.secrets.get('GITHUB_TOKEN');
      return token && token.length > 0 ? token : undefined;
    } catch {
      return undefined;
    }
  }
}
