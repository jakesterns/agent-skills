/**
 * chunker.ts — Split a skill.md or reference markdown into ChunkInput records
 *
 * Why chunk at all? Embedding a whole 2000-line skill into a single vector
 * loses precision. The vector ends up being an average over many distinct
 * topics. Chunking lets the index store one vector per coherent passage,
 * so a query about "typescript type narrowing" matches the specific section
 * that discusses it instead of the whole code-review skill.
 *
 * The chunking strategy is intentionally simple — header-based splits with
 * a max token budget per chunk:
 *
 *   1. Split on `## ` and `### ` markdown headers. Each section becomes
 *      a candidate chunk.
 *   2. The frontmatter + first heading + opening paragraph are always one
 *      chunk (the "card text" that summarizes the skill).
 *   3. If a section exceeds `chunkSize` tokens, split it on sentence
 *      boundaries with `chunkOverlap` token overlap between adjacent splits.
 *   4. Sections smaller than ~50 tokens get merged with the next one to
 *      avoid noise.
 *
 * Token counting is approximate — we use 4 characters per token as a
 * rough heuristic that works well enough for English. Real BPE counting
 * is overkill for chunking decisions.
 */

import { load as parseYaml } from 'js-yaml';
import type { ReferenceEntry, SkillEntry } from '@agent-skills/core';
import type { ChunkInput } from './types.js';

// ============================================================
// Configuration
// ============================================================

export interface ChunkerOptions {
  /** Soft max tokens per chunk (default 512) */
  chunkSize?: number;
  /** Token overlap between adjacent chunks of the same section (default 50) */
  chunkOverlap?: number;
  /** Sections smaller than this many tokens are merged with neighbors */
  minSectionTokens?: number;
}

const DEFAULTS: Required<ChunkerOptions> = {
  chunkSize: 512,
  chunkOverlap: 50,
  minSectionTokens: 50,
};

/** Approximate token count using the 4-chars-per-token heuristic */
function tokens(s: string): number {
  return Math.ceil(s.length / 4);
}

// ============================================================
// Skill chunking
// ============================================================

/**
 * Build ChunkInput records for an installed skill.
 * `content` is the raw `skill.md` file contents.
 */
export function chunkSkill(
  skill: SkillEntry,
  content: string,
  options: ChunkerOptions = {},
): ChunkInput[] {
  const opts = { ...DEFAULTS, ...options };
  const subcategory = skill.subcategory ?? '';

  const sections = splitMarkdownSections(content);
  const merged = mergeSmallSections(sections, opts.minSectionTokens);
  const chunks = enforceMaxSize(merged, opts.chunkSize, opts.chunkOverlap);

  return chunks.map((chunkText, index) => ({
    id: `skill:${skill.name}:${subcategory || '_'}:${index}`,
    type: 'skill' as const,
    name: skill.name,
    category: skill.category,
    subcategory,
    installPath: skill.install_path,
    chunkIndex: index,
    chunkText,
  }));
}

// ============================================================
// Reference chunking
// ============================================================

/**
 * Build ChunkInput records for an installed reference document.
 * References don't have a frontmatter contract — just plain markdown — so
 * the chunking logic is the same but the prefix metadata that gets prepended
 * to the first chunk is simpler.
 */
export function chunkReference(
  ref: ReferenceEntry,
  content: string,
  options: ChunkerOptions = {},
): ChunkInput[] {
  const opts = { ...DEFAULTS, ...options };
  const subtopic = ref.subtopic ?? '';

  const sections = splitMarkdownSections(content);
  const merged = mergeSmallSections(sections, opts.minSectionTokens);
  const chunks = enforceMaxSize(merged, opts.chunkSize, opts.chunkOverlap);

  return chunks.map((chunkText, index) => ({
    id: `reference:${ref.topic}:${subtopic || '_'}:${ref.name}:${index}`,
    type: 'reference' as const,
    name: ref.name,
    category: ref.topic,
    subcategory: subtopic,
    installPath: ref.install_path,
    chunkIndex: index,
    chunkText,
  }));
}

// ============================================================
// Internals
// ============================================================

/**
 * Split a markdown document into header-delimited sections, with the
 * frontmatter and any pre-header content folded into the first section.
 *
 * The first chunk for a skill always includes the frontmatter (parsed and
 * flattened to "name: foo / description: bar / tags: [...]") plus the H1
 * + opening paragraph. This is the "card view" representation — what the
 * model sees when it's deciding whether the skill is relevant at all.
 */
