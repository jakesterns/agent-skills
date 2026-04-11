/**
 * scan.ts — Security scanning gate
 *
 * Ports scripts/lib/scan.sh. Runs in three phases:
 *
 *   1. Frontmatter validation — YAML must parse, name + description present
 *      and within length limits, no embedded HTML/XML, only allowed top-level
 *      keys per the Agent Skills spec.
 *
 *   2. Content pattern scanning — load patterns from scripts/scan-rules/patterns.txt
 *      (FAIL/WARN regex rules grouped by category) and grep every markdown,
 *      shell, python, javascript, and typescript file in the staged directory.
 *
 *   3. Scripts directory inspection — if a scripts/ subdirectory exists,
 *      flag for mandatory manual review when scan.require_review_for_scripts
 *      is true (the default).
 *
 * Provenance checking (GitHub stars, last push date, license) is a separate
 * function called by the install pipeline AFTER fetch but BEFORE the rest of
 * the pipeline runs.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import { request } from 'undici';
import type { LibraryPaths } from './config.js';
import { isValidKebab } from './config.js';
import type {
  MarketplacesConfigFile,
  ProvenanceReport,
  ScanFinding,
  ScanReport,
} from './types.js';

// ============================================================
// Pattern rules
// ============================================================

interface ScanRule {
  severity: 'FAIL' | 'WARN';
  category: string;
  pattern: RegExp;
  description: string;
}

/**
 * Parse the patterns.txt file. Format:
 *   SEVERITY|CATEGORY|REGEX|DESCRIPTION
 *
 * Lines starting with # are comments. Empty lines are ignored.
 * Patterns are interpreted as JavaScript regex (PCRE in the bash version,
 * but the bash patterns are simple enough to translate cleanly).
 */
export function loadScanRules(scanRulesDir: string): ScanRule[] {
  const patternsFile = join(scanRulesDir, 'patterns.txt');
  if (!existsSync(patternsFile)) {
    return [];
  }

  const rules: ScanRule[] = [];
  const content = readFileSync(patternsFile, 'utf8');
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    const parts = line.split('|');
    if (parts.length < 4) continue;

    const [severityRaw, category, patternStr, ...descParts] = parts;
    const severity = (severityRaw ?? '').trim().toUpperCase();
    if (severity !== 'FAIL' && severity !== 'WARN') continue;

    try {
      rules.push({
        severity: severity as 'FAIL' | 'WARN',
        category: (category ?? '').trim(),
        pattern: new RegExp(patternStr ?? '', ''),
        description: descParts.join('|').trim(),
      });
    } catch (err) {
      // Warn so operators know a pattern is silently skipped — a broken rule is a security gap
      console.warn(`[agent-skills] Skipping invalid scan pattern at line ${i + 1}: ${(err as Error).message}`);
    }
  }

  return rules;
}

// ============================================================
// Frontmatter validation
// ============================================================

const ALLOWED_FRONTMATTER_KEYS = new Set([
  // Agent Skills spec
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
  // Repo-native extensions (not allowed by spec but used by our format)
  'display_name',
  'category',
  'subcategory',
  'version',
  'tags',
  'providers',
  'author',
  // Common upstream additions
  'risk',
  'source',
]);

interface FrontmatterValidation {
  ok: boolean;
  errors: string[];
}

