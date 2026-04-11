#!/usr/bin/env npx tsx
/**
 * build-catalog.ts — Build-time crawler for the pre-bundled skills catalog
 *
 * Crawls GitHub for SKILL.md files from official vendor orgs, parses frontmatter,
 * enriches with repo metadata, computes filter dimensions, and writes catalog.json.
 *
 * Usage:
 *   GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts
 *   GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts --include-community
 *   GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts --output path/to/catalog.json
 *
 * Rate limits:
 *   - GitHub Code Search: 30 req/min (authenticated)
 *   - GitHub Repo API: 5000 req/hr (authenticated)
 *   - raw.githubusercontent.com: no rate limit
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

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

interface FilterDimensionsFile {
  min_score: number;
  tools: Record<string, DimRule>;
  roles: Record<string, DimRule>;
  functionality: Record<string, DimRule>;
  methodology: Record<string, DimRule>;
  topics: Record<string, DimRule>;
}

interface DimRule {
  tags?: string[];
  name?: string[];
  desc?: string[];
  content?: string[];
}

interface GitHubCodeSearchItem {
  name: string;
  path: string;
  repository: {
    full_name: string;
    default_branch?: string;
    description?: string;
  };
  html_url: string;
}

interface GitHubCodeSearchResponse {
  total_count: number;
  items: GitHubCodeSearchItem[];
}

interface GitHubRepoMeta {
  full_name: string;
  default_branch: string;
  description: string | null;
  stargazers_count: number;
  topics: string[];
  license: { spdx_id?: string } | null;
  pushed_at: string;
  archived: boolean;
  owner: { login: string };
}

interface CatalogEntry {
  id: string;
  name: string;
  displayName: string;
  description: string;
  repo: string;
  path: string;
  ref: string;
  stars: number;
  owner: string;
  topics: string[];
  license: string | null;
  lastPush: string;
  tags: string[];
  category: string;
  version: string;
  providers: string[];
  author: string;
  tools: string[];
  roles: string[];
  functionality: string[];
  methodology: string[];
  interests: string[];
  isVendorOfficial: boolean;
  vendorName: string | null;
  trustTier: string;
  trustScore: number;
  badges: QualityBadge[];
  indexedAt: string;
}

interface QualityBadge {
  type: string;
  label: string;
  sentiment: 'positive' | 'neutral' | 'caution';
}

// ============================================================
// Configuration
// ============================================================

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
if (!GITHUB_TOKEN) {
  console.error('Error: GITHUB_TOKEN environment variable is required.');
  console.error('Usage: GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts');
  process.exit(1);
}

const ARGS = process.argv.slice(2);
const INCLUDE_COMMUNITY = ARGS.includes('--include-community');
const OUTPUT_INDEX = ARGS.indexOf('--output');
const OUTPUT_PATH = OUTPUT_INDEX >= 0 && ARGS[OUTPUT_INDEX + 1]
  ? resolve(ARGS[OUTPUT_INDEX + 1])
  : resolve(__dirname, '..', 'extension', 'data', 'catalog.json');

const SCRIPT_DIR = resolve(__dirname);
const VENDORS: VendorsFile = JSON.parse(readFileSync(join(SCRIPT_DIR, 'official-vendors.json'), 'utf8'));
const FILTER_DIMS: FilterDimensionsFile = JSON.parse(readFileSync(join(SCRIPT_DIR, 'filter-dimensions.json'), 'utf8'));

const HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  'User-Agent': 'agent-skills-catalog-builder/0.1.0',
  'X-GitHub-Api-Version': '2022-11-28',
};

// ============================================================
// Rate-limited fetch helpers
// ============================================================

let codeSearchCount = 0;
let codeSearchWindowStart = Date.now();

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function rateLimitedCodeSearch(url: string): Promise<Response> {
  const now = Date.now();
  if (now - codeSearchWindowStart > 60_000) {
    codeSearchCount = 0;
    codeSearchWindowStart = now;
  }
  if (codeSearchCount >= 28) {
    const waitMs = 60_000 - (now - codeSearchWindowStart) + 2000;
    console.log(`  ⏳ Rate limit cooldown (${Math.ceil(waitMs / 1000)}s)...`);
    await sleep(waitMs);
    codeSearchCount = 0;
    codeSearchWindowStart = Date.now();
  }
  codeSearchCount++;
  return fetch(url, { headers: HEADERS });
}

const repoMetaCache = new Map<string, GitHubRepoMeta | null>();

async function fetchRepoMeta(fullName: string): Promise<GitHubRepoMeta | null> {
  if (repoMetaCache.has(fullName)) return repoMetaCache.get(fullName)!;

  try {
    const res = await fetch(`https://api.github.com/repos/${fullName}`, { headers: HEADERS });
    if (res.status !== 200) {
      repoMetaCache.set(fullName, null);
      return null;
    }
    const meta = (await res.json()) as GitHubRepoMeta;
    repoMetaCache.set(fullName, meta);
    return meta;
  } catch {
    repoMetaCache.set(fullName, null);
    return null;
  }
}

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

// ============================================================
// SKILL.md frontmatter parser
// ============================================================

interface ParsedFrontmatter {
  name?: string;
  display_name?: string;
  description?: string;
  category?: string;
  version?: string;
  tags?: string[];
  providers?: string[];
  author?: string;
  compatibility?: string;
  metadata?: Record<string, unknown>;
}

function parseFrontmatter(content: string): { frontmatter: ParsedFrontmatter; body: string } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: content };

  try {
    const fm = yamlLoad(match[1]) as ParsedFrontmatter;
    return { frontmatter: fm ?? {}, body: match[2] ?? '' };
  } catch {
    return { frontmatter: {}, body: content };
  }
}

function kebabToTitle(s: string): string {
  return s.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

// ============================================================
// Filter dimension scorer
// ============================================================

function scoreDimension(
  rules: Record<string, DimRule>,
  tags: string[],
  name: string,
  desc: string,
  body: string,
): string[] {
  const matched: string[] = [];
  const nameLower = name.toLowerCase();
  const descLower = desc.toLowerCase();
  const bodyLower = body.slice(0, 4096).toLowerCase();
  const tagsLower = tags.map(t => t.toLowerCase());

  for (const [dim, rule] of Object.entries(rules)) {
    let score = 0;

    for (const kw of rule.tags ?? []) {
      if (tagsLower.some(t => t.includes(kw.toLowerCase()))) score += 5;
    }
    for (const kw of rule.name ?? []) {
      if (nameLower.includes(kw.toLowerCase())) score += 3;
    }
    for (const kw of rule.desc ?? []) {
      if (descLower.includes(kw.toLowerCase())) score += 2;
    }
    for (const kw of rule.content ?? []) {
      if (bodyLower.includes(kw.toLowerCase())) score += 1;
    }

    if (score >= FILTER_DIMS.min_score) {
      matched.push(dim);
    }
  }

  return matched;
}

// ============================================================
// Vendor lookup
// ============================================================

const vendorByOrg = new Map<string, VendorEntry>();
for (const v of VENDORS.vendors) {
  vendorByOrg.set(v.github_org.toLowerCase(), v);
}

function lookupVendor(owner: string): VendorEntry | undefined {
  return vendorByOrg.get(owner.toLowerCase());
}

// ============================================================
// GitHub Code Search: find all SKILL.md files for an org
// ============================================================

async function searchSkillMdForOrg(org: string): Promise<GitHubCodeSearchItem[]> {
  const all: GitHubCodeSearchItem[] = [];
  let page = 1;
  const perPage = 100;

  while (true) {
    const q = encodeURIComponent(`filename:SKILL.md org:${org}`);
    const url = `https://api.github.com/search/code?q=${q}&per_page=${perPage}&page=${page}`;
    const res = await rateLimitedCodeSearch(url);

    if (res.status === 403 || res.status === 422) {
      console.warn(`  ⚠ Code search for org:${org} returned ${res.status}, skipping`);
      break;
    }
    if (res.status !== 200) {
      console.warn(`  ⚠ Code search for org:${org} returned ${res.status}`);
      break;
    }

    const data = (await res.json()) as GitHubCodeSearchResponse;
    all.push(...data.items);

    if (all.length >= data.total_count || data.items.length < perPage) break;
    page++;
  }

  return all;
}

async function searchSkillMdCommunity(limit: number): Promise<GitHubCodeSearchItem[]> {
  const all: GitHubCodeSearchItem[] = [];
  let page = 1;
  const perPage = 100;

  while (all.length < limit) {
    const q = encodeURIComponent('filename:SKILL.md');
    const url = `https://api.github.com/search/code?q=${q}&per_page=${perPage}&page=${page}&sort=indexed&order=desc`;
    const res = await rateLimitedCodeSearch(url);

    if (res.status !== 200) break;
    const data = (await res.json()) as GitHubCodeSearchResponse;
    all.push(...data.items);

    if (data.items.length < perPage) break;
    page++;
    // GitHub caps at 1000 results for code search
    if (page > 10) break;
  }

  return all.slice(0, limit);
}

// ============================================================
// Process a single SKILL.md hit into a CatalogEntry
// ============================================================

// ============================================================
// Quality badge computation
// ============================================================

const PERMISSIVE_LICENSES = new Set([
  'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC',
  'Unlicense', '0BSD', 'CC0-1.0', 'WTFPL',
]);

function computeBadges(
  repoMeta: GitHubRepoMeta,
  isVendorOfficial: boolean,
): QualityBadge[] {
  const badges: QualityBadge[] = [];
  const now = Date.now();
  const pushedAt = new Date(repoMeta.pushed_at).getTime();
  const daysSincePush = (now - pushedAt) / (1000 * 60 * 60 * 24);

  // Positive badges
  if (isVendorOfficial) {
    badges.push({ type: 'official-company', label: 'Official Company', sentiment: 'positive' });
  }

  if (repoMeta.license && PERMISSIVE_LICENSES.has(repoMeta.license.spdx_id ?? '')) {
    badges.push({ type: 'verified-opensource', label: 'Open Source', sentiment: 'positive' });
  }

  if (repoMeta.stargazers_count >= 1000) {
    badges.push({ type: 'popular', label: `Popular (${(repoMeta.stargazers_count / 1000).toFixed(1)}k ★)`, sentiment: 'positive' });
  } else if (repoMeta.stargazers_count >= 100) {
    badges.push({ type: 'high-stars', label: `${repoMeta.stargazers_count} ★`, sentiment: 'positive' });
  }

  if (daysSincePush <= 7 && repoMeta.stargazers_count >= 10) {
    badges.push({ type: 'trending', label: 'Recently Updated', sentiment: 'positive' });
  }

  // Caution badges
  if (repoMeta.stargazers_count < 5 && !isVendorOfficial) {
    badges.push({ type: 'low-stars', label: 'Low Stars', sentiment: 'caution' });
  }

  if (daysSincePush > 180 && !isVendorOfficial) {
    badges.push({ type: 'stale', label: 'Stale (6+ months)', sentiment: 'caution' });
  }

  if (!repoMeta.license) {
    badges.push({ type: 'no-license', label: 'No License', sentiment: 'caution' });
  }

  if (repoMeta.archived) {
    badges.push({ type: 'archived', label: 'Archived', sentiment: 'caution' });
  }

  return badges;
}

async function processHit(
  item: GitHubCodeSearchItem,
  repoMeta: GitHubRepoMeta,
): Promise<CatalogEntry | null> {
  const [owner, repo] = repoMeta.full_name.split('/');
  const ref = repoMeta.default_branch;
  const skillPath = item.path;
  const skillDir = skillPath.replace(/\/SKILL\.md$/i, '').replace(/^SKILL\.md$/i, '.');

  // Fetch raw SKILL.md content
  const content = await fetchRawContent(owner, repo, ref, skillPath);
  if (!content) return null;

  const { frontmatter: fm, body } = parseFrontmatter(content);

  // Extract name: prefer frontmatter, fall back to directory name
  const rawName = fm.name
    ?? skillDir.split('/').pop()
    ?? repo;
  const name = rawName.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!name) return null;

  const displayName = fm.display_name ?? kebabToTitle(name);
  const description = (typeof fm.description === 'string' ? fm.description : repoMeta.description ?? '').replace(/\s+/g, ' ').trim();

  // Tags
  const fmTags: string[] = Array.isArray(fm.tags) ? fm.tags.map(String) : [];
  const tags = [...new Set([...fmTags, ...repoMeta.topics])];

  // Providers
  let providers: string[] = [];
  if (Array.isArray(fm.providers)) {
    providers = fm.providers.map(String);
  } else if (typeof fm.compatibility === 'string') {
    if (/claude/i.test(fm.compatibility)) providers.push('claude-code');
    if (/copilot/i.test(fm.compatibility)) providers.push('copilot');
    if (/codex/i.test(fm.compatibility)) providers.push('codex');
  }
  if (providers.length === 0) {
    providers = ['claude-code', 'codex', 'copilot', 'openclaw', 'hermes-agent'];
  }

  // Category
  const category = typeof fm.category === 'string' ? fm.category : 'uncategorized';

  // Version & author
  const version = (fm.version ?? (fm.metadata?.version as string) ?? '1.0.0').toString();
  const author = (fm.author ?? (fm.metadata?.author as string) ?? repoMeta.owner.login).toString();

  // Compute filter dimensions
  const tools = scoreDimension(FILTER_DIMS.tools, tags, name, description, body);
  const roles = scoreDimension(FILTER_DIMS.roles, tags, name, description, body);
  const functionality = scoreDimension(FILTER_DIMS.functionality, tags, name, description, body);
  const methodology = scoreDimension(FILTER_DIMS.methodology, tags, name, description, body);
  const interests = scoreDimension(FILTER_DIMS.topics ?? {}, tags, name, description, body);

  // Vendor detection
  const vendor = lookupVendor(repoMeta.owner.login);
  const isVendorOfficial = !!vendor;
  const badges = computeBadges(repoMeta, isVendorOfficial);

  const id = skillDir === '.' ? repoMeta.full_name : `${repoMeta.full_name}/${skillDir}`;

  return {
    id,
    name,
    displayName,
    description: description.slice(0, 500),
    repo: `https://github.com/${repoMeta.full_name}.git`,
    path: skillDir,
    ref,
    stars: repoMeta.stargazers_count,
    owner: repoMeta.owner.login,
    topics: repoMeta.topics,
    license: repoMeta.license?.spdx_id ?? null,
    lastPush: repoMeta.pushed_at,
    tags,
    category,
    version,
    providers,
    author,
    tools,
    roles,
    functionality,
    methodology,
    interests,
    isVendorOfficial,
    vendorName: vendor?.display_name ?? null,
    trustTier: isVendorOfficial ? 'vendor-official' : 'community',
    trustScore: isVendorOfficial ? 100 : 25,
    badges,
    indexedAt: new Date().toISOString(),
  };
}

// ============================================================
// Main
// ============================================================

async function main(): Promise<void> {
  console.log('🔍 Building skills catalog...\n');

  const allHits: GitHubCodeSearchItem[] = [];
  const seenKeys = new Set<string>();

  // Phase 1: Official vendor orgs
  console.log(`📦 Crawling ${VENDORS.vendors.length} official vendor org(s)...\n`);

  for (const vendor of VENDORS.vendors) {
    process.stdout.write(`  ${vendor.display_name} (${vendor.github_org})... `);
    const hits = await searchSkillMdForOrg(vendor.github_org);
    let added = 0;
    for (const hit of hits) {
      const key = `${hit.repository.full_name}/${hit.path}`.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        allHits.push(hit);
        added++;
      }
    }
    console.log(`${added} SKILL.md file(s)`);
  }

  // Phase 2: Community (optional)
  if (INCLUDE_COMMUNITY) {
    console.log('\n🌐 Crawling community SKILL.md files (up to 500)...');
    const communityHits = await searchSkillMdCommunity(500);
    let added = 0;
    for (const hit of communityHits) {
      const key = `${hit.repository.full_name}/${hit.path}`.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        allHits.push(hit);
        added++;
      }
    }
    console.log(`  ${added} new community SKILL.md file(s)`);
  }

  console.log(`\n📄 Total unique SKILL.md files found: ${allHits.length}`);
  console.log('📥 Fetching content and metadata...\n');

  // Phase 3: Process each hit
  const entries: CatalogEntry[] = [];
  let processed = 0;
  let failed = 0;

  for (const hit of allHits) {
    const repoMeta = await fetchRepoMeta(hit.repository.full_name);
    if (!repoMeta || repoMeta.archived) {
      failed++;
      continue;
    }

    const entry = await processHit(hit, repoMeta);
    if (entry) {
      entries.push(entry);
    } else {
      failed++;
    }

    processed++;
    if (processed % 50 === 0) {
      console.log(`  Processed ${processed}/${allHits.length} (${entries.length} valid, ${failed} skipped)`);
    }
  }

  console.log(`\n✅ Catalog built: ${entries.length} entries (${failed} skipped)\n`);

  // Sort: vendor-official first, then by stars desc
  entries.sort((a, b) => {
    if (a.isVendorOfficial !== b.isVendorOfficial) return a.isVendorOfficial ? -1 : 1;
    return b.stars - a.stars;
  });

  // Write catalog
  const catalog = {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    entryCount: entries.length,
    entries,
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, JSON.stringify(catalog, null, 2));
  console.log(`📁 Written to: ${OUTPUT_PATH}`);
  console.log(`   Size: ${(Buffer.byteLength(JSON.stringify(catalog)) / 1024).toFixed(0)} KB`);

  // Stats
  const vendorCount = entries.filter(e => e.isVendorOfficial).length;
  const communityCount = entries.length - vendorCount;
  const uniqueVendors = new Set(entries.filter(e => e.vendorName).map(e => e.vendorName));
  const uniqueTools = new Set(entries.flatMap(e => e.tools));

  console.log(`\n📊 Stats:`);
  console.log(`   Vendor-official: ${vendorCount} (from ${uniqueVendors.size} vendor(s))`);
  console.log(`   Community: ${communityCount}`);
  console.log(`   Unique tools detected: ${uniqueTools.size} (${[...uniqueTools].slice(0, 10).join(', ')}${uniqueTools.size > 10 ? '...' : ''})`);
  console.log(`   Repos scanned: ${repoMetaCache.size}`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
