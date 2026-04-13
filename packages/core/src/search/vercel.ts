/**
 * vercel.ts — Vercel skills.sh marketplace adapter
 *
 * skills.sh is Vercel's open agent skills directory with 90,000+ skills.
 * It exposes a public search API at:
 *
 *     GET https://skills.sh/api/search?q=<query>&limit=<n>
 *
 * which returns fuzzy-matched skills with install counts, source repos,
 * and skill identifiers. This adapter wraps that API for search() and
 * resolves skill identifiers to GitHub repo URLs for install.
 *
 * The trust tier is `verified` — skills.sh is operated by Vercel and
 * tracks installs and provenance for all listed skills.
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

const SKILLS_SH_SEARCH_URL = 'https://skills.sh/api/search';

/**
 * Maximum results the skills.sh API will return per request.
 * Requests above this are clamped.
 */
const API_MAX_LIMIT = 100;

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

// ============================================================
// skills.sh API types
// ============================================================

interface SkillsShSkillEntry {
  id: string;           // e.g. "dbt-labs/dbt-agent-skills/fetching-dbt-docs"
  skillId: string;      // e.g. "fetching-dbt-docs"
  name: string;         // e.g. "fetching-dbt-docs"
  installs: number;     // e.g. 135
  source: string;       // e.g. "dbt-labs/dbt-agent-skills"
  isDuplicate?: boolean;
}

interface SkillsShSearchResponse {
  query: string;
  searchType: string;   // "fuzzy"
  skills: SkillsShSkillEntry[];
  count: number;
  duration_ms: number;
}

// ============================================================
// Adapter implementation
// ============================================================

export class VercelSkillsAdapter implements MarketplaceAdapter {
  readonly id = 'vercel';
  readonly displayName = 'Vercel skills.sh';
  readonly trustTier = 'verified' as const;
  readonly icon = 'rocket';

  private readonly userAgent: string;

  private cache: Map<string, { data: SkillsShSearchResponse; expiresAt: number }> = new Map();

  constructor(private readonly ctx: AdapterContext) {
    this.userAgent = ctx.userAgent ?? defaultUserAgent();
  }

  /**
   * Always available — skills.sh search API is public with no auth required.
   */
  async isAvailable(): Promise<boolean> {
    return true;
  }

  /**
   * Search the skills.sh catalog via the public search API.
   * Returns up to `limit` results (max 100 per API constraint).
   *
   * If no query is provided, returns an empty array — the API requires
   * a non-empty query string.
   */
  async search(options: SearchOptions): Promise<SearchResult[]> {
    const query = options.query?.trim() ?? '';
    if (!query) {
      return [];
    }

    const limit = Math.min(options.limit ?? 25, API_MAX_LIMIT);
    const cacheKey = `${query}|${limit}`;

    // Check cache
    if (!options.noCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data.skills
          .filter((s) => !s.isDuplicate)
          .slice(0, limit)
          .map((s) => this.normalizeResult(s));
      }
    }

