/**
 * references.ts — Reference document fetch / scan / install pipeline
 *
 * Ports scripts/lib/references.sh. References are non-executable markdown
 * documents (style guides, OWASP refs, language standards, etc.) that agents
 * read for context. They install to references/<topic>/<subtopic>/<name>.
 *
 * Pipeline is intentionally lighter than skills:
 *   - No SKILL.md ↔ skill.md transformation
 *   - No provider adaptation generation
 *   - Lightweight scan: size cap (5 MB), binary detection, sha256 hashing
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { simpleGit } from 'simple-git';
import type { LibraryPaths } from './config.js';
import type { ReferenceEntry, SkillsManifest } from './types.js';
import {
  addReference,
  findReference,
  isReferenceInstalled,
  readManifest,
  removeReference,
  writeManifest,
} from './manifest.js';
import { todayIso } from './config.js';
import { parseGithubUrl, prepareStaging } from './fetch.js';

// ============================================================
// Constants
// ============================================================

const REFERENCE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

// ============================================================
// Fetch
// ============================================================

export interface FetchReferenceResult {
  /** Absolute path to the staged reference file */
  stagedFile: string;
}

export async function fetchReference(
  paths: LibraryPaths,
  source: string,
  _ref = 'HEAD',
): Promise<FetchReferenceResult> {
  prepareStaging(paths);
  const outputDir = join(paths.stagingDir, 'reference');
  mkdirSync(outputDir, { recursive: true });

  // Direct raw URL or .md file
  if (/raw\.githubusercontent\.com/.test(source) || /\.md$/i.test(source)) {
    const filename = basename(new URL(source).pathname) || 'reference.md';
    const target = join(outputDir, filename);

    const response = await fetch(source);
    if (!response.ok) {
      throw new Error(`Failed to download ${source}: HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length === 0) {
      throw new Error('Downloaded file is empty');
    }
    writeFileSync(target, text, 'utf8');
    return { stagedFile: target };
  }

  // GitHub URL — sparse checkout
  if (/github\.com/.test(source)) {
    const parsed = parseGithubUrl(source);
    const cloneDir = join(paths.stagingDir, 'refrepo');
    mkdirSync(cloneDir, { recursive: true });

    const git = simpleGit();
    try {
      const cloneArgs = ['--no-checkout', '--depth', '1', '--filter=blob:none'];
      if (parsed.ref !== 'HEAD') cloneArgs.push('--branch', parsed.ref);
      await git.clone(parsed.repo, cloneDir, cloneArgs);
    } catch {
      await git.clone(parsed.repo, cloneDir, [
        '--no-checkout',
        '--depth',
        '1',
        '--filter=blob:none',
      ]);
      if (parsed.ref !== 'HEAD') {
        const cloneGit = simpleGit(cloneDir);
        await cloneGit.fetch(['origin', parsed.ref, '--depth', '1']);
        await cloneGit.checkout(['FETCH_HEAD']);
      }
    }

    const cloneGit = simpleGit(cloneDir);
    try {
      await cloneGit.raw(['sparse-checkout', 'init', '--cone']);
    } catch {
      await cloneGit.raw(['sparse-checkout', 'init']);
    }
    await cloneGit.raw(['sparse-checkout', 'set', parsed.path]);
    await cloneGit.checkout([]);

    const sourcePath = join(cloneDir, parsed.path);
    if (!existsSync(sourcePath)) {
      throw new Error(`Path not found in repository: ${parsed.path}`);
    }

    // Single file vs directory
    const stat = await import('node:fs').then((m) => m.statSync(sourcePath));
    if (stat.isFile()) {
      const target = join(outputDir, basename(parsed.path));
      await cp(sourcePath, target);
      return { stagedFile: target };
    } else {
      // Directory: copy contents and return the directory itself
      await cp(sourcePath, outputDir, { recursive: true });
      return { stagedFile: outputDir };
    }
  }

  throw new Error(`Unsupported reference source format: ${source}`);
}

// Re-export the prepare/cleanup helpers under reference-specific names
export { cleanupStaging as cleanupReferenceStaging } from './fetch.js';

// ============================================================
// Scan
// ============================================================

export interface ReferenceScanReport {
  result: 'PASS' | 'WARN' | 'FAIL';
  size: number;
  warnings: string[];
}

export function scanReference(file: string): ReferenceScanReport {
  if (!existsSync(file)) {
    return { result: 'FAIL', size: 0, warnings: [`Reference file not found: ${file}`] };
  }

  const buffer = readFileSync(file);
  const size = buffer.length;

  if (size > REFERENCE_MAX_BYTES) {
    return {
      result: 'FAIL',
      size,
      warnings: [`Reference file exceeds max size of ${REFERENCE_MAX_BYTES} bytes`],
    };
  }

  // Binary detection: look for null bytes in first 8KB
  const head = buffer.subarray(0, Math.min(8192, buffer.length));
  if (head.includes(0)) {
    return { result: 'FAIL', size, warnings: ['Reference file appears to be binary'] };
  }

  const text = buffer.toString('utf8');
  const warnings: string[] = [];

  if (/<script\b/i.test(text)) {
    warnings.push('Contains <script> tags — review before use');
  }
  if (/```(bash|sh|powershell|python|ruby|perl)/i.test(text)) {
    warnings.push('Contains executable code blocks — review before agent use');
  }

  return {
    result: warnings.length > 0 ? 'WARN' : 'PASS',
    size,
    warnings,
  };
}

// ============================================================
// Hash (sha256)
// ============================================================

export function hashReference(file: string): string {
  if (!existsSync(file)) return 'no-hash';
  const buffer = readFileSync(file);
  return createHash('sha256').update(buffer).digest('hex');
}

// ============================================================
// Install
// ============================================================

export interface InstallReferenceOptions {
  stagedFile: string;
  topic: string;
  subtopic?: string;
  /** Override the destination filename (defaults to source basename) */
  name?: string;
  source: string;
  ref?: string;
}

export interface InstallReferenceResult {
  name: string;
  installPath: string;
  sha256: string;
}

export async function installReference(
  paths: LibraryPaths,
  options: InstallReferenceOptions,
): Promise<InstallReferenceResult> {
  if (!existsSync(options.stagedFile)) {
    throw new Error(`Staged reference not found: ${options.stagedFile}`);
  }

  const name = options.name ?? basename(options.stagedFile);
  const subtopic = options.subtopic ?? '';

  const relativeInstallPath = subtopic
    ? `references/${options.topic}/${subtopic}/${name}`
    : `references/${options.topic}/${name}`;

  const targetFile = join(paths.root, relativeInstallPath);

  // Ensure parent topic dir exists; create on demand for new topics
  const topicDir = join(paths.root, 'references', options.topic);
  if (!existsSync(topicDir)) {
    mkdirSync(topicDir, { recursive: true });
  }

  if (existsSync(targetFile)) {
    throw new Error(`Reference already exists at: ${relativeInstallPath}`);
  }

  mkdirSync(dirname(targetFile), { recursive: true });
  await cp(options.stagedFile, targetFile);

  const sha256 = hashReference(targetFile);

  // Register in manifest
  const manifest = readManifest(paths.manifest);
  const entry: ReferenceEntry = {
    name,
    topic: options.topic,
    subtopic: subtopic || null,
    install_path: relativeInstallPath,
    source: {
      url: options.source,
      ref: options.ref ?? 'HEAD',
      installed_at: todayIso(),
      sha256,
    },
  };
  addReference(manifest, entry);
  writeManifest(paths.manifest, manifest);

  return { name, installPath: relativeInstallPath, sha256 };
}

// ============================================================
// Uninstall
// ============================================================

export interface UninstallReferenceResult {
  removedFromDisk: boolean;
  removedFromManifest: boolean;
}

export function uninstallReference(
  paths: LibraryPaths,
  name: string,
  topic?: string,
): UninstallReferenceResult {
  const manifest: SkillsManifest = readManifest(paths.manifest);
  const reference = findReference(manifest, name, topic);

  if (!reference) {
    throw new Error(`Reference '${name}' not found in skills.json`);
  }

  let removedFromDisk = false;
  const absoluteFile = join(paths.root, reference.install_path);
  if (existsSync(absoluteFile)) {
    rmSync(absoluteFile, { force: true });
    removedFromDisk = true;
  }

  const removedFromManifest = removeReference(manifest, name, topic);
  if (removedFromManifest) {
    writeManifest(paths.manifest, manifest);
  }

  return { removedFromDisk, removedFromManifest };
}

/** Check if a reference is installed (re-export for convenience) */
export function isReferenceInstalledByName(
  paths: LibraryPaths,
  name: string,
  topic?: string,
): boolean {
  const manifest = readManifest(paths.manifest);
  return isReferenceInstalled(manifest, name, topic);
}
