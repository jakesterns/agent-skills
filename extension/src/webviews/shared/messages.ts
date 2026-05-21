/**
 * messages.ts — Webview ↔ extension message protocol types
 *
 * Each webview defines its own discriminated unions of inbound and outbound
 * messages. The base protocol is just the shape of the message envelope:
 * a `type` discriminator string and an arbitrary payload. Specific webviews
 * extend the union types below.
 *
 * The protocol is intentionally type-only — both the extension host and the
 * React UIs import these types but the runtime communication is just JSON
 * via vscode's postMessage / onDidReceiveMessage APIs.
 */

import type {
  CategorizationResult,
  InstallResult,
  MetaSearchReport,
  MetaSearchResult,
  ProvenanceReport,
  ScanReport,
  SkillCategory,
} from '@agent-skills/core';

// ============================================================
// Welcome / onboarding webview
// ============================================================

export interface BridgeStatusRow {
  id: string;
  label: string;
  status: 'configured' | 'available' | 'missing' | 'stale' | 'error';
  detail: string;
  configPath?: string;
}

export interface WorkspaceSignal {
  id: string;
  label: string;
  reason: string;
  query: string;
}

export interface RecommendationGroup {
  id: string;
  title: string;
  reason: string;
  query: string;
  results: MetaSearchResult[];
}

export type WelcomeToExt =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'repairBridges' }
  | { type: 'openMarketplace'; query?: string }
  | { type: 'openSettings' }
  | { type: 'openSkillfile' }
  | { type: 'openDetail'; result: MetaSearchResult }
  | { type: 'install'; result: MetaSearchResult; category: string };

export type ExtToWelcome =
  | {
      type: 'init';
      libraryRoot: string;
      isFirstRun: boolean;
      bridgeStatuses: BridgeStatusRow[];
      workspaceSignals: WorkspaceSignal[];
      recommendations: RecommendationGroup[];
    }
  | { type: 'loading'; message: string }
  | { type: 'error'; message: string };

// ============================================================
// Marketplace search webview
// ============================================================

/** Active search filters from the FilterPanel */
export interface SearchFilters {
  tools?: string[];
  roles?: string[];
  functionality?: string[];
  methodology?: string[];
  interests?: string[];
  vendorOnly?: boolean;
  vendor?: string;
  badges?: string[];
  excludeBadges?: string[];
  sortBy?: string;
}

/** Available filter options (populated from catalog) */
export interface FilterOptions {
  tools: string[];
  roles: string[];
  functionality: string[];
  methodology: string[];
  interests: string[];
  vendors: string[];
  badges: string[];
  sortOptions: ReadonlyArray<{ key: string; label: string }>;
  totalEntries: number;
  vendorEntries: number;
}

/** Messages the marketplace UI sends to the extension host */
export type MarketplaceToExt =
  | { type: 'ready' }
  | { type: 'search'; query: string; filters?: SearchFilters }
  | { type: 'refreshAll' }
  | { type: 'openSkillDetail'; result: MetaSearchResult }
  | { type: 'install'; result: MetaSearchResult; category: string };

/** Messages the extension host sends to the marketplace UI */
export type ExtToMarketplace =
  | {
      type: 'init';
      cache: MetaSearchReport | null;
      categories: SkillCategory[];
      enabledMarketplaces: string[];
      filterOptions: FilterOptions | null;
    }
  | { type: 'searchStart'; query: string }
  | { type: 'searchResults'; report: MetaSearchReport }
  | { type: 'searchError'; error: string };

// ============================================================
// Skill detail webview
// ============================================================

export type SkillDetailToExt =
  | { type: 'ready' }
  | { type: 'scan' }
  | { type: 'install'; category: string; subcategory?: string; providers: string[]; force?: boolean }
  | { type: 'cancel' };

export type ExtToSkillDetail =
  | {
      type: 'init';
      result: MetaSearchResult;
      categories: SkillCategory[];
      defaultProviders: string[];
    }
  | { type: 'scanStarted' }
  | { type: 'scanComplete'; scanReport: ScanReport; provenanceReport: ProvenanceReport }
  | { type: 'installStarted' }
  | { type: 'installProgress'; message: string; percent: number }
  | { type: 'installComplete'; result: InstallResult }
  | { type: 'categorizationPreview'; result: CategorizationResult };

// ============================================================
// Scan report webview
// ============================================================

export type ScanReportToExt = { type: 'ready' } | { type: 'close' };

export type ExtToScanReport = {
  type: 'init';
  scanReport: ScanReport;
  provenanceReport: ProvenanceReport;
  skillName: string;
  source: string;
};

// ============================================================
// Find webview (Phase 7 RAG)
// ============================================================

/**
 * One result row served to the find UI. This is the SearchResult shape
 * from @agent-skills/rag, but the messages module avoids importing the
 * rag package directly to keep the type-only message file lightweight.
 */
export interface FindResultRow {
  type: 'skill' | 'reference';
  name: string;
  category: string;
  subcategory: string;
  installPath: string;
  score: number;
  matchedChunk: string;
}

