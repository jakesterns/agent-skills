/**
 * catalog.ts — Types for the pre-built skills catalog
 *
 * The catalog is a JSON file generated at build time by scripts/build-catalog.ts.
 * It indexes SKILL.md files from GitHub, parsing frontmatter and enriching with
 * repo metadata. The GitHubCatalogAdapter reads this file and exposes it through
 * the standard MarketplaceAdapter interface.
 *
 * Two copies of the catalog may exist:
 *   1. Bundled: shipped inside the VS Code extension at extension/data/catalog.json
 *   2. Local:   refreshed by the user at ~/.agent-skills/catalog/catalog.json
 *
 * The adapter prefers the local copy (fresher) and falls back to the bundled one.
 */

import type { TrustTier } from './search/adapter.js';

// ============================================================
// Catalog entry (one per SKILL.md file discovered)
// ============================================================

export interface CatalogEntry {
  /** Unique key: "owner/repo/path-to-skill" */
  id: string;
  /** Skill name from frontmatter (kebab-case) */
  name: string;
  /** Human-readable display name */
  displayName: string;
  /** Description from frontmatter */
  description: string;

  // Source location
  /** Full GitHub clone URL */
  repo: string;
  /** Path within the repo to the SKILL.md directory */
  path: string;
  /** Default branch of the repo */
  ref: string;

  // GitHub metadata
  /** Star count */
  stars: number;
  /** GitHub org or user that owns the repo */
  owner: string;
  /** GitHub repo topics */
  topics: string[];
  /** SPDX license identifier or null */
  license: string | null;
  /** ISO date of last push */
  lastPush: string;

  // Parsed frontmatter
  /** Free-form tags from SKILL.md frontmatter */
  tags: string[];
  /** Category from frontmatter or auto-assigned */
  category: string;
  /** Semantic version */
  version: string;
  /** Supported agent providers */
  providers: string[];
  /** Author attribution */
  author: string;

  // Rich filter dimensions (computed at catalog-build time)
  /** Tools this skill relates to: ["dbt", "docker", "kubernetes"] */
  tools: string[];
  /** Target roles: ["backend-engineer", "devops", "data-scientist"] */
  roles: string[];
  /** What the skill does: ["code-review", "deployment", "testing"] */
  functionality: string[];
  /** Approach used: ["static-analysis", "llm-driven", "heuristic"] */
  methodology: string[];
  /** Interest areas: ["web3-crypto", "gaming", "finance-trading", "iot-hardware", etc.] */
  interests: string[];

  // Trust & vendor
  /** True if the repo owner is in the official vendors list */
  isVendorOfficial: boolean;
  /** Display name of the vendor (e.g. "dbt Labs") or null */
  vendorName: string | null;
  /** Trust tier for ranking */
  trustTier: TrustTier;
  /** Numeric trust score */
  trustScore: number;

  // Quality signals (computed at catalog-build time)
  /** User-facing quality badges for quick trust assessment */
  badges: QualityBadge[];

  /** ISO date when this entry was last indexed */
  indexedAt: string;
}

// ============================================================
// Quality badges — visual trust/quality indicators
// ============================================================

/**
 * Each badge has a type (used for icons/colors in the UI) and a label
 * (shown to the user). A single catalog entry can carry multiple badges,
 * e.g. a popular official vendor skill could have both "Official Company"
 * and "High Stars".
 */
export type QualityBadgeType =
  | 'official-company'      // Repo owner is in official-vendors.json
  | 'verified-developer'    // Individual developer with proven track record
  | 'verified-opensource'   // Permissive OSS license (MIT, Apache, BSD)
  | 'high-stars'            // ≥100 GitHub stars
  | 'trending'              // Pushed within last 7 days + growing star count
  | 'popular'               // ≥1000 GitHub stars
  | 'low-stars'             // <5 GitHub stars (caution signal)
  | 'stale'                 // Not pushed in >6 months (caution signal)
  | 'no-license'            // No OSS license detected (caution signal)
  | 'archived';             // Repo is archived (strong caution)

export interface QualityBadge {
  type: QualityBadgeType;
  label: string;
  /** Positive badges boost confidence, negative ones add caution */
  sentiment: 'positive' | 'neutral' | 'caution';
}

// ============================================================
// Catalog file (on-disk format)
// ============================================================

export interface SkillsCatalog {
  /** Schema version for forward compatibility */
  version: string;
  /** ISO date when the catalog was generated */
  generatedAt: string;
  /** Total number of entries */
  entryCount: number;
  /** All catalog entries */
  entries: CatalogEntry[];
}
