/**
 * skillfile.ts — Declarative Skillfile + Skillfile.lock + state file
 *
 * Ports scripts/lib/skillfile.sh. The Skillfile is the human-edited declarative
 * manifest at the repo root that lists all external skills and references.
 * The Skillfile.lock is auto-generated and pins exact commit SHAs for
 * reproducibility. The .skillfile-state.json file (gitignored) tracks
 * per-machine failure state for the [FAIL] status marker.
 *
 * Format reference (Skillfile):
 *   # Comments
 *   skill@marketplace | --category=devops --ref=v1.0
 *   reference: https://... | --topic=security --subtopic=owasp
 *
 * Lock file v2:
 *   skill     | name | source_repo | ref | sha | scan | date | category | subcategory | install_path
 *   reference | name | source_url  | ref | sha | -    | date | topic    | subtopic    | install_path
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { LibraryPaths } from './config.js';
import type {
  EntryStatus,
  ReferenceEntry,
  SkillEntry,
  SkillfileEntry,
  SkillfileLockEntry,
  SkillfileState,
  SkillfileStateEntry,
  StatusReport,
  StatusRow,
} from './types.js';
import { readManifest } from './manifest.js';

// ============================================================
// Skillfile parsing
// ============================================================

export function parseSkillfile(skillfilePath: string): SkillfileEntry[] {
  if (!existsSync(skillfilePath)) {
    return [];
  }

  const content = readFileSync(skillfilePath, 'utf8');
  const entries: SkillfileEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    // Strip comments and whitespace
    const stripped = rawLine.replace(/#.*$/, '').trim();
    if (stripped.length === 0) continue;

    // Detect type prefix
    let type: SkillfileEntry['type'] = 'skill';
    let body = stripped;
    if (/^reference:/i.test(body)) {
      type = 'reference';
      body = body.replace(/^reference:\s*/i, '');
    } else if (/^skill:/i.test(body)) {
      type = 'skill';
      body = body.replace(/^skill:\s*/i, '');
    }

    // Split source | flags
    let source = '';
    let flags = '';
    if (body.includes('|')) {
      const idx = body.indexOf('|');
      source = body.substring(0, idx).trim();
      flags = body.substring(idx + 1).trim();
    } else {
      source = body.trim();
    }

    if (source.length === 0) continue;

    entries.push({
      type,
      source,
      flags,
      parsedFlags: parseFlags(flags),
    });
  }

  return entries;
}

/**
 * Parse a flag string like "--category=devops --ref=v1.0 --providers=claude-code,codex"
 * into a record. Boolean flags (no `=`) get the value "true".
 */
export function parseFlags(flags: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!flags) return result;

  // Match --key=value or --key
  const pattern = /--([a-z][a-z0-9-]*)(?:=(\S+))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(flags)) !== null) {
    const key = match[1]!;
    const value = match[2] ?? 'true';
    result[key] = value;
  }
  return result;
}

// ============================================================
// Source name extraction
// ============================================================

export function extractSkillNameFromSource(source: string): string {
  // Strip "claude plugin install " prefix
  let cleaned = source
    .replace(/^claude\s+plugin\s+install\s+/i, '')
    .replace(/\s*--scope\s+\S+/g, '')
    .trim();

  // name@marketplace
  const nameMatch = cleaned.match(/^([a-z0-9-]+)@/);
  if (nameMatch) {
    return nameMatch[1]!;
  }

  // GitHub URL: extract last path segment
  if (/github\.com/.test(cleaned)) {
    const treeMatch = cleaned.match(/\/tree\/[^/]+\/(.+?)\/?$/);
    if (treeMatch) {
      return basename(treeMatch[1]!);
    }
    const lastSeg = cleaned.replace(/\/$/, '').split('/').pop() ?? cleaned;
    return lastSeg.replace(/\.git$/, '');
  }

  return cleaned;
}

