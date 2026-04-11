/**
 * scanTree.ts — Post-install security scan of all installed skills
 *
 * Walks the user's installed skills directory and runs the existing
 * scanSkill() function against each skill found. Returns an aggregated
 * report showing pass/warn/fail counts and per-skill details.
 *
 * This is an ad-hoc audit tool — not part of the install pipeline.
 * Users invoke it via the VS Code command palette or CLI to verify
 * their installed skill tree hasn't been tampered with.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryPaths } from './config.js';
import type { MarketplacesConfigFile, ScanReport } from './types.js';
import { scanSkill } from './scan.js';

// ============================================================
// Types
// ============================================================

export interface TreeScanSkillResult {
  name: string;
  installPath: string;
  report: ScanReport;
}

export interface TreeScanReport {
  totalSkills: number;
  passed: number;
  warned: number;
  failed: number;
  errored: number;
  skills: TreeScanSkillResult[];
}

// ============================================================
// Implementation
// ============================================================

/**
 * Walk the installed skills directory and scan each skill.
 *
 * The skills directory is structured as:
 *   skills/<category>/<skill-name>/skill.md
 *   skills/<category>/<skill-name>/<subcategory>/skill.md
 *
 * We look for any directory containing a skill.md or SKILL.md file.
 */
export async function scanInstalledTree(
  paths: LibraryPaths,
  config: MarketplacesConfigFile,
): Promise<TreeScanReport> {
  const skillsDir = paths.skillsDir;
  if (!existsSync(skillsDir)) {
    return { totalSkills: 0, passed: 0, warned: 0, failed: 0, errored: 0, skills: [] };
  }

  const skillDirs = findSkillDirs(skillsDir);
  const results: TreeScanSkillResult[] = [];

  for (const dir of skillDirs) {
    const relativePath = dir.substring(paths.root.length + 1).replace(/\\/g, '/');
    const name = relativePath.split('/').filter(Boolean).pop() ?? relativePath;

    try {
      const report = await scanSkill(paths, dir, config);
      results.push({ name, installPath: relativePath, report });
    } catch (err) {
      results.push({
        name,
        installPath: relativePath,
        report: {
          result: 'FAIL',
          frontmatterOk: false,
          frontmatterErrors: [`Scan error: ${(err as Error).message}`],
          findings: [],
          scriptCount: 0,
          scriptFiles: [],
        },
      });
    }
  }

  let passed = 0;
  let warned = 0;
  let failed = 0;
  let errored = 0;

  for (const r of results) {
    switch (r.report.result) {
      case 'PASS': passed++; break;
      case 'WARN': warned++; break;
      case 'FAIL':
        if (r.report.frontmatterErrors.some(e => e.startsWith('Scan error:'))) {
          errored++;
        } else {
          failed++;
        }
        break;
    }
  }

  return {
    totalSkills: results.length,
    passed,
    warned,
    failed,
    errored,
    skills: results,
  };
}

/**
 * Recursively find directories containing skill.md or SKILL.md.
 */
function findSkillDirs(dir: string): string[] {
  const found: string[] = [];

  try {
    const entries = readdirSync(dir);

    // Check if this directory itself contains a skill file
    if (
      entries.some(e => e === 'skill.md' || e === 'SKILL.md')
    ) {
      found.push(dir);
      // Don't recurse into subdirs of a skill directory
      return found;
    }

    // Recurse into subdirectories
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      try {
        if (statSync(fullPath).isDirectory()) {
          found.push(...findSkillDirs(fullPath));
        }
      } catch {
        // Skip inaccessible entries
      }
    }
  } catch {
    // Skip inaccessible directories
  }

  return found;
}
