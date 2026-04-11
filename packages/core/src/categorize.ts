/**
 * categorize.ts — Auto-categorization engine
 *
 * Ports scripts/lib/categorize.sh. Scans a skill or reference's frontmatter
 * tags, name, description, and body for keyword matches against rules in
 * scripts/categorization-rules.json. The top-scoring subcategory wins if
 * its margin over the runner-up is >= scoring.min_margin (default 2).
 *
 * The algorithm is **deterministic and explainable** — no LLM calls.
 * The `explainCategorization` function returns the full score table for
 * the UI's "explain" mode.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import type { LibraryPaths } from './config.js';
import { splitFrontmatter } from './transform.js';
import type {
  CategorizationResult,
  CategorizationRules,
  CategorizationScore,
  SubcategoryRule,
} from './types.js';

// ============================================================
// Rule loading
// ============================================================

let cachedRules: CategorizationRules | null = null;
let cachedRulesPath: string | null = null;

export function loadCategorizationRules(paths: LibraryPaths): CategorizationRules | null {
  if (cachedRulesPath === paths.categorizationRules && cachedRules !== null) {
    return cachedRules;
  }

  if (!existsSync(paths.categorizationRules)) {
    return null;
  }

  try {
    const raw = JSON.parse(readFileSync(paths.categorizationRules, 'utf8'));
    cachedRules = raw as CategorizationRules;
    cachedRulesPath = paths.categorizationRules;
    return cachedRules;
  } catch {
    return null;
  }
}

/** Reset the rules cache (useful for tests and the VS Code extension's reload command) */
export function resetCategorizationCache(): void {
  cachedRules = null;
  cachedRulesPath = null;
}

// ============================================================
// Scoring helpers
// ============================================================

function countKeywordHits(haystack: string, keywords: string[] | undefined): number {
  if (!keywords || keywords.length === 0 || haystack.length === 0) return 0;
  const lower = haystack.toLowerCase();
  let count = 0;
  for (const kw of keywords) {
    if (lower.includes(kw.toLowerCase())) {
      count++;
    }
  }
  return count;
}

interface ScannableContent {
  name: string;
  tags: string;
  description: string;
  body: string;
}

