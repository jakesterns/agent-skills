/**
 * fetch.ts — Download skills from GitHub repos via sparse checkout
 *
 * Ports scripts/lib/fetch.sh. Uses simple-git for the heavy lifting so we
 * don't need to shell out manually. The staging directory is recreated on
 * every fetch and cleaned up by the caller via cleanupStaging().
 *
 * The original bash file also contained plugin resolution logic
 * (parse_plugin_id, resolve_plugin_source, fetch_skill_from_plugin).
 * Plugin support lands here too — the SkillsMP-style "name@marketplace"
 * format is parsed locally; resolution to a real GitHub repo is delegated
 * to the marketplace adapter (see search/skillsmp.ts in Phase 4b).
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { cp, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { simpleGit } from 'simple-git';
import type { LibraryPaths } from './config.js';

// ============================================================
// Staging directory management
// ============================================================

export interface FetchResult {
  /** Path to the staged skill directory */
  stagedDir: string;
  /** List of files relative to stagedDir */
  files: string[];
  /** Git commit SHA that was checked out (for update detection) */
  commitSha?: string;
}

export function prepareStaging(paths: LibraryPaths): void {
  if (existsSync(paths.stagingDir)) {
    rmSync(paths.stagingDir, { recursive: true, force: true });
  }
  mkdirSync(paths.stagingDir, { recursive: true });
}

export function cleanupStaging(paths: LibraryPaths): void {
  if (existsSync(paths.stagingDir)) {
    rmSync(paths.stagingDir, { recursive: true, force: true });
  }
}

// ============================================================
// GitHub URL parsing
// ============================================================

export interface ParsedGithubUrl {
  /** Full clone URL ending in .git */
  repo: string;
  /** Git ref (tag, branch, or sha). "HEAD" if unspecified. */
  ref: string;
  /** Path inside the repo, "." if the whole repo */
  path: string;
}

/**
 * Extract owner/repo, ref, and skill path from various GitHub URL formats.
 *
 * Supported formats:
 *   1. https://github.com/owner/repo/tree/<ref>/path/to/skill
 *   2. https://github.com/owner/repo/blob/<ref>/path/to/file
 *   3. https://github.com/owner/repo
 *   4. https://github.com/owner/repo.git
 */
export function parseGithubUrl(url: string): ParsedGithubUrl {
  // Format 1: tree/blob with ref and path
  const treeMatch = url.match(
    /github\.com\/([^/]+\/[^/]+)\/(?:tree|blob)\/([^/]+)\/(.+?)\/?$/,
  );
  if (treeMatch) {
    return {
      repo: `https://github.com/${treeMatch[1]}.git`,
      ref: treeMatch[2]!,
      path: treeMatch[3]!.replace(/\/$/, ''),
    };
  }

  // Format 2: bare repo URL
  const repoMatch = url.match(/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/);
  if (repoMatch) {
    return {
      repo: `https://github.com/${repoMatch[1]}.git`,
      ref: 'HEAD',
      path: '.',
    };
  }

  throw new Error(`Could not parse GitHub URL format: ${url}`);
}

// ============================================================
// Plugin identifier parsing
// ============================================================

export interface ParsedPluginId {
  /** Plugin name without the marketplace suffix */
  name: string;
  /** Marketplace identifier (empty string if not specified) */
  marketplace: string;
}

/**
 * Parse a Claude Code plugin identifier in the format "name@marketplace".
 *
 * Also handles the full SkillsMP "claude plugin install ..." command format
 * by stripping the prefix and any --scope flags.
 */
