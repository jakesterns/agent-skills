/**
 * install.ts — Directory creation and manifest registration
 *
 * Ports scripts/lib/install.sh. Takes a transformed staged skill directory
 * and places it on disk under skills/<category>/<name>/[<subcategory>/],
 * then registers it in skills.json with full provenance metadata.
 *
 * The directory layout:
 *   - Flat (no subcategory):  skills/<category>/<name>/skill.md
 *   - Nested:                  skills/<category>/<name>/<subcategory>/skill.md
 *
 * The nested form lets multiple variants of the same skill (e.g. code-review
 * for typescript, python, react) cluster together under one parent directory.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import type { LibraryPaths } from './config.js';
import { kebabToTitle, todayIso } from './config.js';
import {
  addCategory,
  addSkill,
  categoryExists,
  findSkill,
  isSkillTupleRegistered,
  readManifest,
  removeSkill,
  writeManifest,
} from './manifest.js';
import { splitFrontmatter } from './transform.js';
import type {
  RepoFrontmatter,
  SkillEntry,
  SkillSource,
  SkillsManifest,
} from './types.js';

// ============================================================
// Public types
// ============================================================

export interface InstallSkillOptions {
  /** Path to the staged skill directory (output of fetch + transform) */
  stagedDir: string;
  /** Target category */
  category: string;
  /** Optional subcategory for nested install */
  subcategory?: string;
  /** Source repo URL — empty for local skills */
  sourceRepo?: string;
  /** Git ref (tag, branch, sha) */
  sourceRef?: string;
  /** Path inside the source repo */
  sourcePath?: string;
  /** Marketplace identifier */
  marketplace?: string;
  /** Allow creating a new category if missing */
  createCategory?: boolean;
  /** Exact commit SHA from the fetch step (for update detection) */
  sourceSha?: string;
  /** SHA-256 hash of the installed skill.md content (for local edit detection) */
  contentHash?: string;
}

export interface InstallSkillResult {
  skillName: string;
  /** Relative install path, e.g. "skills/code-quality/code-review/typescript/" */
  installPath: string;
}

// ============================================================
// Main install function
// ============================================================

export async function installSkill(
  paths: LibraryPaths,
  options: InstallSkillOptions,
): Promise<InstallSkillResult> {
  const skillFile = join(options.stagedDir, 'skill.md');
  if (!existsSync(skillFile)) {
    throw new Error('No skill.md found in staging directory');
  }

  // Read skill name and frontmatter from the transformed file
  const content = readFileSync(skillFile, 'utf8');
  const { frontmatter } = splitFrontmatter(content);

  let fm: RepoFrontmatter;
  try {
    const parsed = parseYaml(frontmatter);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Frontmatter is not a YAML mapping');
    }
    fm = parsed as RepoFrontmatter;
  } catch (err) {
    throw new Error(`Could not parse skill frontmatter: ${(err as Error).message}`);
  }

  if (!fm.name) {
    throw new Error('Could not read skill name from frontmatter');
  }

  const name = fm.name;
  const subcategory = options.subcategory ?? '';

  // Build relative install path
  const relativeInstallPath = subcategory
    ? `skills/${options.category}/${name}/${subcategory}`
    : `skills/${options.category}/${name}`;

  // Load manifest and validate category
  const manifest = readManifest(paths.manifest);

  if (!categoryExists(manifest, options.category)) {
    if (options.createCategory) {
      addCategory(manifest, {
        name: options.category,
        display_name: kebabToTitle(options.category),
        description: `Skills for ${kebabToTitle(options.category)} tasks.`,
      });
      // Also create the on-disk directory + README
      createCategoryOnDisk(paths, options.category);
    } else {
      throw new Error(
        `Category '${options.category}' does not exist. Pass createCategory: true to create it.`,
      );
    }
  }

  // Uniqueness check on (category, subcategory, name)
  if (isSkillTupleRegistered(manifest, name, options.category, subcategory)) {
    throw new Error(
      `Skill already registered: ${name} in ${options.category}${subcategory ? '/' + subcategory : ''}`,
    );
  }

  const skillDir = join(paths.root, relativeInstallPath);
  if (existsSync(skillDir)) {
    throw new Error(
      `Skill directory already exists: ${relativeInstallPath}/. Use 'update' or 'uninstall' first.`,
    );
  }

  // === Create directory and copy files ===
  mkdirSync(skillDir, { recursive: true });
  await cp(join(options.stagedDir, 'skill.md'), join(skillDir, 'skill.md'));

  // Preserve original SKILL.md if present
  if (existsSync(join(options.stagedDir, 'SKILL.md'))) {
    await cp(
      join(options.stagedDir, 'SKILL.md'),
      join(skillDir, 'SKILL.md.original'),
    );
  }

  // Copy supporting subdirs
  for (const subdir of ['scripts', 'references', 'assets']) {
    const sourceDir = join(options.stagedDir, subdir);
    if (existsSync(sourceDir)) {
      await cp(sourceDir, join(skillDir, subdir), { recursive: true });
    }
  }

  // === Register in manifest ===
  const skillEntry = buildSkillEntry({
    fm,
    category: options.category,
    subcategory: subcategory || null,
    relativeInstallPath,
    sourceRepo: options.sourceRepo,
    sourceRef: options.sourceRef,
    sourcePath: options.sourcePath,
    marketplace: options.marketplace,
    sourceSha: options.sourceSha,
    contentHash: options.contentHash,
  });

  addSkill(manifest, skillEntry);
  writeManifest(paths.manifest, manifest);

  return { skillName: name, installPath: `${relativeInstallPath}/` };
}