function extractScannableFromSkillFile(filePath: string): ScannableContent {
  const content = readFileSync(filePath, 'utf8');
  const { frontmatter, body } = splitFrontmatter(content);

  let fm: Record<string, unknown> = {};
  try {
    const parsed = parseYaml(frontmatter);
    if (parsed && typeof parsed === 'object') {
      fm = parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore parse errors — categorization is best-effort
  }

  const name = typeof fm.name === 'string' ? fm.name.toLowerCase() : '';
  const description =
    typeof fm.description === 'string' ? fm.description.toLowerCase() : '';

  let tagsString = '';
  if (Array.isArray(fm.tags)) {
    tagsString = fm.tags
      .filter((t): t is string => typeof t === 'string')
      .join(' ')
      .toLowerCase();
  }

  // Limit body to first ~4KB for performance
  const bodySlice = body.substring(0, 4000).toLowerCase();

  return { name, tags: tagsString, description, body: bodySlice };
}

function extractScannableFromReferenceFile(filePath: string): ScannableContent {
  const content = readFileSync(filePath, 'utf8').toLowerCase();
  // References don't have rich frontmatter — just look at name and body
  return {
    name: filePath.toLowerCase(),
    tags: '',
    description: '',
    body: content.substring(0, 4000),
  };
}

// ============================================================
// Core scoring algorithm
// ============================================================

function scoreSubcategories(
  rules: CategorizationRules,
  subcategoryMap: Record<string, SubcategoryRule>,
  content: ScannableContent,
): CategorizationScore[] {
  const { weight_tags, weight_name, weight_desc, weight_content } = rules.scoring;

  const scores: CategorizationScore[] = [];

  for (const [subcatName, rule] of Object.entries(subcategoryMap)) {
    const tagHits = countKeywordHits(content.tags, rule.tags);
    const nameHits = countKeywordHits(content.name, rule.name);
    const descHits = countKeywordHits(content.description, rule.desc);
    const contentHits = countKeywordHits(content.body, rule.content);

    const score =
      tagHits * weight_tags +
      nameHits * weight_name +
      descHits * weight_desc +
      contentHits * weight_content;

    scores.push({
      subcategory: subcatName,
      score,
      hits: { tags: tagHits, name: nameHits, desc: descHits, content: contentHits },
    });
  }

  // Sort descending by score
  scores.sort((a, b) => b.score - a.score);

  return scores;
}

function pickWinner(
  rules: CategorizationRules,
  scores: CategorizationScore[],
): CategorizationResult {
  if (scores.length === 0) {
    return {
      subcategory: '',
      scores,
      topScore: 0,
      margin: 0,
      reason: 'no-rules',
    };
  }

  const topScore = scores[0]!.score;
  const secondScore = scores[1]?.score ?? 0;
  const margin = topScore - secondScore;
  const minMargin = rules.scoring.min_margin;

  if (topScore === 0) {
    return { subcategory: '', scores, topScore, margin, reason: 'no-matches' };
  }

  if (margin < minMargin) {
    return { subcategory: '', scores, topScore, margin, reason: 'ambiguous' };
  }

  return {
    subcategory: scores[0]!.subcategory,
    scores,
    topScore,
    margin,
    reason: 'winner',
  };
}

// ============================================================
// Public API
// ============================================================

/**
 * Categorize a staged skill into a subcategory.
 * Returns a CategorizationResult; the empty subcategory string means
 * "install flat" (no nesting under a subcategory directory).
 */
export function categorizeSkill(
  paths: LibraryPaths,
  stagedDir: string,
  category: string,
): CategorizationResult {
  const rules = loadCategorizationRules(paths);
  if (!rules) {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  const categoryRules = rules.categories[category];
  if (!categoryRules || !categoryRules.subcategories) {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  // Locate skill file
  let skillFile = '';
  if (existsSync(join(stagedDir, 'skill.md'))) {
    skillFile = join(stagedDir, 'skill.md');
  } else if (existsSync(join(stagedDir, 'SKILL.md'))) {
    skillFile = join(stagedDir, 'SKILL.md');
  } else {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  const content = extractScannableFromSkillFile(skillFile);
  const scores = scoreSubcategories(rules, categoryRules.subcategories, content);
  return pickWinner(rules, scores);
}

/**
 * Categorize a staged reference into a subtopic.
 * Same algorithm as categorizeSkill but uses .topics rules.
 */
export function categorizeReference(
  paths: LibraryPaths,
  stagedFile: string,
  topic: string,
): CategorizationResult {
  const rules = loadCategorizationRules(paths);
  if (!rules) {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  const topicRules = rules.topics[topic];
  if (!topicRules || !topicRules.subtopics) {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  if (!existsSync(stagedFile)) {
    return { subcategory: '', scores: [], topScore: 0, margin: 0, reason: 'no-rules' };
  }

  const content = extractScannableFromReferenceFile(stagedFile);
  const scores = scoreSubcategories(rules, topicRules.subtopics, content);
  return pickWinner(rules, scores);
}

/**
 * Format a categorization result as a human-readable score table.
 * Used by the CLI's `--explain-category` flag and the extension's
 * "Explain Categorization" panel.
 */
export function formatCategorizationExplanation(
  result: CategorizationResult,
  category: string,
): string {
  const lines: string[] = [];
  lines.push(`Categorization Analysis (category: ${category})`);
  lines.push('');

  if (result.scores.length === 0) {
    lines.push('  No rules defined for this category.');
    return lines.join('\n');
  }

  for (const score of result.scores) {
    const { tags, name, desc, content } = score.hits;
    lines.push(
      `  ${score.subcategory.padEnd(15)} score=${score.score
        .toString()
        .padEnd(3)}  (tags=${tags} name=${name} desc=${desc} content=${content})`,
    );
  }

  lines.push('');
  switch (result.reason) {
    case 'no-matches':
      lines.push('  Result: No keyword matches — flat install (no subcategory)');
      break;
    case 'ambiguous':
      lines.push(
        `  Result: Top score ${result.topScore}, margin ${result.margin} below minimum — flat install (ambiguous)`,
      );
      break;
    case 'winner':
      lines.push(
        `  Result: ${result.subcategory} (score ${result.topScore}, margin ${result.margin})`,
      );
      break;
    case 'no-rules':
      lines.push('  Result: No rules available');
      break;
  }

  return lines.join('\n');
}