export function parsePluginId(input: string): ParsedPluginId {
  // Strip "claude plugin install " prefix if present
  let cleaned = input
    .replace(/^claude\s+plugin\s+install\s+/i, '')
    .replace(/\s*--scope\s+\S+/g, '')
    .trim();

  // name@marketplace
  const nameMarketMatch = cleaned.match(/^([a-z0-9-]+)@([a-z0-9-]+)$/);
  if (nameMarketMatch) {
    return { name: nameMarketMatch[1]!, marketplace: nameMarketMatch[2]! };
  }

  // bare name (no marketplace)
  if (/^[a-z0-9-]+$/.test(cleaned)) {
    return { name: cleaned, marketplace: '' };
  }

  throw new Error(
    `Could not parse plugin identifier: ${input}. Expected format: skill-name@marketplace-name`,
  );
}

// ============================================================
// Sparse git checkout
// ============================================================

export interface FetchOptions {
  /** Repo clone URL (e.g. "https://github.com/user/repo.git") */
  repoUrl: string;
  /** Path inside the repo to fetch ("." for whole repo) */
  skillPath: string;
  /** Git ref to check out. Defaults to "HEAD". */
  ref?: string;
}

/**
 * Sparse-clone a GitHub repo and extract just the requested skill directory
 * into the staging area.
 *
 * Returns the staged path so the caller can run scan/transform/install on it.
 */
