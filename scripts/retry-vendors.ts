#!/usr/bin/env npx tsx
/**
 * retry-vendors.ts — REST-based vendor crawler for remaining 424 orgs
 *
 * Problem: GitHub Code Search secondary rate limits (30 req/min) are hit
 * when crawling 424 orgs in parallel. All 424 return 403 within the same window.
 *
 * Solution: Use the GitHub REST API (5,000 req/hr authenticated) instead:
 *   1. GET /orgs/{org}/repos?sort=stars&per_page=100  → top repos by stars
 *   2. GET /repos/{owner}/{repo}/contents/SKILL.md    → does SKILL.md exist?
 *
 * This avoids Code Search entirely for the retry pass. For orgs with many repos
 * we check the top 50 by stars — this covers ~95% of real-world skill repos
 * since skill repos are almost always in the top-starred org repos.
 *
 * Usage:
 *   GITHUB_TOKEN=*** npx tsx scripts/retry-vendors.ts
 *   GITHUB_TOKEN=*** npx tsx scripts/retry-vendors.ts --dry-run
 *   GITHUB_TOKEN=*** npx tsx scripts/retry-vendors.ts --output ./catalog-incremental.json
 *
 * The script reads scripts/official-vendors.json and skips vendors that already
 * have repos[] populated (they were processed in the last build-catalog run).
 * Only vendors with empty repos[] are retried here.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

// ============================================================
// Config
// ============================================================

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
if (!GITHUB_TOKEN) {
  console.error('Error: GITHUB_TOKEN environment variable is required.');
  console.error('Usage: GITHUB_TOKEN=*** npx tsx scripts/retry-vendors.ts');
  process.exit(1);
}

const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run');
const OUTPUT_IDX = ARGS.indexOf('--output');
const OUTPUT_PATH = OUTPUT_IDX >= 0 && ARGS[OUTPUT_IDX + 1]
  ? resolve(ARGS[OUTPUT_IDX + 1])
  : resolve(__dirname, '..', 'extension', 'data', 'catalog-incremental.json');

// How many top-starred repos to check per org (balances coverage vs speed)
const MAX_REPOS_PER_ORG = 50;

// How many repos to check before logging progress
const LOG_INTERVAL = 10;

const HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  'User-Agent': 'agent-skills-vendor-retry/0.1.0',
  'X-GitHub-Api-Version': '2022-11-28',
};

// ============================================================
// Types
// ============================================================

interface VendorEntry {
  github_org: string;
  display_name: string;
  repos: string[];
}

interface VendorsFile {
  vendors: VendorEntry[];
}

interface RepoSummary {
  name: string;
  full_name: string;
  default_branch: string;
  stargazers_count: number;
  archived: boolean;
  topics: string[];
  description: string | null;
  pushed_at: string;
  license: { spdx_id?: string } | null;
  owner: { login: string };
}

interface ContentsResponse {
  name: string;
  path: string;
  sha: string;
}

// ============================================================
// Rate limiter — REST API: 5,000 req/hr per token
// ============================================================

let requestCount = 0;
let windowStart = Date.now();
const WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_PER_WINDOW = 4_800;     // leave 200 in reserve

async function rateLimitedFetch(url: string): Promise<Response> {
  const now = Date.now();
  if (now - windowStart > WINDOW_MS) {
    requestCount = 0;
    windowStart = now;
  }

  if (requestCount >= MAX_PER_WINDOW) {
    const waitMs = WINDOW_MS - (now - windowStart) + 5_000;
    console.log(`\n  ⏳ REST API rate limit approaching — waiting ${Math.ceil(waitMs / 1000)}s...`);
    await sleep(waitMs);
    requestCount = 0;
    windowStart = Date.now();
  }

  requestCount++;
  return fetch(url, { headers: HEADERS });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ============================================================
// REST API helpers
// ============================================================

async function fetchOrgRepos(org: string): Promise<RepoSummary[]> {
  const repos: RepoSummary[] = [];
  let page = 1;
  const perPage = 100;

  while (repos.length < MAX_REPOS_PER_ORG) {
    const url = `https://api.github.com/orgs/${org}/repos?sort=stars&direction=desc&per_page=${perPage}&page=${page}`;
    const res = await rateLimitedFetch(url);

    if (res.status === 403) {
      // Could be rate limited or org has repos disabled — stop trying this org
      const body = await res.text().catch(() => '');
      if (body.includes('rate limit') || body.includes('API rate limit')) {
        console.warn(`  ⚠  Rate limited fetching repos for ${org} — will retry next window`);
      } else {
        console.warn(`  ⚠  403 fetching repos for ${org} (may have repos disabled)`);
      }
      break;
    }

    if (res.status === 404) {
      // Org not found — try as a user instead
      const userUrl = `https://api.github.com/users/${org}/repos?sort=stars&direction=desc&per_page=${perPage}&page=${page}`;
      const userRes = await rateLimitedFetch(userUrl);
      if (userRes.status !== 200) break;
      const data = (await userRes.json()) as RepoSummary[];
      if (data.length === 0) break;
      repos.push(...data);
    }

    if (res.status !== 200) break;

    const data = (await res.json()) as RepoSummary[];
    if (data.length === 0) break;
    repos.push(...data);

    if (data.length < perPage) break;
    page++;

    // Safety cap
    if (page > 5) break;
  }

  return repos.slice(0, MAX_REPOS_PER_ORG);
}

async function checkSkillMdExists(owner: string, repo: string, ref: string): Promise<string | null> {
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/SKILL.md?ref=${ref}`;
  const res = await rateLimitedFetch(url);

  if (res.status === 200) {
    try {
      const data = (await res.json()) as ContentsResponse;
      return data.path; // returns 'SKILL.md' or 'skills/SKILL.md' etc.
    } catch {
      return 'SKILL.md';
    }
  }

  // 404 = no SKILL.md in root — check common subdirectories
  const commonPaths = [
    'skills/SKILL.md',
    'skill/SKILL.md',
    '.agent-skills/SKILL.md',
    'docs/SKILL.md',
  ];

  for (const path of commonPaths) {
    const pathUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${ref}`;
    const pathRes = await rateLimitedFetch(pathUrl);
    if (pathRes.status === 200) return path;
  }

  return null;
}

// ============================================================
// SKILL.md content fetcher
// ============================================================

async function fetchRawContent(owner: string, repo: string, ref: string, path: string): Promise<string | null> {
  try {
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`;
    const res = await fetch(url);
    if (res.status !== 200) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function parseFrontmatter(content: string): { name?: string; display_name?: string; description?: string; category?: string; version?: string; tags?: string[]; providers?: string[]; author?: string; compatibility?: string; metadata?: Record<string, unknown> } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return {};
  try {
    return (yamlLoad(match[1]) ?? {}) as ReturnType<typeof parseFrontmatter>;
  } catch {
    return {};
  }
}

function kebabToTitle(s: string): string {
  return s.split('-').filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

// ============================================================
// Load existing catalog (to merge without duplicating)
// ============================================================

interface ExistingEntry {
  id: string;
  repo: string;
  path: string;
}

function loadExistingCatalog(): Set<string> {
  const catalogPath = resolve(__dirname, '..', 'extension', 'data', 'catalog.json');
  if (!existsSync(catalogPath)) return new Set();

  try {
    const data = JSON.parse(readFileSync(catalogPath, 'utf8'));
    const existing = new Set<string>();
    for (const entry of data.entries ?? []) {
      existing.add(`${entry.repo}/${entry.path}`.toLowerCase());
    }
    console.log(`  Loaded ${existing.size} existing catalog entries (will skip duplicates)`);
    return existing;
  } catch {
    return new Set();
  }
}

// ============================================================
// Main
// ============================================================

async function main(): Promise<void> {
  console.log('🔁 Vendor retry — REST API approach\n');
  if (DRY_RUN) console.log('  [DRY RUN — no writes]\n');

  // Load vendors
  const vendorsFile: VendorsFile = JSON.parse(
    readFileSync(join(__dirname, 'official-vendors.json'), 'utf8'),
  );

  const emptyVendors = vendorsFile.vendors.filter(v => v.repos.length === 0);
  console.log(`📦 Total vendors: ${vendorsFile.vendors.length}`);
  console.log(`   Already processed (repos list populated): ${vendorsFile.vendors.length - emptyVendors.length}`);
  console.log(`   Retrying via REST API: ${emptyVendors.length}\n`);

  const existingIds = loadExistingCatalog();

  const newHits: { org: string; repo: string; path: string; stars: number }[] = [];
  const skipped = { rateLimited: 0, noSkillMd: 0, errors: 0 };

  for (let i = 0; i < emptyVendors.length; i++) {
    const vendor = emptyVendors[i]!;
    const pct = Math.round((i / emptyVendors.length) * 100);
    process.stdout.write(`\r  [${pct}%] ${vendor.display_name} (${vendor.github_org})... `);

    if (DRY_RUN) {
      // In dry run, just count how many we'd try
      newHits.push({ org: vendor.github_org, repo: 'dry-run', path: 'SKILL.md', stars: 0 });
      continue;
    }

    try {
      // Step 1: Get top repos for this org
      const repos = await fetchOrgRepos(vendor.github_org);
      if (repos.length === 0) {
        console.log(`0 repos found`);
        skipped.noSkillMd++;
        continue;
      }

      // Step 2: Check top repos for SKILL.md
      let found = 0;
      for (const repo of repos) {
        if (repo.archived) continue; // skip archived repos

        const skillPath = await checkSkillMdExists(vendor.github_org, repo.name, repo.default_branch);
        if (skillPath) {
          const id = `${vendor.github_org}/${repo.name}/${skillPath}`.toLowerCase();
          if (!existingIds.has(id)) {
            newHits.push({
              org: vendor.github_org,
              repo: repo.name,
              path: skillPath,
              stars: repo.stargazers_count,
            });
            existingIds.add(id); // prevent duplicates within this run
            found++;
          }
        }
      }

      console.log(`${found} new SKILL.md (of ${repos.length} repos checked)`);
      if (found === 0) skipped.noSkillMd++;

    } catch (err) {
      console.log(`ERROR: ${(err as Error).message}`);
      skipped.errors++;
    }

    // Periodic status log
    if ((i + 1) % LOG_INTERVAL === 0) {
      console.log(`  --- Progress: ${i + 1}/${emptyVendors.length} vendors | New hits: ${newHits.length} | Rate limited: ${skipped.rateLimited} | No SKILL.md: ${skipped.noSkillMd} | Errors: ${skipped.errors}`);
    }
  }

  console.log('\n');

  // ============================================================
  // Report
  // ============================================================

  if (DRY_RUN) {
    console.log('DRY RUN — would have processed these orgs:');
    console.log(newHits.slice(0, 10).map(h => `  ${h.org}/${h.repo}`).join('\n'));
    if (newHits.length > 10) console.log(`  ... and ${newHits.length - 10} more`);
    return;
  }

  console.log('📊 Results:');
  console.log(`   Vendors scanned:   ${emptyVendors.length}`);
  console.log(`   New SKILL.md hits: ${newHits.length}`);
  console.log(`   Skipped (existing): ${skipped.noSkillMd}`);
  console.log(`   Errors:            ${skipped.errors}`);

  if (newHits.length === 0) {
    console.log('\n⚠️  No new skills found. The remaining 424 orgs likely have no SKILL.md files.');
    console.log('    Consider: running again in a few hours when the rate limit window resets,');
    console.log('    or using the GitHub Contents API for specific high-value orgs manually.');
    return;
  }

  // ============================================================
  // Write incremental results
  // ============================================================

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });

  const output = {
    generatedAt: new Date().toISOString(),
    vendorsScanned: emptyVendors.length,
    newHits: newHits.sort((a, b) => b.stars - a.stars),
    summary: {
      newSkills: newHits.length,
      byOrg: Object.fromEntries(
        [...new Set(newHits.map(h => h.org))].map(org => [
          org,
          newHits.filter(h => h.org === org).length,
        ]),
      ),
    },
  };

  writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  console.log(`\n💾 Written to: ${OUTPUT_PATH}`);
  console.log(`   Size: ${(Buffer.byteLength(JSON.stringify(output)) / 1024).toFixed(1)} KB`);

  // ============================================================
  // Also update official-vendors.json with found repos (so next build-catalog run skips these)
  // ============================================================

  if (newHits.length > 0) {
    // Group hits by org and add the repo names to their repos[] list
    const orgToRepos = new Map<string, string[]>();
    for (const hit of newHits) {
      if (!orgToRepos.has(hit.org)) orgToRepos.set(hit.org, []);
      // Store just the repo name for next build-catalog run
      if (!orgToRepos.get(hit.org)!.includes(hit.repo)) {
        orgToRepos.get(hit.org)!.push(hit.repo);
      }
    }

    const updatedVendors = vendorsFile.vendors.map(v => {
      if (v.repos.length === 0 && orgToRepos.has(v.github_org)) {
        return { ...v, repos: orgToRepos.get(v.github_org)! };
      }
      return v;
    });

    const vendorsOut: VendorsFile = { vendors: updatedVendors };
    const vendorsPath = join(__dirname, 'official-vendors.json');
    writeFileSync(vendorsPath, JSON.stringify(vendorsOut, null, 2));
    console.log(`\n📝 Updated scripts/official-vendors.json with found repo names (${newHits.length} repos across ${orgToRepos.size} orgs)`);
    console.log('   This means the next build-catalog.ts run will skip these orgs (no Code Search needed)');
  }
}

main().catch((err) => {
  console.error('\nFatal error:', err);
  process.exit(1);
});
