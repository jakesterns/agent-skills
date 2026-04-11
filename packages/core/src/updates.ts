/**
 * updates.ts — Check installed skills for available upstream updates
 *
 * Compares each installed marketplace skill against its source repo to
 * detect whether newer commits exist. Also detects local customizations
 * by comparing the current skill.md content hash against the hash stored
 * at install time.
 *
 * Update states:
 *   - up-to-date:    installed SHA matches upstream HEAD, no local edits
 *   - update-available: upstream has newer commits, no local edits → safe to update
 *   - locally-modified: user has edited the skill.md since install → skip or warn
 *   - conflict:       upstream has changes AND user has local edits → needs user decision
 *   - local-only:     skill was installed locally (no source repo) → skip
 *   - check-failed:   couldn't reach the repo (network error, rate limit) → skip
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryPaths } from './config.js';
import type { SkillEntry } from './types.js';
import { readManifest } from './manifest.js';

// ============================================================
// Types
// ============================================================

export type UpdateStatus =
  | 'up-to-date'
  | 'update-available'
  | 'locally-modified'
  | 'conflict'
  | 'local-only'
  | 'check-failed';

export interface SkillUpdateInfo {
  name: string;
  status: UpdateStatus;
  installedVersion: string;
  installedSha: string | null;
  upstreamSha: string | null;
  isLocallyModified: boolean;
  installPath: string;
  repo: string | null;
  /** Human-readable explanation */
  message: string;
}

export interface UpdateCheckReport {
  checkedAt: string;
  totalInstalled: number;
  updatesAvailable: number;
  locallyModified: number;
  conflicts: number;
  upToDate: number;
  localOnly: number;
  checkFailed: number;
  skills: SkillUpdateInfo[];
}

// ============================================================
// Content hashing
// ============================================================

/**
 * Compute a SHA-256 hash of a file's content. Used to detect local edits.
 */
export function hashFileContent(filePath: string): string | null {
  try {
    const content = readFileSync(filePath, 'utf8');
    return createHash('sha256').update(content).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Find the skill.md or SKILL.md file inside an installed skill directory.
 */
function findSkillFile(installDir: string): string | null {
  const candidates = [
    join(installDir, 'skill.md'),
    join(installDir, 'SKILL.md'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

// ============================================================
// Upstream SHA check (via GitHub API)
// ============================================================

interface GitHubCommitRef {
  sha: string;
}

/**
 * Get the latest commit SHA for a repo + path from the GitHub API.
 * Returns null on any failure (network, rate limit, 404, etc.).
 */
async function getUpstreamSha(
  repoUrl: string,
  path: string,
  ref: string,
  githubToken?: string,
): Promise<string | null> {
  // Extract owner/repo from URL
  const match = repoUrl.match(/github\.com\/([^/]+)\/([^/.]+)/);
  if (!match) return null;

  const [, owner, repo] = match;
  const apiPath = path === '.' ? '' : `/${path}`;

  // Use the commits API to get the latest SHA for the path
  const url = `https://api.github.com/repos/${owner}/${repo}/commits?sha=${ref}&path=${apiPath}&per_page=1`;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agent-skills/0.1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

  try {
    const res = await fetch(url, { headers });
    if (res.status !== 200) return null;
    const data = (await res.json()) as GitHubCommitRef[];
    return data[0]?.sha ?? null;
  } catch {
    return null;
  }
}

// ============================================================
// Update checker
// ============================================================

export interface UpdateCheckOptions {
  /** GitHub PAT for higher rate limits */
  githubToken?: string;
  /** Only check these skill names (default: all marketplace skills) */
  skillNames?: string[];
}

/**
 * Check all installed marketplace skills for available updates.
 *
 * For each skill with a `source` entry:
 * 1. Check if the local skill.md has been modified (content hash comparison)
 * 2. Check if the upstream repo has newer commits (SHA comparison)
 * 3. Classify the result into one of the UpdateStatus states
 */
export async function checkForUpdates(
  paths: LibraryPaths,
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckReport> {
  const manifest = readManifest(paths.manifest);
  const skills = manifest.skills.filter((s) => {
    if (options.skillNames && options.skillNames.length > 0) {
      return options.skillNames.includes(s.name);
    }
    return true;
  });

  const results: SkillUpdateInfo[] = [];

  for (const skill of skills) {
    const info = await checkSingleSkill(paths, skill, options.githubToken);
    results.push(info);
  }

  let updatesAvailable = 0;
  let locallyModified = 0;
  let conflicts = 0;
  let upToDate = 0;
  let localOnly = 0;
  let checkFailed = 0;

  for (const r of results) {
    switch (r.status) {
      case 'update-available': updatesAvailable++; break;
      case 'locally-modified': locallyModified++; break;
      case 'conflict': conflicts++; break;
      case 'up-to-date': upToDate++; break;
      case 'local-only': localOnly++; break;
      case 'check-failed': checkFailed++; break;
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    totalInstalled: skills.length,
    updatesAvailable,
    locallyModified,
    conflicts,
    upToDate,
    localOnly,
    checkFailed,
    skills: results,
  };
}

async function checkSingleSkill(
  paths: LibraryPaths,
  skill: SkillEntry,
  githubToken?: string,
): Promise<SkillUpdateInfo> {
  const base: Omit<SkillUpdateInfo, 'status' | 'message'> = {
    name: skill.name,
    installedVersion: skill.version,
    installedSha: skill.source?.installed_sha ?? null,
    upstreamSha: null,
    isLocallyModified: false,
    installPath: skill.install_path,
    repo: skill.source?.repo ?? null,
  };

  // Local-only skills (no marketplace source)
  if (!skill.source || !skill.source.repo) {
    return {
      ...base,
      status: 'local-only',
      message: 'Local skill — not from a marketplace',
    };
  }

  // Check for local modifications
  const installDir = join(paths.root, skill.install_path);
  const skillFile = findSkillFile(installDir);
  let isLocallyModified = false;

  if (skillFile && skill.source.content_hash) {
    const currentHash = hashFileContent(skillFile);
    isLocallyModified = currentHash !== null && currentHash !== skill.source.content_hash;
  }

  // Check upstream for newer commits
  const upstreamSha = await getUpstreamSha(
    skill.source.repo,
    skill.source.original_path,
    skill.source.ref || 'main',
    githubToken,
  );

  if (upstreamSha === null) {
    return {
      ...base,
      isLocallyModified,
      status: 'check-failed',
      message: 'Could not reach upstream repo (network error or rate limit)',
    };
  }

  const installedSha = skill.source.installed_sha;
  const hasUpstreamChanges = installedSha ? upstreamSha !== installedSha : false;

  // Classify
  if (isLocallyModified && hasUpstreamChanges) {
    return {
      ...base,
      upstreamSha,
      isLocallyModified: true,
      status: 'conflict',
      message: 'Both upstream and local changes detected — manual review needed',
    };
  }

  if (isLocallyModified) {
    return {
      ...base,
      upstreamSha,
      isLocallyModified: true,
      status: 'locally-modified',
      message: 'Skill has been customized locally — update skipped to preserve your changes',
    };
  }

  if (hasUpstreamChanges) {
    return {
      ...base,
      upstreamSha,
      isLocallyModified: false,
      status: 'update-available',
      message: 'Newer version available upstream',
    };
  }

  return {
    ...base,
    upstreamSha,
    isLocallyModified: false,
    status: 'up-to-date',
    message: 'Installed version matches upstream',
  };
}