export function validateFrontmatter(skillFilePath: string): FrontmatterValidation {
  if (!existsSync(skillFilePath)) {
    return { ok: false, errors: [`File not found: ${skillFilePath}`] };
  }

  const content = readFileSync(skillFilePath, 'utf8');
  const errors: string[] = [];

  if (!content.startsWith('---')) {
    return { ok: false, errors: ['Missing YAML frontmatter (file must start with ---)'] };
  }

  // Extract frontmatter block
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { ok: false, errors: ['Empty or malformed frontmatter (no closing ---)'] };
  }

  const frontmatterRaw = match[1] ?? '';
  let parsed: unknown;
  try {
    parsed = parseYaml(frontmatterRaw);
  } catch (err) {
    return { ok: false, errors: [`YAML parse error: ${(err as Error).message}`] };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, errors: ['Frontmatter is not a YAML mapping'] };
  }

  const fm = parsed as Record<string, unknown>;

  // Required: name
  if (!fm.name) {
    errors.push('Frontmatter missing required field: name');
  } else if (typeof fm.name !== 'string') {
    errors.push('Frontmatter name must be a string');
  } else if (!isValidKebab(fm.name)) {
    errors.push(
      `Frontmatter name is not valid kebab-case (1-64 chars, a-z0-9 and hyphens): ${fm.name}`,
    );
  }

  // Required: description
  if (!fm.description) {
    errors.push('Frontmatter missing required field: description');
  } else if (typeof fm.description !== 'string') {
    errors.push('Frontmatter description must be a string');
  } else if (fm.description.length > 1024) {
    errors.push('Frontmatter description exceeds 1024 characters');
  }

  // No HTML/XML tags in any string value (basic injection guard)
  for (const [key, value] of Object.entries(fm)) {
    if (typeof value === 'string' && /<[a-zA-Z][^>]*>/.test(value)) {
      errors.push(`Frontmatter field '${key}' contains HTML/XML tags — potential injection`);
    }
  }

  // Warn about unknown top-level keys (not a hard fail)
  for (const key of Object.keys(fm)) {
    if (!ALLOWED_FRONTMATTER_KEYS.has(key)) {
      errors.push(`Non-standard frontmatter key: ${key}`);
    }
  }

  return { ok: errors.length === 0 || errors.every((e) => e.startsWith('Non-standard')), errors };
}

// ============================================================
// Content pattern scanning
// ============================================================

const SCANNABLE_EXTENSIONS = new Set(['.md', '.sh', '.py', '.js', '.ts', '.tsx', '.jsx']);

async function listScannableFiles(skillDir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const ext = entry.name.substring(entry.name.lastIndexOf('.'));
        if (SCANNABLE_EXTENSIONS.has(ext)) {
          out.push(full);
        }
      }
    }
  }
  await walk(skillDir);
  return out;
}

// ============================================================
// Main scan entry point
// ============================================================

export async function scanSkill(
  paths: LibraryPaths,
  stagedDir: string,
  config: MarketplacesConfigFile,
): Promise<ScanReport> {
  // Locate the skill file
  let skillFile: string;
  if (existsSync(join(stagedDir, 'SKILL.md'))) {
    skillFile = join(stagedDir, 'SKILL.md');
  } else if (existsSync(join(stagedDir, 'skill.md'))) {
    skillFile = join(stagedDir, 'skill.md');
  } else {
    return {
      result: 'FAIL',
      frontmatterOk: false,
      frontmatterErrors: ['No SKILL.md or skill.md found'],
      findings: [],
      scriptCount: 0,
      scriptFiles: [],
    };
  }

  // Phase 1: Frontmatter
  const fmValidation = validateFrontmatter(skillFile);

  // Phase 2: Pattern scanning
  const rules = loadScanRules(paths.scanRulesDir);
  const filesToScan = await listScannableFiles(stagedDir);
  const findings: ScanFinding[] = [];

  // Reject files over 10 MB to prevent memory exhaustion during scanning
  const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

  for (const file of filesToScan) {
    const stat = statSync(file);
    if (stat.size > MAX_FILE_SIZE_BYTES) {
      findings.push({
        severity: 'WARN',
        category: 'destructive',
        description: `File exceeds ${MAX_FILE_SIZE_BYTES} bytes (${stat.size}) — skipped`,
        file: relative(stagedDir, file).replace(/\\/g, '/'),
        pattern: '',
      });
      continue;
    }
    const content = readFileSync(file, 'utf8');
    const relPath = relative(stagedDir, file).replace(/\\/g, '/');
    for (const rule of rules) {
      if (rule.pattern.test(content)) {
        findings.push({
          severity: rule.severity,
          category: rule.category,
          description: rule.description,
          file: relPath,
          pattern: rule.pattern.source,
        });
      }
    }
  }

  // Phase 3: Scripts directory inspection
  const scriptsDir = join(stagedDir, 'scripts');
  let scriptCount = 0;
  let scriptFiles: string[] = [];
  if (existsSync(scriptsDir)) {
    scriptFiles = (await listScannableFiles(scriptsDir)).map((f) =>
      relative(stagedDir, f).replace(/\\/g, '/'),
    );
    scriptCount = scriptFiles.length;
  }

  // Tally severity
  const hasFails = findings.some((f) => f.severity === 'FAIL') || !fmValidation.ok;
  const hasWarns =
    findings.some((f) => f.severity === 'WARN') ||
    (config.scan.require_review_for_scripts && scriptCount > 0);

  let result: ScanReport['result'];
  if (hasFails) {
    result = 'FAIL';
  } else if (hasWarns) {
    result = 'WARN';
  } else {
    result = 'PASS';
  }

  return {
    result,
    frontmatterOk: fmValidation.ok,
    frontmatterErrors: fmValidation.errors,
    findings,
    scriptCount,
    scriptFiles,
  };
}

