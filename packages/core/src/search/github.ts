/**
 * github.ts — GitHub topic search adapter
 *
 * The widest net of all four marketplaces. Uses the GitHub Search API to
 * find repositories tagged with topics like `claude-skill`, `agent-skill`,
 * `skill-md`, or `claude-code-skill`. Surfaces brand-new community skills
 * before they reach SkillsMP, Vercel, or Anthropic.
 *
 * Trust tier: `community` (lowest). The meta orchestrator weights these
 * results below the curated marketplaces.
 *
 * Authentication is OPTIONAL. Without a GitHub PAT, the API allows
 * 60 requests/hour per IP. With a PAT, that jumps to 5000/hour. The
 * PAT lives in the SecretBackend under the GITHUB_TOKEN key.
 */

import { request } from 'undici';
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

/** Topic strings the adapter searches for, in order of preference */
const TARGET_TOPICS = [
  'claude-skill',
  'claude-code-skill',
  'agent-skill',
  'agent-skills',
  'skill-md',
];

const SEARCH_API = 'https://api.github.com/search/repositories';

// ============================================================
// API response types
// ============================================================

interface GithubRepoSummary {
  id: number;
  full_name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  topics: string[];
  default_branch: string;
  pushed_at: string;
  license?: { spdx_id?: string } | null;
  archived?: boolean;
}

interface GithubSearchResponse {
  total_count?: number;
  items?: GithubRepoSummary[];
  message?: string;
}

interface GithubCodeSearchItem {
  name: string;
  path: string;
  repository: {
    full_name: string;
    description?: string | null;
    default_branch?: string;
    stargazers_count?: number;
    topics?: string[];
    pushed_at?: string;
    license?: { spdx_id?: string } | null;
    archived?: boolean;
  };
}

interface GithubCodeSearchResponse {
  total_count?: number;
  items?: GithubCodeSearchItem[];
}

// ============================================================
// Adapter implementation
// ============================================================

export class GithubTopicAdapter implements MarketplaceAdapter {
  readonly id = 'github';
  readonly displayName = 'GitHub Topics';
  readonly trustTier = 'community' as const;
  readonly icon = 'github';

  private readonly userAgent: string;
  private cache: Map<string, { results: SearchResult[]; expiresAt: number }> = new Map();

  constructor(private readonly ctx: AdapterContext) {
    this.userAgent = ctx.userAgent ?? defaultUserAgent();
  }

  /**
   * The adapter is always "available" but functionality degrades sharply
   * without a GitHub token. Returns true regardless because we want users
   * to discover the source even if they have to wait through rate limiting.
   */
  async isAvailable(): Promise<boolean> {
    return true;
  }

  /**
   * Search GitHub for skill repositories. Runs two searches in parallel:
   *
   *   1. Topic-filtered: repos tagged with claude-skill/agent-skill topics
   *      matching the query (high confidence these are real skills)
   *   2. Broad SKILL.md search: repos whose name/description matches the
   *      query AND contain "SKILL" in their name or topics (catches the
   *      long tail of untagged skill repos)
   *
   * Results are deduplicated by repo full_name and merged.
   */
  async search(options: SearchOptions): Promise<SearchResult[]> {
    const limit = options.limit ?? 25;
    const userQuery = options.query?.trim() ?? '';
    if (!userQuery) return []; // Don't search GitHub with empty query
    const cacheKey = `${userQuery}|${limit}|${options.sortBy ?? 'best-match'}`;

    if (!options.noCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.results;
      }
    }

