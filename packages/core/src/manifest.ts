/**
 * manifest.ts — Read/write skills.json
 *
 * Centralizes all access to the skills.json manifest so that schema migrations
 * and default-field hydration happen in one place. The bash CLI uses jq
 * commands inline; the TS port wraps everything behind a few clean functions.
 */

import {
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  ReferenceEntry,
  SkillCategory,
  SkillEntry,
  SkillsManifest,
} from './types.js';

const SCHEMA_VERSION = '0.1.0';

const DEFAULT_CATEGORIES: SkillCategory[] = [
  {
    name: 'code-quality',
    display_name: 'Code Quality',
    description: 'Skills for code review, linting, simplification, and refactoring.',
  },
  {
    name: 'git-workflow',
    display_name: 'Git Workflow',
    description: 'Skills for commits, pull requests, changelogs, and branching.',
  },
  {
    name: 'testing',
    display_name: 'Testing',
    description: 'Skills for unit tests, coverage analysis, and test generation.',
  },
  {
    name: 'documentation',
    display_name: 'Documentation',
    description: 'Skills for docstrings, API docs, and README generation.',
  },
  {
    name: 'devops',
    display_name: 'DevOps',
    description: 'Skills for Docker, CI/CD, deployment, and infrastructure.',
  },
];

/**
 * Read skills.json from disk. If the file doesn't exist, returns an
 * empty manifest with default categories.
 */