export async function fetchSkillFromGithub(
  paths: LibraryPaths,
  options: FetchOptions,
): Promise<FetchResult> {
  const { repoUrl, skillPath } = options;
  const ref = options.ref ?? 'HEAD';

  prepareStaging(paths);

  const cloneDir = join(paths.stagingDir, 'repo');
  const outputDir = join(paths.stagingDir, 'skill');
  mkdirSync(cloneDir, { recursive: true });
  mkdirSync(outputDir, { recursive: true });

  // Timeout guard — network issues can cause indefinite hangs without it
  const GIT_TIMEOUT_MS = 60_000;
  const git = simpleGit({ timeout: { block: GIT_TIMEOUT_MS } });

  // Try a branch-based shallow clone first; fall back to a deep ref fetch
  try {
    const cloneArgs = ['--no-checkout', '--depth', '1', '--filter=blob:none'];
    if (ref !== 'HEAD') {
      cloneArgs.push('--branch', ref);
    }
    await git.clone(repoUrl, cloneDir, cloneArgs);
  } catch {
    // Fallback: clone without branch then fetch the specific ref
    try {
      await git.clone(repoUrl, cloneDir, [
        '--no-checkout',
        '--depth',
        '1',
        '--filter=blob:none',
      ]);

      if (ref !== 'HEAD') {
        const cloneGit = simpleGit(cloneDir);
        await cloneGit.fetch(['origin', ref, '--depth', '1']);
        await cloneGit.checkout(['FETCH_HEAD']);
      }
    } catch (err) {
      throw new Error(`Failed to clone repository ${repoUrl}: ${(err as Error).message}`);
    }
  }

  // Checkout strategy:
  //   - If skillPath is '.' (whole repo), bypass sparse-checkout entirely
  //     and do a full `git checkout`. Cone-mode sparse-checkout with no
  //     `set` call only materializes top-level files, which hides any
  //     .claude-plugin/ or skills/ directories and breaks plugin detection.
  //   - If skillPath is a subdirectory, use sparse-checkout for efficiency
  //     so we only download the subtree we care about.
  try {
    const cloneGit = simpleGit(cloneDir);
    if (skillPath === '.') {
      await cloneGit.checkout([]);
    } else {
      try {
        await cloneGit.raw(['sparse-checkout', 'init', '--cone']);
      } catch {
        await cloneGit.raw(['sparse-checkout', 'init']);
      }
      await cloneGit.raw(['sparse-checkout', 'set', skillPath]);
      await cloneGit.checkout([]);
    }
  } catch (err) {
    throw new Error(`Failed to checkout ${skillPath}: ${(err as Error).message}`);
  }

  // Verify the skill path exists in the checkout. If the exact path doesn't
  // exist, try common directory conventions — some marketplaces (e.g.
  // skills.sh) use flat skill identifiers that don't match the repo layout.
  let sourcePath = skillPath === '.' ? cloneDir : join(cloneDir, skillPath);
  if (!existsSync(sourcePath) && skillPath !== '.') {
    const alternates = [
      `skills/${skillPath}`,
      `plugins/${skillPath}`,
      `agent-skills/${skillPath}`,
    ];
    let resolved = false;
    for (const alt of alternates) {
      // Need to sparse-checkout the alternative path first
      try {
        const cloneGit = simpleGit(cloneDir);
        await cloneGit.raw(['sparse-checkout', 'add', alt]);
        await cloneGit.checkout([]);
      } catch {
        continue;
      }
      const altPath = join(cloneDir, alt);
      if (existsSync(altPath)) {
        sourcePath = altPath;
        resolved = true;
        break;
      }
    }
    if (!resolved) {
      throw new Error(`Skill path not found in repository: ${skillPath}`);
    }
  }

  // Copy fetched content to the staging output directory
  await cp(sourcePath, outputDir, { recursive: true });

  // Normalize relative paths to forward-slash so downstream heuristics
  // work identically on Windows and Unix. listFilesRecursive uses join()
  // which emits backslashes on Windows, and every file check below needs
  // to see the same shape regardless of platform.
  const files = await listFilesRecursive(outputDir);
  const relativeFiles = files.map((f) =>
    f.substring(outputDir.length + 1).replace(/\\/g, '/'),
  );

  // Accept three shapes of "successful fetch":
  //   1. A top-level SKILL.md / skill.md → classic single-skill case
  //   2. A nested SKILL.md under skills/<name>/ → Claude Code plugin
  //      containing one or more skills; extractSkillFromPluginDir will
  //      handle the extraction downstream
  //   3. A .claude-plugin/ dir at the root → plugin structure where
  //      skills might live under a custom path declared in plugin.json;
  //      the caller's extract step will figure it out
  const hasTopLevelSkill = relativeFiles.some(
    (f) =>
      !f.includes('/') &&
      (basename(f).toLowerCase() === 'skill.md' || basename(f) === 'SKILL.md'),
  );
  const hasNestedSkill = relativeFiles.some(
    (f) =>
      (f.startsWith('skills/') || f.includes('/skills/')) &&
      (basename(f).toLowerCase() === 'skill.md' || basename(f) === 'SKILL.md'),
  );
  const hasPluginManifest = relativeFiles.some(
    (f) => f === '.claude-plugin/plugin.json' || f.endsWith('/.claude-plugin/plugin.json'),
  );
  const hasAnySkillFile = hasTopLevelSkill || hasNestedSkill || hasPluginManifest;

  if (!hasAnySkillFile) {
    // Detect if this is a Claude Code plugin that contains things OTHER
    // than skills (commands, agents, hooks, MCP servers). Report that
    // explicitly so the user knows they're trying to install the wrong
    // type of plugin.
    const components = detectPluginComponents(relativeFiles);
    if (components.length > 0) {
      throw new Error(
        `${skillPath} is a Claude Code plugin that contains ${components.join(', ')} but no skills.\n` +
          `       agent-skills only installs plugins that include skills. This plugin's commands/agents/\n` +
          `       MCP servers would need to be installed directly via Claude Code's '/plugin install' command.\n` +
          `       Try a different plugin whose description mentions 'skill' or 'SKILL.md'.`,
      );
    }
    throw new Error(
      `No SKILL.md or skill.md found at ${skillPath}.\n` +
        `       The fetched directory doesn't contain a top-level skill file, a nested\n` +
        `       skills/<name>/SKILL.md, or a .claude-plugin/plugin.json manifest.`,
    );
  }

  // Capture the commit SHA for update detection
  let commitSha: string | undefined;
  try {
    // Use 'repo' — this is where the shallow clone actually lives (line 163 above)
    const cloneDir = join(paths.stagingDir, 'repo');
    if (existsSync(join(cloneDir, '.git'))) {
      const gitForSha = simpleGit(cloneDir);
      const log = await gitForSha.log({ maxCount: 1 });
      commitSha = log.latest?.hash;
    }
  } catch {
    // Non-fatal — SHA capture is best-effort
  }

  return { stagedDir: outputDir, files: relativeFiles, commitSha };
}

