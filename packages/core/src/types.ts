/**
 * Shared TypeScript types for the agent-skills core library.
 *
 * Mirrors the JSON shapes used by skills.json, marketplace.json, Skillfile.lock,
 * and the on-disk skill.md frontmatter so that the bash CLI and TypeScript CLI
 * can be used interchangeably against the same library directory.
 */

// ============================================================
// Manifest (skills.json)
// ============================================================

export interface SkillCategory {
  name: string;
  display_name: string;
  description: string;
}

export interface SkillSource {
  marketplace: string;
  repo: string;
  ref: string;
  original_path: string;
  installed_at: string; // ISO date YYYY-MM-DD
  scan_result: 'pass' | 'warn' | 'fail';
  /** Exact commit SHA at install time (for update detection) */
  installed_sha?: string;
  /** SHA-256 hash of the skill.md content at install time (for local edit detection) */
  content_hash?: string;
}

export interface SkillEntry {
  name: string;
  display_name: string;
  description: string;
  category: string;
  subcategory: string | null;
  path: string; // relative to repo root, e.g. "skills/code-quality/code-review/skill.md"
  install_path: string; // relative dir, e.g. "skills/code-quality/code-review/"
  version: string;
  tags: string[];
  providers: string[];
  provider_adaptations: string[];
  source?: SkillSource;
}

export interface ReferenceSource {
  url: string;
  ref: string;
  installed_at: string;
  sha256: string;
}

export interface ReferenceEntry {
  name: string;
  topic: string;
  subtopic: string | null;
  install_path: string;
  source: ReferenceSource;
}

export interface SkillsManifest {
  $schema?: string;
  version: string;
  categories: SkillCategory[];
  skills: SkillEntry[];
  references: ReferenceEntry[];
}

// ============================================================
// Marketplace configuration (marketplace.json)
// ============================================================

export interface MarketplaceConfig {
  api_base?: string;
  search_endpoint?: string;
  ai_search_endpoint?: string;
  auth_env_var?: string;
  /** Optional override for marketplaces that don't fit the SkillsMP shape */
  type?: 'rest-api' | 'github-scrape' | 'vercel-registry';
}

export interface ScanConfig {
  min_github_stars: number;
  block_shell_execution: boolean;
  block_network_calls: boolean;
  require_review_for_scripts: boolean;
}

export interface InstallConfig {
  default_version: string;
  default_author: string;
}

/**
 * RAG retrieval engine configuration (Phase 7).
 * Lives under the optional `rag` field of MarketplacesConfigFile so the
 * existing codepaths that don't touch retrieval are unaffected.
 */
export interface RagConfig {
  /** Master switch — set false to disable indexing entirely */
  enabled: boolean;
  /** Force a specific tier; "auto" picks the best available */
  default_model: 'auto' | 'local' | 'openai' | 'voyage';
  /** Soft max tokens per chunk */
  chunk_size: number;
  /** Token overlap between adjacent chunks of the same section */
  chunk_overlap: number;
  /** Drop search results below this cosine similarity */
  min_score: number;
}

export interface MarketplacesConfigFile {
  marketplaces: Record<string, MarketplaceConfig>;
  providers: string[];
  scan: ScanConfig;
  install: InstallConfig;
  /** Optional Phase 7 retrieval config */
  rag?: RagConfig;
}

// ============================================================
// Skill frontmatter (skill.md and SKILL.md)
// ============================================================

/** Repo-native frontmatter format (skill.md) */
export interface RepoFrontmatter {
  name: string;
  display_name: string;
  description: string;
  category: string;
  subcategory?: string | null;
  version: string;
  tags: string[];
  providers: string[];
  author?: string;
}

/** Upstream Agent Skills spec format (SKILL.md) */
export interface UpstreamFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, unknown>;
  'allowed-tools'?: string;
  // Some upstream skills add custom fields
  risk?: string;
  source?: string;
}

// ============================================================
// Search results
// ============================================================

export interface SearchResult {
  /** Unique identifier within the source marketplace */
  id: string;
  name: string;
  description: string;
  /** Source marketplace identifier */
  marketplace: string;
  /** GitHub repo URL or null if marketplace doesn't expose this */
  repo?: string;
  /** Path to the skill within the source repo */
  path?: string;
  /** Git ref (tag, branch, or sha) */
  ref?: string;
  stars?: number;
  tags?: string[];
  category?: string;
  /** Higher = better. Used by meta orchestrator for ranking. */
  trustScore?: number;
  /** Original raw response from the marketplace, for debugging */
  raw?: unknown;

  // ── Rich filter dimensions (Phase 9) ──────────────────────

