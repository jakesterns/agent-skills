/**
 * insights.ts - local-only usage metadata and Skill Doctor analysis.
 *
 * The store intentionally lives in VS Code global storage instead of the
 * shared skill library. It is private to this machine, opt-in by behavior
 * rather than telemetry, and never leaves disk.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { LibraryPaths, MetaSearchResult, SkillEntry } from '@agent-skills/core';
import { readManifest } from '@agent-skills/core';
import type { ExtensionState } from './state.js';

type InsightEventType = 'marketplace-search' | 'semantic-find' | 'install' | 'recommendation-open';

export interface InsightEvent {
  type: InsightEventType;
  at: string;
  queryHash?: string;
  queryPreview?: string;
  skillName?: string;
  marketplace?: string;
  resultCount?: number;
  source?: string;
}

export interface SkillHealthIssue {
  severity: 'info' | 'warn' | 'error';
  code: string;
  title: string;
  detail: string;
  skillName?: string;
  installPath?: string;
}

export interface SkillInsightRow {
  name: string;
  category: string;
  installPath: string;
  providerCount: number;
  tagCount: number;
  descriptionLength: number;
  installedAt?: string;
  marketplace?: string;
  issues: SkillHealthIssue[];
}

export interface InsightsSnapshot {
  generatedAt: string;
  totals: {
    skills: number;
    references: number;
    categories: number;
    localOnly: number;
    marketplaceInstalled: number;
    recentSearches: number;
    installsTracked: number;
    issues: number;
    warnings: number;
    errors: number;
  };
  topQueries: Array<{ queryPreview: string; count: number }>;
  recentEvents: InsightEvent[];
  skillRows: SkillInsightRow[];
  issues: SkillHealthIssue[];
}

const MAX_EVENTS = 500;

export async function recordInsightEvent(
  state: ExtensionState,
  event: Omit<InsightEvent, 'at'>,
): Promise<void> {
  const store = readStore(state);
  store.events.push({ ...event, at: new Date().toISOString() });
  if (store.events.length > MAX_EVENTS) {
    store.events = store.events.slice(store.events.length - MAX_EVENTS);
  }
  writeStore(state, store);
}

export function buildInsightsSnapshot(state: ExtensionState): InsightsSnapshot {
  const store = readStore(state);
  const manifest = readManifest(state.paths.manifest);
  const rows = manifest.skills.map((skill) => analyzeSkill(state.paths, skill));
  const issues = rows.flatMap((row) => row.issues);

  issues.push(...findDuplicateIssues(manifest.skills));

  const recentSearches = store.events.filter(
    (event) => event.type === 'marketplace-search' || event.type === 'semantic-find',
  );

  const topQueryCounts = new Map<string, number>();
  for (const event of recentSearches) {
    if (!event.queryPreview) continue;
    topQueryCounts.set(event.queryPreview, (topQueryCounts.get(event.queryPreview) ?? 0) + 1);
  }

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      skills: manifest.skills.length,
      references: manifest.references.length,
      categories: manifest.categories.length,
      localOnly: manifest.skills.filter((skill) => !skill.source).length,
      marketplaceInstalled: manifest.skills.filter((skill) => !!skill.source).length,
      recentSearches: recentSearches.length,
      installsTracked: store.events.filter((event) => event.type === 'install').length,
      issues: issues.length,
      warnings: issues.filter((issue) => issue.severity === 'warn').length,
      errors: issues.filter((issue) => issue.severity === 'error').length,
    },
    topQueries: [...topQueryCounts.entries()]
      .map(([queryPreview, count]) => ({ queryPreview, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    recentEvents: store.events.slice(-20).reverse(),
    skillRows: rows,
    issues,
  };
}

export function summarizeResultForInstall(result: MetaSearchResult): Pick<InsightEvent, 'skillName' | 'marketplace' | 'source'> {
  return {
    skillName: result.name,
    marketplace: result.marketplace,
    source: result.repo ?? result.id,
  };
}

function analyzeSkill(paths: LibraryPaths, skill: SkillEntry): SkillInsightRow {
  const issues: SkillHealthIssue[] = [];
  const descriptionLength = skill.description.trim().length;
  const skillFile = join(paths.root, skill.install_path, 'skill.md');
  const fallbackSkillFile = join(paths.root, skill.install_path, 'SKILL.md');
  const hasSkillFile = existsSync(skillFile) || existsSync(fallbackSkillFile);

  if (!hasSkillFile) {
    issues.push(issue('error', 'missing-file', 'Missing skill file', 'No skill.md or SKILL.md exists at the registered install path.', skill));
  }
  if (descriptionLength < 60) {
    issues.push(issue('warn', 'short-description', 'Short description', 'Descriptions under 60 characters are harder to search and evaluate.', skill));
  }
  if (skill.tags.length < 2) {
    issues.push(issue('warn', 'few-tags', 'Few tags', 'Add tags for tools, tasks, and roles to improve filtering and recommendations.', skill));
  }
  if (skill.providers.length === 0) {
    issues.push(issue('warn', 'no-providers', 'No provider metadata', 'Provider metadata helps users understand compatibility.', skill));
  }
  if (!skill.source) {
    issues.push(issue('info', 'local-only', 'Local-only skill', 'This skill has no upstream source, so update checks cannot track it.', skill));
  } else if (skill.source.installed_at) {
    const installedAt = Date.parse(skill.source.installed_at);
    if (Number.isFinite(installedAt)) {
      const ageDays = (Date.now() - installedAt) / (1000 * 60 * 60 * 24);
      if (ageDays > 90) {
        issues.push(issue('warn', 'old-install', 'Installed more than 90 days ago', 'Check for updates or rescan this skill before relying on it.', skill));
      }
    }
  }

  try {
    const stat = existsSync(skillFile) ? statSync(skillFile) : existsSync(fallbackSkillFile) ? statSync(fallbackSkillFile) : null;
    if (stat && stat.size > 150_000) {
      issues.push(issue('warn', 'large-skill', 'Large skill file', 'Very large skills may be hard for agents to load and follow consistently.', skill));
    }
  } catch {
    // Missing-file issue above is enough.
  }

  return {
    name: skill.name,
    category: skill.category,
    installPath: skill.install_path,
    providerCount: skill.providers.length,
    tagCount: skill.tags.length,
    descriptionLength,
    installedAt: skill.source?.installed_at,
    marketplace: skill.source?.marketplace,
    issues,
  };
}

function findDuplicateIssues(skills: SkillEntry[]): SkillHealthIssue[] {
  const byName = new Map<string, SkillEntry[]>();
  for (const skill of skills) {
    const key = skill.name.toLowerCase();
    const bucket = byName.get(key) ?? [];
    bucket.push(skill);
    byName.set(key, bucket);
  }

  const issues: SkillHealthIssue[] = [];
  for (const [name, bucket] of byName) {
    if (bucket.length <= 1) continue;
    issues.push({
      severity: 'warn',
      code: 'duplicate-name',
      title: `Duplicate skill name: ${name}`,
      detail: `Found ${bucket.length} installed skills with this name across categories/subcategories.`,
      skillName: name,
    });
  }
  return issues;
}

function issue(
  severity: SkillHealthIssue['severity'],
  code: string,
  title: string,
  detail: string,
  skill: SkillEntry,
): SkillHealthIssue {
  return {
    severity,
    code,
    title,
    detail,
    skillName: skill.name,
    installPath: skill.install_path,
  };
}

interface InsightStore {
  version: 1;
  events: InsightEvent[];
}

function readStore(state: ExtensionState): InsightStore {
  const path = storePath(state);
  if (!existsSync(path)) return { version: 1, events: [] };

  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<InsightStore>;
    return {
      version: 1,
      events: parsed.events ?? [],
    };
  } catch {
    return { version: 1, events: [] };
  }
}

function writeStore(state: ExtensionState, store: InsightStore): void {
  const path = storePath(state);
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(store, null, 2) + '\n', 'utf8');
}

function storePath(state: ExtensionState): string {
  return join(state.globalStorageUri.fsPath, 'insights.json');
}

export function queryMetadata(query: string): Pick<InsightEvent, 'queryHash' | 'queryPreview'> {
  const normalized = query.trim().replace(/\s+/g, ' ');
  if (!normalized) return {};
  return {
    queryHash: createHash('sha256').update(normalized.toLowerCase()).digest('hex').slice(0, 16),
    queryPreview: normalized.length > 80 ? `${normalized.slice(0, 79)}...` : normalized,
  };
}