/**
 * Inspect the file list from a fetched plugin and report which Claude Code
 * component types are present. Used by the error path in
 * fetchSkillFromGithub to give the user an actionable message when an
 * Anthropic marketplace entry turns out to be a pure commands/agents plugin.
 *
 * Relative paths are expected to be forward-slash-normalized — the caller
 * does the `replace(/\\/g, '/')` step before calling this.
 */
function detectPluginComponents(relativeFiles: string[]): string[] {
  const components: string[] = [];
  const hasDir = (prefix: string): boolean =>
    relativeFiles.some((f) => f.startsWith(prefix));

  if (hasDir('commands/')) components.push('commands');
  if (hasDir('agents/')) components.push('agents');
  if (hasDir('hooks/')) components.push('hooks');
  if (relativeFiles.some((f) => f === '.mcp.json' || f.endsWith('/.mcp.json'))) {
    components.push('MCP servers');
  }
  if (hasDir('output-styles/')) components.push('output styles');

  return components;
}

/**
 * Fetch a single skill file from a raw URL (e.g., raw.githubusercontent.com).
 * Used by reference installs and direct file URLs.
 */
/**
 * Blocklist of hostnames/address ranges that must never be contacted during
 * skill installs — prevents SSRF via internal service discovery.
 */
const SSRF_BLOCKLIST = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',   // AWS metadata
  'metadata.google.internal', // GCP metadata
  'metadata.internal',
];

function isSsrfUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    if (SSRF_BLOCKLIST.includes(hostname)) return true;
    // Block AWS/GCP/GCP metadata IP ranges
    if (/^10\.\d+\.\d+\.\d+$/.test(hostname)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(hostname)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(hostname)) return true;
    return false;
  } catch {
    return true; // Malformed URL — reject
  }
}

export async function fetchSkillFromUrl(
  paths: LibraryPaths,
  url: string,
): Promise<FetchResult> {
  if (isSsrfUrl(url)) {
    throw new Error(`SSRF block: refused to fetch URL ${url}`);
  }

  prepareStaging(paths);
  const outputDir = join(paths.stagingDir, 'skill');
  mkdirSync(outputDir, { recursive: true });

  const filename = basename(new URL(url).pathname) || 'downloaded.md';
  // Strip path traversal from filename (e.g. /etc/passwd)
  const safeFilename = filename.replace(/\.\./g, '').replace(/^\//, '');
  const targetPath = join(outputDir, safeFilename);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
  }
  const content = await response.text();
  if (content.length === 0) {
    throw new Error('Downloaded file is empty');
  }

  await import('node:fs/promises').then((fs) => fs.writeFile(targetPath, content, 'utf8'));

  return { stagedDir: outputDir, files: [safeFilename] };
}

// ============================================================
// Plugin format extraction
// ============================================================

/**
 * Extract a SKILL.md from a Claude Code plugin directory structure.
 *
 * Plugins look like:
 *   plugin-root/
 *   ├── .claude-plugin/
 *   │   └── plugin.json
 *   ├── skills/
 *   │   └── <skill-name>/
 *   │       └── SKILL.md
 *   └── ...
 *
 * If multiple skills exist inside the plugin, the first one is extracted
 * and the rest are reported in the warnings array. The caller decides what
 * to do with multi-skill plugins (e.g. let the user pick one in the UI).
 */
export interface PluginExtractionResult {
  stagedDir: string;
  extractedSkill: string;
  otherSkills: string[];
}