    const githubToken = await this.tryGithubToken();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': this.userAgent,
    };
    if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

    // Search 1: topic-filtered (high confidence skill repos)
    const topicFilter = TARGET_TOPICS.map((t) => `topic:${t}`).join(' ');
    const topicQuery = `${userQuery} ${topicFilter}`;

    // Search 2: broad skill repo search (name/description match + skill-related keywords)
    const broadQuery = `${userQuery} skill in:name,description,topics`;

    // Search 3: code search inside SKILL.md files (searches file contents)
    // This catches repos where the skill name/keyword appears in the
    // SKILL.md body but not in the repo name or description.
    // Only runs if user has a GitHub token (code search is heavily rate-limited without auth)
    const codeSearchEnabled = !!githubToken;

    const sortParams = this.buildSortParams(options.sortBy);

    // Run searches in parallel
    const searchPromises: Promise<SearchResult[]>[] = [
      this.runSearch(topicQuery, Math.min(limit, 50), headers, sortParams),
      this.runSearch(broadQuery, Math.min(limit, 50), headers, sortParams),
    ];

    if (codeSearchEnabled) {
      searchPromises.push(
        this.runCodeSearch(userQuery, Math.min(limit, 30), headers),
      );
    }

    const searchResults = await Promise.all(searchPromises);
    const [topicResults, broadResults, codeResults = []] = searchResults;

    // Deduplicate by repo full_name, topic results take priority
    const seen = new Set<string>();
    const merged: SearchResult[] = [];

    for (const result of topicResults) {
      const key = (result.repo ?? result.id).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(result);
      }
    }

    for (const result of broadResults) {
      const key = (result.repo ?? result.id).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(result);
      }
    }

    for (const result of codeResults) {
      const key = (result.repo ?? result.id).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(result);
      }
    }

    const final = merged.slice(0, limit);

    // Cache for 15 minutes
    this.cache.set(cacheKey, { results: final, expiresAt: Date.now() + 15 * 60 * 1000 });

    return final;
  }

  private buildSortParams(sortBy?: string): { sort: string; order: string } {
    if (sortBy === 'updated') return { sort: 'updated', order: 'desc' };
    return { sort: 'stars', order: 'desc' };
  }

  private async runSearch(
    query: string,
    perPage: number,
    headers: Record<string, string>,
    sortParams: { sort: string; order: string },
  ): Promise<SearchResult[]> {
    const url = new URL(SEARCH_API);
    url.searchParams.set('q', query);
    url.searchParams.set('per_page', String(Math.min(perPage, 100)));
    url.searchParams.set('sort', sortParams.sort);
    url.searchParams.set('order', sortParams.order);

    try {
      const response = await request(url.toString(), { headers });

      if (response.statusCode === 403) {
        // Rate limited — return empty rather than throwing
        await response.body.text().catch(() => '');
        return [];
      }

      if (response.statusCode !== 200) {
        await response.body.text().catch(() => '');
        return [];
      }

      const payload = (await response.body.json()) as GithubSearchResponse;
      const items = payload.items ?? [];
      return items
        .filter((item) => !item.archived)
        .map((item) => this.normalizeResult(item));
    } catch {
      return [];
    }
  }

  /**
   * Search inside SKILL.md file contents for the query term.
   * Uses the GitHub Code Search API which searches file bodies.
   * This catches repos where the keyword appears in the skill's
   * instructions or description but not in the repo name.
   *
   * Rate limit: 30 req/min (auth required). Returns gracefully
   * on rate limit or error — never blocks the other searches.
   */
  private async runCodeSearch(
    query: string,
    perPage: number,
    headers: Record<string, string>,
  ): Promise<SearchResult[]> {
    const codeQuery = `${query} filename:SKILL.md`;
    const url = new URL('https://api.github.com/search/code');
    url.searchParams.set('q', codeQuery);
    url.searchParams.set('per_page', String(Math.min(perPage, 100)));

    try {
      const response = await request(url.toString(), { headers });

      if (response.statusCode !== 200) {
        await response.body.text().catch(() => '');
        return [];
      }

      const payload = (await response.body.json()) as GithubCodeSearchResponse;
      const items = payload.items ?? [];

      // Deduplicate by repo (multiple SKILL.md matches per repo possible)
      const seenRepos = new Set<string>();
      const results: SearchResult[] = [];

      for (const item of items) {
        const fullName = item.repository.full_name;
        if (seenRepos.has(fullName)) continue;
        if (item.repository.archived) continue;
        seenRepos.add(fullName);

        results.push({
          id: fullName,
          name: fullName.split('/')[1] ?? fullName,
          description: item.repository.description ?? '',
          marketplace: this.id,
          repo: `https://github.com/${fullName}.git`,
          path: item.path.replace(/\/SKILL\.md$/i, '').replace(/^SKILL\.md$/i, '.'),
          ref: item.repository.default_branch ?? 'main',
          stars: item.repository.stargazers_count ?? 0,
          tags: item.repository.topics ?? [],
          trustScore: TRUST_SCORES[this.trustTier],
          raw: item,
        });
      }

      return results;
    } catch {
      return [];
    }
  }

  /**
   * Resolve a `owner/repo` identifier (or full GitHub URL) to a concrete
   * source. Looks up the default branch via the API.
   */
  async resolveSource(id: string): Promise<ResolvedSource> {
    const cleaned = id
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .trim();

    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error(`GitHub adapter: cannot parse identifier '${id}'`);
    }

    const owner = parts[0]!;
    const repo = parts[1]!;
    const skillPath = parts.length > 2 ? parts.slice(2).join('/') : '.';

    // Look up the default branch via the repo metadata endpoint
    const githubToken = await this.tryGithubToken();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': this.userAgent,
    };
    if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

    let defaultBranch = 'main';
    try {
      const response = await request(`https://api.github.com/repos/${owner}/${repo}`, {
        headers,
      });
      if (response.statusCode === 200) {
        const meta = (await response.body.json()) as { default_branch?: string };
        defaultBranch = meta.default_branch ?? 'main';
      } else if (response.statusCode === 404) {
        throw new Error(`Repository not found: ${owner}/${repo}`);
      }
    } catch (err) {
      // If lookup fails for non-404 reasons, fall back to "main"
      if ((err as Error).message.includes('not found')) throw err;
    }

    return {
      repo: `https://github.com/${owner}/${repo}.git`,
      path: skillPath,
      ref: defaultBranch,
      marketplace: this.id,
    };
  }

  // ============================================================
  // Internals
  // ============================================================

  private normalizeResult(item: GithubRepoSummary): SearchResult {
    return {
      id: item.full_name,
      name: item.full_name.split('/')[1] ?? item.full_name,
      description: item.description ?? '',
      marketplace: this.id,
      repo: `https://github.com/${item.full_name}.git`,
      path: '.',
      ref: item.default_branch,
      stars: item.stargazers_count,
      tags: item.topics,
      trustScore: TRUST_SCORES[this.trustTier],
      raw: item,
    };
  }

  private async tryGithubToken(): Promise<string | undefined> {
    try {
      const token = await this.ctx.secrets.get(SECRET_KEYS.GITHUB_TOKEN);
      return token && token.length > 0 ? token : undefined;
    } catch {
      return undefined;
    }
  }
}
