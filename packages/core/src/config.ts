/**
 * config.ts — Paths, constants, and marketplace.json loader
 *
 * Ports scripts/lib/config.sh. The library directory defaults to ~/.agent-skills/
 * (the new global storage model from Phase 4) but can be overridden via the
 * AGENT_SKILLS_HOME environment variable or by passing an explicit path to
 * resolveLibraryPaths().
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { MarketplacesConfigFile, ScanConfig, InstallConfig } from './types.js';

// ============================================================
// Library paths
// ============================================================

export interface LibraryPaths {
  /** Root of the agent-skills library directory */
  root: string;
  manifest: string; // skills.json
  marketplaceConfig: string; // marketplace.json
  skillfile: string; // Skillfile
  lockfile: string; // Skillfile.lock
  stateFile: string; // .skillfile-state.json
  skillsDir: string; // skills/
  referencesDir: string; // references/
  providersDir: string; // providers/
  scanRulesDir: string; // scripts/scan-rules/
  templatesDir: string; // scripts/templates/
  categorizationRules: string; // scripts/categorization-rules.json
  stagingDir: string; // OS temp dir for staging
  /** Phase 7: LanceDB vector index for semantic skill discovery */
  indexDir: string;
  /** Phase 9: Pre-built skills catalog directory */
  catalogDir: string;
  /** Phase 9: Catalog JSON file path */
  catalogFile: string;
}

/**
 * Resolve all library paths from a root directory.
 *
 * Resolution order:
 *   1. Explicit `root` argument
 *   2. AGENT_SKILLS_HOME environment variable
 *   3. ~/.agent-skills/ (global default for Phase 4)
 *
 * The Phase 4 design uses a global library at ~/.agent-skills/. The TypeScript
 * port writes to this location by default, but the legacy bash CLI continues to
 * write into the workspace directory unless explicitly configured otherwise.
 */
export function resolveLibraryPaths(root?: string): LibraryPaths {
  const resolved =
    root ??
    process.env.AGENT_SKILLS_HOME ??
    join(homedir(), '.agent-skills');

  const absolute = resolve(resolved);

  return {
    root: absolute,
    manifest: join(absolute, 'skills.json'),
    marketplaceConfig: join(absolute, 'marketplace.json'),
    skillfile: join(absolute, 'Skillfile'),
    lockfile: join(absolute, 'Skillfile.lock'),
    stateFile: join(absolute, '.skillfile-state.json'),
    skillsDir: join(absolute, 'skills'),
    referencesDir: join(absolute, 'references'),
    providersDir: join(absolute, 'providers'),
    scanRulesDir: join(absolute, 'scripts', 'scan-rules'),
    templatesDir: join(absolute, 'scripts', 'templates'),
    categorizationRules: join(absolute, 'scripts', 'categorization-rules.json'),
    stagingDir: join(tmpdir(), 'agent-skills-staging'),
    indexDir: join(absolute, 'index'),
    catalogDir: join(absolute, 'catalog'),
    catalogFile: join(absolute, 'catalog', 'catalog.json'),
  };
}

// ============================================================
// Marketplace config loader
// ============================================================

const DEFAULT_SCAN_CONFIG: ScanConfig = {
  min_github_stars: 2,
  block_shell_execution: true,
  block_network_calls: true,
  require_review_for_scripts: true,
};

const DEFAULT_INSTALL_CONFIG: InstallConfig = {
  default_version: '1.0.0',
  default_author: 'marketplace (external)',
};

const DEFAULT_RAG_CONFIG: import('./types.js').RagConfig = {
  enabled: true,
  default_model: 'auto',
  chunk_size: 512,
  chunk_overlap: 50,
  min_score: 0.3,
};

const DEFAULT_PROVIDERS = [
  'claude-code',
  'codex',
  'copilot',
  'openclaw',
  'hermes-agent',
];

/**
 * Load and parse marketplace.json from the library root.
 * Returns sensible defaults if the file is missing or partial.
 */
export function loadMarketplaceConfig(paths: LibraryPaths): MarketplacesConfigFile {
  if (!existsSync(paths.marketplaceConfig)) {
    return {
      marketplaces: {},
      providers: [...DEFAULT_PROVIDERS],
      scan: { ...DEFAULT_SCAN_CONFIG },
      install: { ...DEFAULT_INSTALL_CONFIG },
      rag: { ...DEFAULT_RAG_CONFIG },
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(paths.marketplaceConfig, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse ${paths.marketplaceConfig}: ${(err as Error).message}`);
  }

  if (typeof raw !== 'object' || raw === null) {
    throw new Error(`Invalid marketplace.json: expected object`);
  }

  const config = raw as Partial<MarketplacesConfigFile>;

  return {
    marketplaces: config.marketplaces ?? {},
    providers: config.providers ?? [...DEFAULT_PROVIDERS],
    scan: { ...DEFAULT_SCAN_CONFIG, ...config.scan },
    install: { ...DEFAULT_INSTALL_CONFIG, ...config.install },
    rag: { ...DEFAULT_RAG_CONFIG, ...config.rag },
  };
}

// ============================================================
// String / date helpers (port from config.sh)
// ============================================================

/** Convert kebab-case to Title Case (e.g. "code-review" → "Code Review") */
export function kebabToTitle(input: string): string {
  return input
    .split('-')
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/** Return current date as YYYY-MM-DD */
export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Validate kebab-case format (1-64 chars, lowercase letters/digits/hyphens, no leading/trailing/consecutive hyphens) */
export function isValidKebab(name: string): boolean {
  if (name.length === 0 || name.length > 64) return false;
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) && !name.includes('--');
}

/** Resolve an environment variable name dynamically (mirrors bash ${!VAR}) */
export function resolveEnvVar(name: string): string | undefined {
  return process.env[name];
}