export async function extractSkillFromPluginDir(
  paths: LibraryPaths,
  pluginDir: string,
): Promise<PluginExtractionResult> {
  const outputDir = join(paths.stagingDir, 'skill-extracted');
  if (existsSync(outputDir)) {
    rmSync(outputDir, { recursive: true, force: true });
  }
  mkdirSync(outputDir, { recursive: true });

  // Detect plugin structure
  const isPluginDir = existsSync(join(pluginDir, '.claude-plugin'));

  if (!isPluginDir) {
    // Not a plugin — just check for a top-level SKILL.md or skill.md
    const hasSkillMd =
      existsSync(join(pluginDir, 'SKILL.md')) || existsSync(join(pluginDir, 'skill.md'));
    if (!hasSkillMd) {
      throw new Error('No recognized skill format found in directory');
    }
    await cp(pluginDir, outputDir, { recursive: true });
    return { stagedDir: outputDir, extractedSkill: basename(pluginDir), otherSkills: [] };
  }

  // Locate SKILL.md files inside skills/
  const skillsRoot = join(pluginDir, 'skills');
  if (!existsSync(skillsRoot)) {
    throw new Error(pluginComponentsErrorMessage(pluginDir, 'no skills/ directory'));
  }

  const allSkillFiles = await findFilesByName(skillsRoot, 'SKILL.md');
  if (allSkillFiles.length === 0) {
    throw new Error(
      pluginComponentsErrorMessage(
        pluginDir,
        'skills/ directory is empty — no SKILL.md files found',
      ),
    );
  }

  // Take the first skill, copy its parent directory contents
  const firstSkillFile = allSkillFiles[0]!;
  const firstSkillDir = firstSkillFile.replace(/[/\\]SKILL\.md$/, '');
  await cp(firstSkillDir, outputDir, { recursive: true });

  const extractedSkillName = basename(firstSkillDir);
  const otherSkills = allSkillFiles
    .slice(1)
    .map((f) => basename(f.replace(/[/\\]SKILL\.md$/, '')));

  return { stagedDir: outputDir, extractedSkill: extractedSkillName, otherSkills };
}

/**
 * Build a helpful error message for plugins that have .claude-plugin/ but
 * no installable skills. Looks at the plugin's top-level directories and
 * reports which Claude Code component types (commands, agents, hooks,
 * MCP servers) are present so the user knows what they're trying to install.
 *
 * Used by extractSkillFromPluginDir when the plugin structure is valid but
 * contains nothing agent-skills can handle.
 */
function pluginComponentsErrorMessage(pluginDir: string, detail: string): string {
  const components: string[] = [];
  if (existsSync(join(pluginDir, 'commands'))) components.push('commands');
  if (existsSync(join(pluginDir, 'agents'))) components.push('agents');
  if (existsSync(join(pluginDir, 'hooks'))) components.push('hooks');
  if (existsSync(join(pluginDir, '.mcp.json'))) components.push('MCP servers');
  if (existsSync(join(pluginDir, 'output-styles'))) components.push('output styles');

  if (components.length === 0) {
    return `Plugin has .claude-plugin/ but ${detail}.`;
  }

  return (
    `This is a Claude Code plugin that contains ${components.join(', ')} but no installable skills.\n` +
    `       agent-skills only installs plugins that include skills/<name>/SKILL.md files. This plugin's\n` +
    `       ${components.join('/')} would need to be installed directly via Claude Code's '/plugin install'\n` +
    `       command. Try a different plugin whose description mentions 'skill' or 'SKILL.md'.`
  );
}

// ============================================================
// Local utility helpers
// ============================================================

async function listFilesRecursive(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  await walk(root);
  return out;
}

async function findFilesByName(root: string, filename: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name === filename) {
        out.push(full);
      }
    }
  }
  await walk(root);
  return out;
}

/** Check if a path exists and is a regular file */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Read a small file and return its contents (sync; only used for skill.md/SKILL.md) */
export function readSkillFile(stagedDir: string): { path: string; content: string } | null {
  const candidates = ['SKILL.md', 'skill.md'];
  for (const name of candidates) {
    const candidate = join(stagedDir, name);
    if (isFile(candidate)) {
      return { path: candidate, content: readFileSync(candidate, 'utf8') };
    }
  }
  return null;
}