  /** Tools this skill relates to (e.g. "dbt", "docker", "kubernetes") */
  tools?: string[];
  /** Target roles (e.g. "backend-engineer", "devops", "data-scientist") */
  roles?: string[];
  /** What the skill does (e.g. "code-review", "deployment", "testing") */
  functionality?: string[];
  /** Approach used (e.g. "static-analysis", "llm-driven") */
  methodology?: string[];
  /** Interest areas (e.g. "web3-crypto", "gaming", "finance-trading") */
  interests?: string[];
  /** True if the repo owner is in the official vendors list */
  isVendorOfficial?: boolean;
  /** Display name of the vendor (e.g. "dbt Labs") or null */
  vendorName?: string | null;
  /** GitHub org or user that owns the repo */
  owner?: string;
  /** ISO date of last push */
  lastPush?: string;
  /** Quality badges for trust assessment (Phase 9) */
  badges?: import('./catalog.js').QualityBadge[];
}

// ============================================================
// Scan results
// ============================================================

export type ScanSeverity = 'PASS' | 'WARN' | 'FAIL';

export interface ScanFinding {
  severity: 'WARN' | 'FAIL';
  category: string;
  description: string;
  file: string;
  pattern?: string;
}

export interface ScanReport {
  result: ScanSeverity;
  frontmatterOk: boolean;
  frontmatterErrors: string[];
  findings: ScanFinding[];
  scriptCount: number;
  scriptFiles: string[];
}

export interface ProvenanceReport {
  result: 'PASS' | 'WARN' | 'FAIL';
  ownerRepo?: string;
  isPrivate?: boolean;
  stars?: number;
  pushedAt?: string;
  monthsAgo?: number;
  license?: string;
  warnings: string[];
}

// ============================================================
// Categorization
// ============================================================

export interface SubcategoryRule {
  tags?: string[];
  name?: string[];
  desc?: string[];
  content?: string[];
}

export interface CategoryRules {
  subcategories: Record<string, SubcategoryRule>;
}

export interface TopicRules {
  subtopics: Record<string, SubcategoryRule>;
}

export interface CategorizationRules {
  version: string;
  scoring: {
    weight_tags: number;
    weight_name: number;
    weight_desc: number;
    weight_content: number;
    min_margin: number;
  };
  categories: Record<string, CategoryRules>;
  topics: Record<string, TopicRules>;
}

export interface CategorizationScore {
  subcategory: string;
  score: number;
  hits: {
    tags: number;
    name: number;
    desc: number;
    content: number;
  };
}

export interface CategorizationResult {
  /** Empty string means flat install (no subcategory) */
  subcategory: string;
  scores: CategorizationScore[];
  topScore: number;
  margin: number;
  reason: 'winner' | 'no-matches' | 'ambiguous' | 'no-rules';
}

// ============================================================
// Skillfile (declarative manifest)
// ============================================================

export type SkillfileEntryType = 'skill' | 'reference';

export interface SkillfileEntry {
  type: SkillfileEntryType;
  source: string;
  flags: string;
  /** Parsed flag map for convenience */
  parsedFlags: Record<string, string>;
}

export interface SkillfileLockEntry {
  type: SkillfileEntryType;
  name: string;
  source: string;
  ref: string;
  sha: string;
  scanResult: string;
  installedAt: string;
  category: string; // or topic for references
  subcategory: string; // or subtopic for references
  installPath: string;
}

// ============================================================
// State file (.skillfile-state.json)
// ============================================================

export interface SkillfileStateEntry {
  status: 'ok' | 'failed';
  error?: string;
  last_attempt: string; // ISO 8601
}

export interface SkillfileState {
  last_run: string;
  entries: Record<string, SkillfileStateEntry>;
}

// ============================================================
// Pipeline (install orchestration)
// ============================================================

export interface InstallOptions {
  category: string;
  subcategory?: string;
  noAutoSubcategory?: boolean;
  explainCategory?: boolean;
  providers?: string[];
  ref?: string;
  force?: boolean;
  skipLink?: boolean;
  createCategory?: boolean;
  noSkillfile?: boolean;
}

export interface InstallSource {
  /** Where the skill came from */
  type: 'github-url' | 'plugin' | 'search-result' | 'local';
  repoUrl?: string;
  skillPath?: string;
  ref?: string;
  marketplace?: string;
  pluginId?: string;
}

export interface InstallResult {
  success: boolean;
  skillName?: string;
  installPath?: string;
  scanReport?: ScanReport;
  provenanceReport?: ProvenanceReport;
  categorizationResult?: CategorizationResult;
  error?: string;
}

// ============================================================
// Status reporting
// ============================================================

export type EntryStatus = 'OK' | 'PEND' | 'FAIL' | 'DRIFT' | 'SKIP';

export interface StatusRow {
  type: SkillfileEntryType;
  name: string;
  category: string;
  subcategory: string;
  installPath: string;
  status: EntryStatus;
  errorMessage?: string;
}

export interface StatusReport {
  rows: StatusRow[];
  totals: {
    total: number;
    ok: number;
    pending: number;
    failed: number;
    drift: number;
  };
}