export function extractReferenceNameFromSource(source: string): string {
  if (/\.md$/i.test(source)) {
    try {
      return basename(new URL(source).pathname);
    } catch {
      return basename(source);
    }
  }
  return basename(source);
}

// ============================================================
// State file (.skillfile-state.json)
// ============================================================

const EMPTY_STATE: SkillfileState = { last_run: '', entries: {} };

export function readState(stateFilePath: string): SkillfileState {
  if (!existsSync(stateFilePath)) {
    return { ...EMPTY_STATE, entries: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(stateFilePath, 'utf8'));
    if (typeof raw !== 'object' || raw === null) {
      return { ...EMPTY_STATE, entries: {} };
    }
    return raw as SkillfileState;
  } catch {
    return { ...EMPTY_STATE, entries: {} };
  }
}

export function writeState(stateFilePath: string, state: SkillfileState): void {
  writeFileSync(stateFilePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

export function setState(
  stateFilePath: string,
  name: string,
  status: SkillfileStateEntry['status'],
  errorMessage?: string,
): void {
  const state = readState(stateFilePath);
  state.last_run = new Date().toISOString();
  state.entries[name] = {
    status,
    error: errorMessage,
    last_attempt: state.last_run,
  };
  writeState(stateFilePath, state);
}

export function clearState(stateFilePath: string, name: string): void {
  const state = readState(stateFilePath);
  delete state.entries[name];
  writeState(stateFilePath, state);
}

export function getState(stateFilePath: string, name: string): SkillfileStateEntry | undefined {
  const state = readState(stateFilePath);
  return state.entries[name];
}

// ============================================================
// Status renderer (replaces diff_skillfile)
// ============================================================

export function renderStatus(paths: LibraryPaths): StatusReport {
  const entries = parseSkillfile(paths.skillfile);
  const manifest = readManifest(paths.manifest);
  const state = readState(paths.stateFile);

  const rows: StatusRow[] = [];
  let ok = 0;
  let pending = 0;
  let failed = 0;
  let drift = 0;

  for (const entry of entries) {
    if (entry.type === 'reference') {
      const row = computeReferenceStatus(paths, entry, manifest.references, state);
      rows.push(row);
      switch (row.status) {
        case 'OK':
          ok++;
          break;
        case 'PEND':
          pending++;
          break;
        case 'FAIL':
          failed++;
          break;
        case 'DRIFT':
          drift++;
          break;
      }
    } else {
      const row = computeSkillStatus(paths, entry, manifest.skills, state);
      rows.push(row);
      switch (row.status) {
        case 'OK':
          ok++;
          break;
        case 'PEND':
          pending++;
          break;
        case 'FAIL':
          failed++;
          break;
        case 'DRIFT':
          drift++;
          break;
      }
    }
  }

  return {
    rows,
    totals: {
      total: entries.length,
      ok,
      pending,
      failed,
      drift,
    },
  };
}

function computeSkillStatus(
  paths: LibraryPaths,
  entry: SkillfileEntry,
  installedSkills: SkillEntry[],
  state: SkillfileState,
): StatusRow {
  const name = extractSkillNameFromSource(entry.source);
  const category = entry.parsedFlags.category ?? '?';
  let subcategory = entry.parsedFlags.subcategory ?? '';
  if (!subcategory) {
    if (entry.parsedFlags['no-auto-subcategory']) subcategory = '(flat)';
    else subcategory = '(auto)';
  }

  const installed = installedSkills.find((s) => s.name === name);
  const stateEntry = state.entries[name];

  let status: EntryStatus;
  let installPath = '(not installed)';
  let errorMessage: string | undefined;

  if (installed) {
    installPath = installed.install_path;
    const dirOnDisk = installed.install_path.replace(/\/$/, '');
    const exists = existsSync(`${paths.root}/${dirOnDisk}`);
    if (exists) {
      status = 'OK';
    } else {
      status = 'DRIFT';
      errorMessage = 'install_path missing on disk';
    }
  } else if (stateEntry?.status === 'failed') {
    status = 'FAIL';
    errorMessage = stateEntry.error ?? 'unknown error';
  } else {
    status = 'PEND';
  }

  return {
    type: 'skill',
    name,
    category,
    subcategory,
    installPath,
    status,
    errorMessage,
  };
}

function computeReferenceStatus(
  paths: LibraryPaths,
  entry: SkillfileEntry,
  installedRefs: ReferenceEntry[],
  state: SkillfileState,
): StatusRow {
  const name = entry.parsedFlags.name ?? extractReferenceNameFromSource(entry.source);
  const topic = entry.parsedFlags.topic ?? '?';
  const subtopic = entry.parsedFlags.subtopic ?? '(flat)';

  const installed = installedRefs.find((r) => r.name === name && r.topic === topic);
  const stateEntry = state.entries[name];

  let status: EntryStatus;
  let installPath = '(not installed)';
  let errorMessage: string | undefined;

  if (installed) {
    installPath = installed.install_path;
    const exists = existsSync(`${paths.root}/${installed.install_path}`);
    if (exists) {
      status = 'OK';
    } else {
      status = 'DRIFT';
      errorMessage = 'file missing on disk';
    }
  } else if (stateEntry?.status === 'failed') {
    status = 'FAIL';
    errorMessage = stateEntry.error ?? 'unknown error';
  } else {
    status = 'PEND';
  }

  return {
    type: 'reference',
    name,
    category: topic,
    subcategory: subtopic,
    installPath,
    status,
    errorMessage,
  };
}

// ============================================================
// Skillfile mutations (add / remove)
// ============================================================

const SECTION_HEADERS: Record<string, string> = {
  'code-quality': '# Code Quality',
  'git-workflow': '# Git Workflow',
  testing: '# Testing',
  documentation: '# Documentation',
  devops: '# DevOps',
};

export function addToSkillfile(
  skillfilePath: string,
  source: string,
  flags: string,
): boolean {
  if (!existsSync(skillfilePath)) {
    writeFileSync(skillfilePath, `# Skillfile\n\n${source} | ${flags}\n`, 'utf8');
    return true;
  }

  const content = readFileSync(skillfilePath, 'utf8');
  // Skip if entry already exists
  if (content.includes(source)) {
    return false;
  }

  const entry = `${source} | ${flags}`;

  // Try to insert under the matching category section
  const parsedFlags = parseFlags(flags);
  const category = parsedFlags.category ?? '';
  const sectionHeader = SECTION_HEADERS[category];

  if (sectionHeader && content.includes(sectionHeader)) {
    const lines = content.split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => l.includes(sectionHeader));
    if (headerIdx >= 0) {
      // Insert after the header section block (after the first blank line)
      let insertAt = headerIdx + 1;
      while (insertAt < lines.length && lines[insertAt]!.trim().length > 0) {
        insertAt++;
      }
      lines.splice(insertAt, 0, entry);
      writeFileSync(skillfilePath, lines.join('\n'), 'utf8');
      return true;
    }
  }

  // Fallback: append to end
  const newContent = content.replace(/\n*$/, '') + `\n\n${entry}\n`;
  writeFileSync(skillfilePath, newContent, 'utf8');
  return true;
}

export function removeFromSkillfile(skillfilePath: string, name: string): boolean {
  if (!existsSync(skillfilePath)) return false;

  const content = readFileSync(skillfilePath, 'utf8');
  const lines = content.split(/\r?\n/);
  const filtered: string[] = [];
  let removed = false;

  for (const line of lines) {
    const stripped = line.replace(/#.*$/, '').trim();
    if (stripped.length > 0) {
      // Extract the source from the line
      const body = stripped
        .replace(/^reference:\s*/i, '')
        .replace(/^skill:\s*/i, '');
      const source = body.split('|')[0]!.trim();
      const lineName = extractSkillNameFromSource(source);
      if (lineName === name) {
        removed = true;
        continue;
      }
    }
    filtered.push(line);
  }

  if (removed) {
    writeFileSync(skillfilePath, filtered.join('\n'), 'utf8');
  }
  return removed;
}

// ============================================================
// Skillfile.lock generation and parsing (v2 format)
// ============================================================

const LOCK_HEADER = `# Skillfile.lock — Pinned versions and provenance for installed skills
#
# LOCK_VERSION: 2
# AUTO-GENERATED — DO NOT EDIT MANUALLY
#
# FORMAT (v2):
#   skill     | name | source_repo | ref | sha | scan_result | installed_at | category | subcategory | install_path
#   reference | name | source_url  | ref | sha | -           | installed_at | topic    | subtopic    | install_path

# === Locked Skills ===
`;

export function generateLockfile(paths: LibraryPaths): string {
  const manifest = readManifest(paths.manifest);
  const lines: string[] = [LOCK_HEADER.trim()];

  for (const skill of manifest.skills) {
    const subcat = skill.subcategory ?? '-';
    const install = skill.install_path || `skills/${skill.category}/${skill.name}/`;

    if (skill.source) {
      const sha = '-'; // SHA pinning happens via the live lock command (Phase 4b extras)
      lines.push(
        `skill | ${skill.name} | ${skill.source.repo} | ${skill.source.ref} | ${sha} | ${skill.source.scan_result} | ${skill.source.installed_at} | ${skill.category} | ${subcat} | ${install}`,
      );
    } else {
      lines.push(
        `skill | ${skill.name} | local | - | - | - | - | ${skill.category} | ${subcat} | ${install}`,
      );
    }
  }

  lines.push('');
  lines.push('# === Locked References ===');

  for (const ref of manifest.references) {
    const subtopic = ref.subtopic ?? '-';
    lines.push(
      `reference | ${ref.name} | ${ref.source.url} | ${ref.source.ref} | ${ref.source.sha256} | - | ${ref.source.installed_at} | ${ref.topic} | ${subtopic} | ${ref.install_path}`,
    );
  }

  const content = lines.join('\n') + '\n';
  writeFileSync(paths.lockfile, content, 'utf8');
  return content;
}

export function parseLockfile(lockfilePath: string): SkillfileLockEntry[] {
  if (!existsSync(lockfilePath)) return [];

  const content = readFileSync(lockfilePath, 'utf8');
  const isV2 = /^# LOCK_VERSION:\s*2/m.test(content);

  const entries: SkillfileLockEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const stripped = rawLine.replace(/#.*$/, '').trim();
    if (stripped.length === 0) continue;
    if (!stripped.includes('|')) continue;

    const fields = stripped.split('|').map((f) => f.trim());

    if (isV2) {
      // v2: type | name | source | ref | sha | scan | date | cat | subcat | install_path
      if (fields.length < 10) continue;
      const [type, name, source, ref, sha, scanResult, installedAt, category, subcategory, installPath] = fields;
      entries.push({
        type: (type === 'reference' ? 'reference' : 'skill') as 'reference' | 'skill',
        name: name ?? '',
        source: source ?? '',
        ref: ref ?? '',
        sha: sha ?? '',
        scanResult: scanResult ?? '',
        installedAt: installedAt ?? '',
        category: category ?? '',
        subcategory: subcategory ?? '',
        installPath: installPath ?? '',
      });
    } else {
      // v1 legacy: name | repo | ref | sha | scan | date | category
      if (fields.length < 7) continue;
      const [name, source, ref, sha, scanResult, installedAt, category] = fields;
      entries.push({
        type: 'skill',
        name: name ?? '',
        source: source ?? '',
        ref: ref ?? '',
        sha: sha ?? '',
        scanResult: scanResult ?? '',
        installedAt: installedAt ?? '',
        category: category ?? '',
        subcategory: '',
        installPath: `skills/${category}/${name}/`,
      });
    }
  }

  return entries;
}