// ============================================================
// Uninstall
// ============================================================

export interface UninstallResult {
  removedFromDisk: boolean;
  removedFromManifest: boolean;
}

export function uninstallSkill(paths: LibraryPaths, name: string): UninstallResult {
  const manifest = readManifest(paths.manifest);
  const skill = findSkill(manifest, name);

  if (!skill) {
    throw new Error(`Skill '${name}' not found in skills.json`);
  }

  // Determine the actual directory to remove
  // Prefer install_path if present (new format), fall back to dirname(path)
  let installDir = skill.install_path;
  if (!installDir) {
    installDir = dirname(skill.path) + '/';
  }
  // Guard: reject any path that would escape paths.root via ..
  // normalize resolves . and .. but we also need to verify the result is still inside root
  const resolved = join(paths.root, installDir.replace(/\/$/, ''));
  if (!resolved.startsWith(join(paths.root, '.'))) {
    throw new Error(
      `Blocked: install_path "${installDir}" escapes the skills root — possible path traversal attempt`,
    );
  }
  const absoluteDir = resolved;

  let removedFromDisk = false;
  if (existsSync(absoluteDir)) {
    rmSync(absoluteDir, { recursive: true, force: true });
    removedFromDisk = true;
  }

  // Remove from manifest
  const removedFromManifest = removeSkill(manifest, name);
  if (removedFromManifest) {
    writeManifest(paths.manifest, manifest);
  }

  return { removedFromDisk, removedFromManifest };
}

// ============================================================
// Listing
// ============================================================

export function listInstalledSkills(paths: LibraryPaths): SkillEntry[] {
  const manifest = readManifest(paths.manifest);
  return [...manifest.skills];
}

export function listMarketplaceSkills(paths: LibraryPaths): SkillEntry[] {
  const manifest = readManifest(paths.manifest);
  return manifest.skills.filter((s) => s.source !== undefined);
}

// ============================================================
// Helper functions
// ============================================================

function buildSkillEntry(input: {
  fm: RepoFrontmatter;
  category: string;
  subcategory: string | null;
  relativeInstallPath: string;
  sourceRepo?: string;
  sourceRef?: string;
  sourcePath?: string;
  marketplace?: string;
  /** Exact commit SHA from the fetch step (for update detection) */
  sourceSha?: string;
  /** SHA-256 hash of the installed skill.md content (for local edit detection) */
  contentHash?: string;
}): SkillEntry {
  const path = `${input.relativeInstallPath}/skill.md`;
  const installPath = `${input.relativeInstallPath}/`;

  const source: SkillSource | undefined = input.sourceRepo
    ? {
        marketplace: input.marketplace ?? '',
        repo: input.sourceRepo,
        ref: input.sourceRef ?? 'HEAD',
        original_path: input.sourcePath ?? '',
        installed_at: todayIso(),
        scan_result: 'pass',
        installed_sha: input.sourceSha,
        content_hash: input.contentHash,
      }
    : undefined;

  const entry: SkillEntry = {
    name: input.fm.name,
    display_name: input.fm.display_name ?? kebabToTitle(input.fm.name),
    description: input.fm.description ?? '',
    category: input.category,
    subcategory: input.subcategory,
    path,
    install_path: installPath,
    version: input.fm.version ?? '0.0.0',
    tags: input.fm.tags ?? [],
    providers: input.fm.providers ?? [],
    provider_adaptations: [],
  };

  if (source) {
    entry.source = source;
  }

  return entry;
}

function createCategoryOnDisk(paths: LibraryPaths, category: string): void {
  const categoryDir = join(paths.root, 'skills', category);
  if (existsSync(categoryDir)) return;

  mkdirSync(categoryDir, { recursive: true });

  const display = kebabToTitle(category);
  const readme = `# ${display}

Skills for ${display} tasks.

## Skills

*No skills added yet. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for how to add one.*
`;

  writeFileSync(join(categoryDir, 'README.md'), readme, 'utf8');
}

/** Re-read the manifest to verify install completed */
export function verifyInstall(paths: LibraryPaths, name: string): SkillEntry | undefined {
  const manifest: SkillsManifest = readManifest(paths.manifest);
  return findSkill(manifest, name);
}