function splitMarkdownSections(content: string): string[] {
  // Extract frontmatter
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let frontmatterText = '';
  let body = content;
  if (fmMatch) {
    frontmatterText = flattenFrontmatter(fmMatch[1] ?? '');
    body = fmMatch[2] ?? '';
  }

  // Split on H2 / H3 headers (## and ###)
  const headerSplit = body.split(/^(?=#{2,3} )/m);
  const sections: string[] = [];

  // First section gets the frontmatter prepended
  const first = headerSplit[0]?.trim() ?? '';
  const firstChunk = frontmatterText
    ? `${frontmatterText}\n\n${first}`.trim()
    : first;
  if (firstChunk.length > 0) {
    sections.push(firstChunk);
  }

  // Subsequent sections are header + body
  for (let i = 1; i < headerSplit.length; i++) {
    const section = headerSplit[i]?.trim();
    if (section && section.length > 0) {
      sections.push(section);
    }
  }

  return sections.length > 0 ? sections : [content.trim()];
}

/**
 * Convert YAML frontmatter into a flat single-paragraph representation
 * suitable for embedding. Lists become comma-separated strings, nested
 * objects are flattened with dotted keys.
 */
function flattenFrontmatter(yamlText: string): string {
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch {
    return yamlText;
  }
  if (typeof parsed !== 'object' || parsed === null) return yamlText;

  const lines: string[] = [];
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}: ${value.join(', ')}`);
    } else if (typeof value === 'object') {
      // Skip nested objects in the flattened summary — they're rare in
      // skill frontmatter and not useful for retrieval
      continue;
    } else {
      lines.push(`${key}: ${String(value)}`);
    }
  }
  return lines.join('\n');
}

/**
 * Merge any section under `minSectionTokens` into the next section so the
 * chunker doesn't emit a bunch of tiny noise vectors.
 */
function mergeSmallSections(sections: string[], minSectionTokens: number): string[] {
  if (sections.length <= 1) return sections;

  const merged: string[] = [];
  let buffer = '';

  for (const section of sections) {
    const candidate = buffer ? `${buffer}\n\n${section}` : section;
    if (tokens(candidate) < minSectionTokens) {
      buffer = candidate;
      continue;
    }
    if (buffer && tokens(section) < minSectionTokens) {
      // Tiny section — append to previous instead of starting a new one
      merged[merged.length - 1] = `${merged[merged.length - 1]}\n\n${section}`;
      continue;
    }
    if (buffer) {
      merged.push(buffer);
      buffer = '';
    }
    merged.push(section);
  }

  if (buffer) {
    if (merged.length > 0 && tokens(buffer) < minSectionTokens) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}\n\n${buffer}`;
    } else {
      merged.push(buffer);
    }
  }

  return merged;
}

/**
 * Split any section that exceeds `chunkSize` tokens into multiple chunks
 * with `chunkOverlap` token overlap between adjacent slices.
 *
 * Splitting is done on sentence boundaries (period, question mark,
 * exclamation, newline) so we don't slice through the middle of a thought.
 */
function enforceMaxSize(
  sections: string[],
  chunkSize: number,
  chunkOverlap: number,
): string[] {
  const result: string[] = [];
  for (const section of sections) {
    if (tokens(section) <= chunkSize) {
      result.push(section);
      continue;
    }
    // Section is too big — split on sentences
    result.push(...splitOnSentences(section, chunkSize, chunkOverlap));
  }
  return result;
}

/**
 * Split a long string on sentence boundaries, packing sentences into
 * chunks until we hit the token budget. Adjacent chunks share `overlap`
 * tokens of context for better retrieval recall on queries that fall on
 * a chunk boundary.
 */
function splitOnSentences(text: string, maxTokens: number, overlapTokens: number): string[] {
  // Sentence-ish split: keep punctuation attached, trim whitespace
  const sentences = text.split(/(?<=[.!?])\s+|\n{2,}/).filter((s) => s.trim().length > 0);

  const chunks: string[] = [];
  let current = '';
  let currentTokens = 0;

  for (const sentence of sentences) {
    const sentTokens = tokens(sentence);
    if (currentTokens + sentTokens > maxTokens && current.length > 0) {
      chunks.push(current.trim());
      // Start the next chunk with the overlap tail of the previous one
      current = takeTail(current, overlapTokens);
      currentTokens = tokens(current);
    }
    current = current ? `${current} ${sentence}` : sentence;
    currentTokens += sentTokens;
  }

  if (current.trim().length > 0) {
    chunks.push(current.trim());
  }
  return chunks;
}

/** Return the last `overlapTokens` worth of characters from a string */
function takeTail(text: string, overlapTokens: number): string {
  const overlapChars = overlapTokens * 4;
  if (text.length <= overlapChars) return text;
  return text.slice(-overlapChars);
}