// ============================================================
// GitHub provenance check
// ============================================================

interface GithubRepoMetadata {
  private: boolean;
  stargazers_count: number;
  pushed_at: string;
  license?: { spdx_id?: string } | null;
}

/**
 * Check GitHub repo provenance: existence, public/private, star count,
 * staleness (months since last push), and license.
 *
 * Optional `githubToken` raises the rate limit from 60 to 5000 req/hour.
 */
export async function scanProvenance(
  repoUrl: string,
  config: MarketplacesConfigFile,
  githubToken?: string,
): Promise<ProvenanceReport> {
  // Extract owner/repo from URL
  const match = repoUrl.match(/github\.com[/:]([^/]+\/[^/.\s]+?)(?:\.git)?(?:[/?#]|$)/);
  if (!match) {
    return {
      result: 'FAIL',
      warnings: [`Could not extract owner/repo from URL: ${repoUrl}`],
    };
  }
  const ownerRepo = match[1]!;

  // Fetch repo metadata
  const apiUrl = `https://api.github.com/repos/${ownerRepo}`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agent-skills',
  };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

  let metadata: GithubRepoMetadata;
  try {
    const response = await request(apiUrl, { headers });
    if (response.statusCode !== 200) {
      return {
        result: 'FAIL',
        ownerRepo,
        warnings: [`GitHub repo not accessible: ${ownerRepo} (HTTP ${response.statusCode})`],
      };
    }
    metadata = (await response.body.json()) as GithubRepoMetadata;
  } catch (err) {
    return {
      result: 'FAIL',
      ownerRepo,
      warnings: [`GitHub API request failed: ${(err as Error).message}`],
    };
  }

  if (metadata.private) {
    return {
      result: 'FAIL',
      ownerRepo,
      isPrivate: true,
      warnings: ['Repo is private — cannot verify provenance'],
    };
  }

  const warnings: string[] = [];

  if (metadata.stargazers_count < config.scan.min_github_stars) {
    warnings.push(
      `Repo has ${metadata.stargazers_count} stars (minimum: ${config.scan.min_github_stars})`,
    );
  }

  let monthsAgo: number | undefined;
  if (metadata.pushed_at) {
    const pushedEpoch = new Date(metadata.pushed_at).getTime();
    if (!Number.isNaN(pushedEpoch)) {
      const nowEpoch = Date.now();
      monthsAgo = Math.floor((nowEpoch - pushedEpoch) / (1000 * 60 * 60 * 24 * 30));
      if (monthsAgo > 6) {
        warnings.push(`Last push was ~${monthsAgo} months ago — repo may be unmaintained`);
      }
    }
  }

  const license = metadata.license?.spdx_id ?? undefined;
  if (!license || license === 'NOASSERTION') {
    warnings.push('No license detected on repository');
  }

  return {
    result: warnings.length > 0 ? 'WARN' : 'PASS',
    ownerRepo,
    isPrivate: false,
    stars: metadata.stargazers_count,
    pushedAt: metadata.pushed_at,
    monthsAgo,
    license: license ?? undefined,
    warnings,
  };
}

// ============================================================
// Standalone helpers
// ============================================================

/** Check if a path exists and is a directory */
export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Get the basename of a path (re-export for convenience) */
export const fileName = basename;
