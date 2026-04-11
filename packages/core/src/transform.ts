/**
 * transform.ts — SKILL.md → skill.md format conversion
 *
 * Ports scripts/lib/transform.sh. Maps the upstream Agent Skills spec
 * frontmatter format (used by SkillsMP, Anthropic, Vercel skills.sh) to
 * this repo's richer skill.md format.
 *
 * The bash version uses sed-based YAML extraction which is fragile. The TS
 * port uses js-yaml for proper parsing and dump for serialization.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { dump as dumpYaml, load as parseYaml } from 'js-yaml';
import { kebabToTitle } from './config.js';
import type {
  InstallConfig,
  RepoFrontmatter,
  UpstreamFrontmatter,
} from './types.js';

// ============================================================
// Public types
// ============================================================

export interface TransformOptions {
  /** Target category from --category flag */
  category: string;
  /** Optional CSV list of providers from --providers flag */
  providersCsv?: string;
  /** Default provider list from marketplace.json */
  defaultProviders: string[];
  /** Install defaults from marketplace.json (version, author) */
  installConfig: InstallConfig;
}

export interface TransformResult {
  skillName: string;
  skillFilePath: string;
  preservedOriginal: boolean;
}

// ============================================================
// Main transform function
// ============================================================

/**
 * Transform a staged skill directory in-place.
 * Reads SKILL.md (or skill.md), produces skill.md with the repo-native
 * frontmatter, and preserves the original SKILL.md as SKILL.md.original
 * for reference if applicable.
 */
export function transformSkill(
  stagedDir: string,
  options: TransformOptions,
): TransformResult {
  // Locate source file
  let sourceFile = '';
  let sourceFormat: 'upstream' | 'repo' = 'upstream';
  if (existsSync(join(stagedDir, 'SKILL.md'))) {
    sourceFile = join(stagedDir, 'SKILL.md');
    sourceFormat = 'upstream';
  } else if (existsSync(join(stagedDir, 'skill.md'))) {
    sourceFile = join(stagedDir, 'skill.md');
    // Check if it already has repo-format frontmatter
    const peek = readFileSync(sourceFile, 'utf8');
    if (/^category:/m.test(peek)) {
      sourceFormat = 'repo';
    }
  } else {
    throw new Error('No skill file found to transform');
  }

  if (sourceFormat === 'repo') {
    // Already in repo format — extract name and return
    const { frontmatter } = splitFrontmatter(readFileSync(sourceFile, 'utf8'));
    const fm = parseYaml(frontmatter) as Record<string, unknown>;
    const skillName = typeof fm.name === 'string' ? fm.name : basename(stagedDir);
    return { skillName, skillFilePath: sourceFile, preservedOriginal: false };
  }

  const content = readFileSync(sourceFile, 'utf8');
  const { frontmatter: rawFm, body } = splitFrontmatter(content);

  let upstream: UpstreamFrontmatter;
  try {
    const parsed = parseYaml(rawFm);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Frontmatter is not a YAML mapping');
    }
    upstream = parsed as UpstreamFrontmatter;
  } catch (err) {
    throw new Error(`Failed to parse upstream frontmatter: ${(err as Error).message}`);
  }

  // === Map fields ===
  const name =
    typeof upstream.name === 'string' && upstream.name.length > 0
      ? upstream.name
      : basename(stagedDir);

  const displayName = kebabToTitle(name);

  const description =
    typeof upstream.description === 'string'
      ? collapseWhitespace(upstream.description)
      : `Imported skill: ${name}`;

  const version = readNestedString(upstream.metadata, 'version') ?? options.installConfig.default_version;
  const author = readNestedString(upstream.metadata, 'author') ?? options.installConfig.default_author;

  // Tags: prefer metadata.tags, otherwise auto-generate from name + description
  const tags = extractTags(upstream, name, description);

  // Providers: explicit CSV > parsed compatibility field > defaults
  let providers: string[];
  if (options.providersCsv && options.providersCsv.length > 0) {
    providers = options.providersCsv.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (typeof upstream.compatibility === 'string') {
    providers = parseCompatibility(upstream.compatibility, options.defaultProviders);
  } else {
    providers = [...options.defaultProviders];
  }

  // === Build new frontmatter ===
  const repoFm: RepoFrontmatter = {
    name,
    display_name: displayName,
    description,
    category: options.category,
    version,
    tags,
    providers,
    author,
  };

  let newContent = '---\n';
  newContent += dumpYaml(repoFm, { lineWidth: 100, quotingType: '"' });
  newContent += '---\n\n';
  newContent += body.trim();
  newContent += '\n';

  // Append "Allowed Tools" section if upstream had allowed-tools
  if (typeof upstream['allowed-tools'] === 'string') {
    newContent += '\n## Allowed Tools\n\n';
    newContent +=
      'This skill was imported with the following pre-approved tools from the source:\n\n';
    newContent += '```\n' + upstream['allowed-tools'] + '\n```\n';
  }

  // Append "Scripts" section if scripts/ exists
  const scriptsDir = join(stagedDir, 'scripts');
  if (existsSync(scriptsDir)) {
    const scriptFiles = listFilesShallow(scriptsDir);
    if (scriptFiles.length > 0) {
      newContent += '\n## Scripts\n\n';
      newContent += 'This skill includes executable scripts that were imported from the source:\n\n';
      for (const f of scriptFiles) {
        newContent += `- \`scripts/${f}\`\n`;
      }
      newContent += '\n> **Warning**: Review all scripts before use. Scripts execute with your local permissions.\n';
    }
  }

  // Write out
  const outputFile = join(stagedDir, 'skill.md');
  writeFileSync(outputFile, newContent, 'utf8');

  // If we read from SKILL.md, write the repo skill.md alongside it (don't delete the original)
  return { skillName: name, skillFilePath: outputFile, preservedOriginal: sourceFile.endsWith('SKILL.md') };
}