/** Snapshot of the RAG runtime status used by the empty-state UI */
export interface FindRuntimeStatus {
  /** True if the runtime native packages are installed and the index is ready */
  ready: boolean;
  /** Total chunk count in the index, undefined if the runtime isn't ready */
  chunkCount?: number;
  /** Embedding model id currently active */
  embeddingModel?: string;
  /** Free-form reason the runtime isn't usable */
  reason?: string;
}

export type FindToExt =
  | { type: 'ready' }
  | { type: 'search'; query: string; limit: number; typeFilter: 'skill' | 'reference' | 'any' }
  | { type: 'reindex' }
  | { type: 'installRuntime' }
  | { type: 'openSkill'; installPath: string }
  | { type: 'copyPath'; installPath: string };

export type ExtToFind =
  | { type: 'init'; status: FindRuntimeStatus }
  | { type: 'searchStart' }
  | { type: 'searchResults'; results: FindResultRow[]; query: string }
  | { type: 'searchError'; error: string }
  | { type: 'reindexStart' }
  | { type: 'reindexComplete'; indexed: number; failed: number }
  | { type: 'reindexError'; error: string }
  | { type: 'runtimeStatus'; status: FindRuntimeStatus };

// ============================================================
// Settings webview (Phase 6.3)
// ============================================================

export interface SecretStatus {
  key: string;
  label: string;
  description: string;
  isSet: boolean;
  isUrl?: boolean;
  group: 'github' | 'embedding' | 'enterprise' | 'local' | 'marketplace';
}

export type SettingsToExt =
  | { type: 'ready' }
  | { type: 'setSecret'; key: string; value: string }
  | { type: 'clearSecret'; key: string }
  | { type: 'signInGitHub' }
  | { type: 'signOutGitHub' }
  | { type: 'refreshStatus' };

export type ExtToSettings =
  | { type: 'init'; secrets: SecretStatus[]; githubSignedIn: boolean; libraryRoot: string }
  | { type: 'updated'; secrets: SecretStatus[]; githubSignedIn: boolean }
  | { type: 'error'; message: string };

// ============================================================
// Skillfile editor webview (Phase 6.4)
// ============================================================

export interface SkillfileRow {
  type: 'skill' | 'reference';
  source: string;
  flags: string;
  name: string;
  status: 'OK' | 'PEND' | 'FAIL' | 'DRIFT' | 'SKIP';
  category: string;
  installPath: string;
}

export type SkillfileEditorToExt =
  | { type: 'ready' }
  | { type: 'addEntry'; source: string; flags: string }
  | { type: 'removeEntry'; name: string }
  | { type: 'restore'; names?: string[] }
  | { type: 'openSkillfile' };

export type ExtToSkillfileEditor =
  | { type: 'init'; rows: SkillfileRow[]; totals: { ok: number; pending: number; failed: number; drift: number } }
  | { type: 'updated'; rows: SkillfileRow[]; totals: { ok: number; pending: number; failed: number; drift: number } }
  | { type: 'restoreProgress'; name: string; status: 'installing' | 'success' | 'failed'; error?: string }
  | { type: 'error'; message: string };

// ============================================================
// Updates webview
// ============================================================

export interface UpdateRow {
  name: string;
  status: string;
  message: string;
  repo: string | null;
  installPath: string;
  isLocallyModified: boolean;
}

export interface UpdateSummary {
  totalInstalled: number;
  updatesAvailable: number;
  locallyModified: number;
  conflicts: number;
  upToDate: number;
  localOnly: number;
  checkFailed: number;
}

export type UpdatesToExt =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'updateAllSafe' }
  | { type: 'openSkill'; installPath: string };

export type ExtToUpdates =
  | { type: 'loading'; message: string }
  | { type: 'init'; summary: UpdateSummary; rows: UpdateRow[] }
  | { type: 'updateProgress'; name: string; status: 'updating' | 'success' | 'failed'; error?: string }
  | { type: 'error'; message: string };

// ============================================================
// Insights / Skill Doctor webview
// ============================================================

export interface InsightIssueRow {
  severity: 'info' | 'warn' | 'error';
  code: string;
  title: string;
  detail: string;
  skillName?: string;
  installPath?: string;
}

export interface InsightSkillRow {
  name: string;
  category: string;
  installPath: string;
  providerCount: number;
  tagCount: number;
  descriptionLength: number;
  installedAt?: string;
  marketplace?: string;
  issues: InsightIssueRow[];
}

export interface InsightsUiSnapshot {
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
  recentEvents: Array<{
    type: string;
    at: string;
    queryPreview?: string;
    skillName?: string;
    marketplace?: string;
    resultCount?: number;
    source?: string;
  }>;
  skillRows: InsightSkillRow[];
  issues: InsightIssueRow[];
}

export type InsightsToExt =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'openSkill'; installPath: string };

export type ExtToInsights =
  | { type: 'init'; snapshot: InsightsUiSnapshot }
  | { type: 'error'; message: string };