    const url = new URL(SKILLS_SH_SEARCH_URL);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': this.userAgent,
    };

    let response;
    try {
      response = await request(url.toString(), { headers });
    } catch (err) {
      throw new Error(`Vercel skills.sh search failed: ${(err as Error).message}`);
    }

    if (response.statusCode !== 200) {
      throw new Error(
        `Vercel skills.sh search failed: HTTP ${response.statusCode}`,
      );
    }

    const data = (await response.body.json()) as SkillsShSearchResponse;

    // Cache the response
    this.cache.set(cacheKey, { data, expiresAt: Date.now() + CACHE_TTL_MS });

    return data.skills
      .filter((s) => !s.isDuplicate)
      .slice(0, limit)
      .map((s) => this.normalizeResult(s));
  }

  /**
   * Resolve any of these forms to a GitHub repo URL:
   *   - `owner/repo`
   *   - `owner/repo/skill-name`
   *   - `npx skills add owner/repo`
   *   - `https://skills.sh/owner/repo[/skill-name]`
   *   - `https://github.com/owner/repo[/...]` (passthrough)
   *
   * skills.sh uses flat identifiers (owner/repo/skill-slug) that don't
   * correspond to the actual filesystem layout. The slug "electron" could
   * live at `skills/electron/`, `electron/`, or the repo root. We probe
   * the GitHub Contents API for the real location.
   */
  async resolveSource(id: string): Promise<ResolvedSource> {
    const cleaned = id
      .replace(/^npx\s+skills\s+add\s+/i, '')
      .replace(/^https?:\/\/skills\.sh\//i, '')
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .trim();

    // owner/repo or owner/repo/skill-name
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error(`Vercel adapter: cannot parse identifier '${id}'`);
    }

    const owner = parts[0]!;
    const repo = parts[1]!;
    const slug = parts.length > 2 ? parts.slice(2).join('/') : undefined;

    // Verify the repo exists via GitHub API and get default branch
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
      }
    } catch {
      // Soft fail — fall back to "main"
    }

    // Resolve the actual skill path inside the repo. The skills.sh slug
    // is not a filesystem path — we need to probe the GitHub Contents API
    // to find where skill.md actually lives.
    const skillPath = slug
      ? await this.probeSkillPath(owner, repo, slug, defaultBranch, headers)
      : '.';

    return {
      repo: `https://github.com/${owner}/${repo}.git`,
      path: skillPath,
      ref: defaultBranch,
      marketplace: this.id,
    };
  }

  /**
   * Probe the GitHub Contents API for common skill path patterns.
   * Returns the first path that contains a SKILL.md or skill.md file,
   * or falls back to '.' (repo root) if none match.
   */
  private async probeSkillPath(
    owner: string,
    repo: string,
    slug: string,
    ref: string,
    headers: Record<string, string>,
  ): Promise<string> {
    // Candidate paths, most specific first
    const candidates = [
      slug,                         // exact slug as path (e.g. "electron")
      `skills/${slug}`,             // common convention
      `plugins/${slug}`,            // Anthropic convention
      `agent-skills/${slug}`,       // another common convention
    ];

    for (const candidate of candidates) {
      try {
        const url = `https://api.github.com/repos/${owner}/${repo}/contents/${candidate}?ref=${ref}`;
        const response = await request(url, { headers });
        if (response.statusCode === 200) {
          const contents = (await response.body.json()) as Array<{ name: string }>;
          // Check if the directory contains a skill.md file
          if (Array.isArray(contents) && contents.some(
            (f) => f.name.toLowerCase() === 'skill.md',
          )) {
            return candidate;
          }
        } else {
          // Consume body to avoid socket leak
          await response.body.text();
        }
      } catch {
        // Path doesn't exist or API error — try next candidate
      }
    }

    // Also check the repo root
    try {
      const url = `https://api.github.com/repos/${owner}/${repo}/contents/?ref=${ref}`;
      const response = await request(url, { headers });
      if (response.statusCode === 200) {
        const contents = (await response.body.json()) as Array<{ name: string }>;
        if (Array.isArray(contents) && contents.some(
          (f) => f.name.toLowerCase() === 'skill.md',
        )) {
          return '.';
        }
      } else {
        await response.body.text();
      }
    } catch {
      // Soft fail
    }

    // Last resort — return '.' and let the fetch pipeline handle it
    return '.';
  }

  // ============================================================
  // Internals
  // ============================================================

  private normalizeResult(skill: SkillsShSkillEntry): SearchResult {
    // skill.source is "owner/repo", skill.id is "owner/repo/skill-name"
    const repo = `https://github.com/${skill.source}.git`;

    // skills.sh uses flat identifiers (owner/repo/skill-name) that don't
    // correspond to the actual filesystem path inside the repo. The real
    // path could be "skills/<name>", "<name>", ".", or something else
    // entirely. We store the skill slug and defer path resolution to
    // resolveSource() which probes the GitHub API for the actual location.
    const skillSlug = skill.id.replace(`${skill.source}/`, '') || '.';

    return {
      id: skill.id,
      name: skill.skillId || skill.name,
      description: '', // skills.sh search API doesn't return descriptions
      marketplace: this.id,
      repo,
      path: skillSlug,
      ref: 'HEAD',
      stars: skill.installs,
      tags: [],
      trustScore: TRUST_SCORES[this.trustTier],
      raw: skill,
    };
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