// ============================================================
// Helper functions
// ============================================================

interface FrontmatterSplit {
  frontmatter: string;
  body: string;
}

/** Split a markdown file into its frontmatter and body parts */
export function splitFrontmatter(content: string): FrontmatterSplit {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: '', body: content };
  }
  return { frontmatter: match[1] ?? '', body: match[2] ?? '' };
}

/** Collapse multi-line whitespace into a single line */
function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/** Read a nested string field from a metadata object */
function readNestedString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = metadata[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Extract tags from upstream metadata, falling back to auto-generation
 * from the skill name and a meaningful word from the description.
 */
function extractTags(
  upstream: UpstreamFrontmatter,
  name: string,
  description: string,
): string[] {
  // Try metadata.tags first
  if (upstream.metadata && typeof upstream.metadata === 'object') {
    const metaTags = (upstream.metadata as Record<string, unknown>).tags;
    if (Array.isArray(metaTags)) {
      return metaTags.filter((t): t is string => typeof t === 'string').slice(0, 8);
    }
  }

  // Auto-generate from name segments + first meaningful word from description
  const nameParts = name.split('-').slice(0, 3);
  const stopWords = new Set([
    'a', 'an', 'the', 'and', 'or', 'for', 'to', 'in', 'of', 'with', 'this', 'that',
  ]);
  const descWords = description
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));

  const tags = [...nameParts];
  if (descWords.length > 0 && !tags.includes(descWords[0]!)) {
    tags.push(descWords[0]!);
  }
  return tags;
}

/**
 * Parse a compatibility field (free-form string) into a provider list.
 * Falls back to defaults if no known provider keywords are found.
 */
function parseCompatibility(compat: string, defaults: string[]): string[] {
  const lower = compat.toLowerCase();
  const matched: string[] = [];
  if (/claude/.test(lower)) matched.push('claude-code');
  if (/codex|openai/.test(lower)) matched.push('codex');
  if (/copilot|github/.test(lower)) matched.push('copilot');
  if (/openclaw/.test(lower)) matched.push('openclaw');
  if (/hermes/.test(lower)) matched.push('hermes-agent');
  return matched.length > 0 ? matched : [...defaults];
}

/** List files (not directories) in a single directory level */
function listFilesShallow(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
}