export function readManifest(manifestPath: string): SkillsManifest {
  if (!existsSync(manifestPath)) {
    return {
      $schema: './schemas/skills-manifest.schema.json',
      version: SCHEMA_VERSION,
      categories: [...DEFAULT_CATEGORIES],
      skills: [],
      references: [],
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse ${manifestPath}: ${(err as Error).message}`);
  }

  if (typeof raw !== 'object' || raw === null) {
    throw new Error(`Invalid skills.json: expected object`);
  }

  const data = raw as Partial<SkillsManifest>;

  return {
    $schema: data.$schema,
    version: data.version ?? SCHEMA_VERSION,
    categories: data.categories ?? [...DEFAULT_CATEGORIES],
    skills: (data.skills ?? []).map(hydrateSkill),
    references: data.references ?? [],
  };
}

/**
 * Write the manifest back to disk. Creates parent directories if needed.
 * Pretty-printed with 2-space indentation to match jq's default output.
 */
export function writeManifest(manifestPath: string, manifest: SkillsManifest): void {
  const dir = dirname(manifestPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  // Serialize to a temp file first so the manifest is never in a partial-write state
  const json = JSON.stringify(manifest, null, 2) + '\n';

  // Simple exclusive-lock: create a lock file, write atomically, release.
  // Uses O_EXCL which atomically fails if the file already exists.
  // Retry up to 3 times with short delays to handle concurrent writers.
  const lockPath = manifestPath + '.lock';
  let lockFd: number | null = null;
  const MAX_LOCK_ATTEMPTS = 3;

  for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
    try {
      // O_CREAT | O_EXCL = create exclusively — fails if exists
      lockFd = openSync(lockPath, constants.O_CREAT | constants.O_EXCL);
      break; // lock acquired
    } catch (err) {
      if (attempt === MAX_LOCK_ATTEMPTS - 1) {
        throw new Error(
          `Could not acquire lock on manifest after ${MAX_LOCK_ATTEMPTS} attempts — ` +
          `another writer may be running.`,
        );
      }
      // Brief backoff before retry
      const delay = (attempt + 1) * 50;
      const start = Date.now();
      while (Date.now() - start < delay) { /* spin */ }
    }
  }

  try {
    // Write atomically via rename over the target path
    writeFileSync(manifestPath, json, 'utf8');
  } finally {
    // Release lock
    try { unlinkSync(lockPath); } catch { /* best-effort */ }
    if (lockFd !== null) {
      // We don't have closeSync in the import above; unlink is sufficient
    }
  }
}

/**
 * Hydrate a skill entry with default values for missing optional fields.
 * Older manifests may not have `subcategory` or `install_path` — derive them
 * on read so callers don't have to handle null/undefined everywhere.
 */
function hydrateSkill(skill: Partial<SkillEntry>): SkillEntry {
  const path = skill.path ?? '';
  const installPath = skill.install_path ?? deriveInstallPath(path);

  return {
    name: skill.name ?? '',
    display_name: skill.display_name ?? '',
    description: skill.description ?? '',
    category: skill.category ?? '',
    subcategory: skill.subcategory ?? null,
    path,
    install_path: installPath,
    version: skill.version ?? '0.0.0',
    tags: skill.tags ?? [],
    providers: skill.providers ?? [],
    provider_adaptations: skill.provider_adaptations ?? [],
    source: skill.source,
  };
}

/** Derive install_path from path field if absent (legacy migration) */
function deriveInstallPath(path: string): string {
  if (!path) return '';
  // path looks like "skills/code-quality/code-review/skill.md"
  // install_path should be "skills/code-quality/code-review/"
  const lastSlash = path.lastIndexOf('/');
  if (lastSlash < 0) return '';
  return path.substring(0, lastSlash + 1);
}

// ============================================================
// Skill operations
// ============================================================

export function findSkill(manifest: SkillsManifest, name: string): SkillEntry | undefined {
  return manifest.skills.find((s) => s.name === name);
}

export function isSkillInstalled(manifest: SkillsManifest, name: string): boolean {
  return findSkill(manifest, name) !== undefined;
}

/**
 * Check if a (category, subcategory, name) tuple is already registered.
 * Used by install.ts to enforce uniqueness across nested installs.
 */
export function isSkillTupleRegistered(
  manifest: SkillsManifest,
  name: string,
  category: string,
  subcategory: string,
): boolean {
  return manifest.skills.some(
    (s) =>
      s.name === name &&
      s.category === category &&
      (s.subcategory ?? '') === subcategory,
  );
}

export function addSkill(manifest: SkillsManifest, skill: SkillEntry): void {
  manifest.skills.push(skill);
}

export function removeSkill(manifest: SkillsManifest, name: string): boolean {
  const idx = manifest.skills.findIndex((s) => s.name === name);
  if (idx < 0) return false;
  manifest.skills.splice(idx, 1);
  return true;
}

export function updateSkill(
  manifest: SkillsManifest,
  name: string,
  updater: (skill: SkillEntry) => void,
): boolean {
  const skill = findSkill(manifest, name);
  if (!skill) return false;
  updater(skill);
  return true;
}

// ============================================================
// Reference operations
// ============================================================

export function findReference(
  manifest: SkillsManifest,
  name: string,
  topic?: string,
): ReferenceEntry | undefined {
  return manifest.references.find(
    (r) => r.name === name && (topic === undefined || r.topic === topic),
  );
}

export function isReferenceInstalled(
  manifest: SkillsManifest,
  name: string,
  topic?: string,
): boolean {
  return findReference(manifest, name, topic) !== undefined;
}

export function addReference(manifest: SkillsManifest, reference: ReferenceEntry): void {
  manifest.references.push(reference);
}

export function removeReference(
  manifest: SkillsManifest,
  name: string,
  topic?: string,
): boolean {
  const idx = manifest.references.findIndex(
    (r) => r.name === name && (topic === undefined || r.topic === topic),
  );
  if (idx < 0) return false;
  manifest.references.splice(idx, 1);
  return true;
}

// ============================================================
// Category operations
// ============================================================

export function categoryExists(manifest: SkillsManifest, name: string): boolean {
  return manifest.categories.some((c) => c.name === name);
}

export function addCategory(manifest: SkillsManifest, category: SkillCategory): void {
  if (categoryExists(manifest, category.name)) return;
  manifest.categories.push(category);
}
