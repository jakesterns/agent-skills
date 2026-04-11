/**
 * pipeline.ts — End-to-end install orchestrator
 *
 * Wires together the six stages of an install:
 *
 *   1. Fetch        → fetch.ts
 *   2. Scan         → scan.ts (frontmatter + content + provenance)
 *   3. Transform    → transform.ts
 *   4. Categorize   → categorize.ts
 *   5. Install      → install.ts
 *   6. Link providers → linkProviders.ts
 *
 * The orchestrator is the seam where the GUI (VS Code extension) and the CLI
 * meet. Both call `runInstallPipeline` and get back an `InstallResult` that
 * either reports success or carries the failure stage so the UI can show
 * actionable feedback.
 *
 * Progress reporting is plugged in via the optional `onProgress` callback so
 * the VS Code extension can drive a withProgress notification while the bash
 * CLI just logs to stdout.
 */

import { join } from 'node:path';
import type { LibraryPaths } from './config.js';
import { loadMarketplaceConfig } from './config.js';
import {
  cleanupStaging,
  extractSkillFromPluginDir,
  fetchSkillFromGithub,
  parseGithubUrl,
  parsePluginId,
} from './fetch.js';
import { scanProvenance, scanSkill } from './scan.js';
import { transformSkill } from './transform.js';
import { categorizeSkill } from './categorize.js';
import { installSkill } from './install.js';
import { linkProviders } from './linkProviders.js';
import { hashFileContent } from './updates.js';
import { addToSkillfile } from './skillfile.js';
import type { MetaOrchestrator } from './search/meta.js';
import type {
  InstallOptions,
  InstallResult,
  InstallSource,
  ProvenanceReport,
  ScanReport,
} from './types.js';

// ============================================================
// Progress events (used by GUI for notifications)
// ============================================================

export type PipelineStage =
  | 'resolve'
  | 'fetch'
  | 'scan'
  | 'provenance'
  | 'transform'
  | 'categorize'
  | 'install'
  | 'link-providers'
  | 'record-skillfile'
  | 'done';

export interface ProgressEvent {
  stage: PipelineStage;
  message: string;
  /** Percent complete (0-100) — coarse, stage-based */
  percent: number;
}

export type ProgressCallback = (event: ProgressEvent) => void;

// ============================================================
// Public API
// ============================================================

/**
 * Minimal RagIndex interface — kept here so packages/core can stay agnostic
 * about @agent-skills/rag while still accepting an indexer instance via
 * dependency injection. This shape is intentionally wide (`unknown`) so
 * the real RagIndex from @agent-skills/rag (which expects SkillEntry) is
 * assignable without forcing core to import the rag package.
 *
 * The pipeline calls `ragIndex.indexSkill(skill, content)` with a partial
 * SkillEntry. The concrete RagIndex implementation knows how to handle it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type InstallTimeIndexer = { indexSkill(skill: any, content: string): Promise<void> };

export interface RunInstallOptions {
  /** What we're installing — already-resolved source info */
  source: InstallSource;
  /** Install configuration (category, providers, flags) */
  options: InstallOptions;
  /** Optional progress callback for the GUI */
  onProgress?: ProgressCallback;
  /** Optional GitHub PAT for higher API rate limits */
  githubToken?: string;
  /** Optional override: skip recording to Skillfile */
  noSkillfile?: boolean;
  /**
   * Meta orchestrator used to resolve plugin/search-result sources into
   * concrete GitHub repos. Required when source.type is 'plugin' or
   * 'search-result'; ignored otherwise.
   */
  orchestrator?: MetaOrchestrator;
  /**
   * Phase 7: optional RAG index that gets called after a successful install
   * to embed the new skill. Indexing failures never block install — they're
   * caught and logged as warnings. If absent, the pipeline behaves exactly
   * as it did pre-Phase-7.
   */
  ragIndex?: InstallTimeIndexer;
}

/**
 * Run the full 6-stage install pipeline.
 * Returns an InstallResult with the outcome of each stage.
 */
export async function runInstallPipeline(
  paths: LibraryPaths,
  request: RunInstallOptions,
): Promise<InstallResult> {
  const { source, options } = request;
  const onProgress = request.onProgress ?? noopProgress;
  const config = loadMarketplaceConfig(paths);

  let scanReport: ScanReport | undefined;
  let provenanceReport: ProvenanceReport | undefined;

  try {
    // === Stage 1: Resolve ===
    onProgress({ stage: 'resolve', message: 'Resolving source...', percent: 5 });

    let repoUrl: string;
    let skillPath: string;
    let ref: string;

    if (source.type === 'github-url') {
      if (!source.repoUrl) throw new Error('github-url source requires repoUrl');
      repoUrl = source.repoUrl;
      skillPath = source.skillPath ?? '.';
      ref = source.ref ?? 'HEAD';
    } else if (source.type === 'plugin') {
      // Plugin format → resolve through the meta orchestrator
      if (!request.orchestrator) {
        throw new Error(
          'Plugin source requires a MetaOrchestrator. Pass it via runInstallPipeline({ orchestrator }).',
        );
      }
      if (!source.pluginId) {
        throw new Error('Plugin source requires pluginId');
      }
      const resolved = await request.orchestrator.resolveAny(source.pluginId);
      repoUrl = resolved.repo;
      skillPath = resolved.path;
      ref = source.ref ?? resolved.sha ?? resolved.ref;
      // Update source so downstream Skillfile recording sees the marketplace
      source.repoUrl = repoUrl;
      source.skillPath = skillPath;
      source.marketplace = resolved.marketplace;
    } else if (source.type === 'search-result') {
      if (source.repoUrl) {
        repoUrl = source.repoUrl;
        skillPath = source.skillPath ?? '.';
        ref = source.ref ?? 'HEAD';
      } else if (request.orchestrator && source.pluginId) {
        // Search result without resolved repo — let the orchestrator handle it
        const resolved = await request.orchestrator.resolveAny(source.pluginId);
        repoUrl = resolved.repo;
        skillPath = resolved.path;
        ref = source.ref ?? resolved.sha ?? resolved.ref;
        source.repoUrl = repoUrl;
        source.skillPath = skillPath;
        source.marketplace = resolved.marketplace;
      } else {
        throw new Error('search-result source requires repoUrl or an orchestrator + pluginId');
      }
    } else {
      throw new Error(`Unsupported source type: ${source.type}`);
    }

    // === Stage 2: Fetch ===
    onProgress({ stage: 'fetch', message: `Fetching ${repoUrl}...`, percent: 15 });
    const fetchResult = await fetchSkillFromGithub(paths, { repoUrl, skillPath, ref });
    const fetchedSha = fetchResult.commitSha;
    const stagedDir = join(paths.stagingDir, 'skill');

    // If the fetched directory looks like a Claude Code plugin, extract the SKILL.md
    const extracted = await maybeExtractPlugin(paths, stagedDir);
    const workingDir = extracted ?? stagedDir;

    // === Stage 3: Security Scan ===
    onProgress({ stage: 'scan', message: 'Running security scan...', percent: 35 });
    scanReport = await scanSkill(paths, workingDir, config);

    if (scanReport.result === 'FAIL') {
      cleanupStaging(paths);
      return {
        success: false,
        scanReport,
        error: 'Installation blocked by security scan (FAIL)',
      };
    }
    if (scanReport.result === 'WARN' && !options.force) {
      cleanupStaging(paths);
      return {
        success: false,
        scanReport,
        error: 'Scan returned WARN. Re-run with --force to proceed.',
      };
    }

    // === Stage 4: Provenance ===
    onProgress({ stage: 'provenance', message: 'Checking GitHub provenance...', percent: 45 });
    provenanceReport = await scanProvenance(repoUrl, config, request.githubToken);
    if (provenanceReport.result === 'FAIL') {
      cleanupStaging(paths);
      return {
        success: false,
        scanReport,
        provenanceReport,
        error: 'Installation blocked by provenance check',
      };
    }

    // === Stage 5: Transform ===
    onProgress({ stage: 'transform', message: 'Transforming SKILL.md...', percent: 55 });
    const transformResult = transformSkill(workingDir, {
      category: options.category,
      providersCsv: options.providers ? options.providers.join(',') : undefined,
      defaultProviders: config.providers,
      installConfig: config.install,
    });

    // === Stage 6: Auto-categorize ===
    let chosenSubcategory = options.subcategory ?? '';
    let categorizationResult;

    if (chosenSubcategory.length === 0 && !options.noAutoSubcategory) {
      onProgress({
        stage: 'categorize',
        message: 'Auto-categorizing...',
        percent: 65,
      });
      categorizationResult = categorizeSkill(paths, workingDir, options.category);
      chosenSubcategory = categorizationResult.subcategory;
    }

    // === Stage 7: Install ===
    onProgress({ stage: 'install', message: 'Installing skill files...', percent: 80 });

    // Compute content hash of the transformed skill.md for update detection
    const skillMdPath = join(workingDir, 'skill.md');
    const contentHash = hashFileContent(skillMdPath) ?? undefined;

    const installResult = await installSkill(paths, {
      stagedDir: workingDir,
      category: options.category,
      subcategory: chosenSubcategory || undefined,
      sourceRepo: repoUrl,
      sourceRef: ref,
      sourcePath: skillPath,
      marketplace: source.marketplace,
      createCategory: options.createCategory,
      sourceSha: fetchedSha,
      contentHash,
    });

    // === Stage 8: Link providers ===
    if (!options.skipLink) {
      onProgress({
        stage: 'link-providers',
        message: 'Generating provider stubs...',
        percent: 90,
      });
      linkProviders(
        paths,
        {
          skillName: transformResult.skillName,
          providers: options.providers,
        },
        config.providers,
      );
    }

    // === Stage 8b: RAG indexing (Phase 7, optional, non-blocking) ===
    // Indexing failures are deliberately swallowed because they should
    // never block a successful install. Users can recover via
    // `agent-skills find --reindex` or the extension's reindex command.
    if (request.ragIndex) {
      try {
        const fs = await import('node:fs');
        const installedSkillMd = join(paths.root, installResult.installPath, 'skill.md');
        if (fs.existsSync(installedSkillMd)) {
          const skillContent = fs.readFileSync(installedSkillMd, 'utf8');
          await request.ragIndex.indexSkill(
            {
              name: transformResult.skillName,
              install_path: installResult.installPath,
              category: options.category,
              subcategory: chosenSubcategory || null,
            },
            skillContent,
          );
        }
      } catch (err) {
        // Best-effort: log to onProgress but never fail the install
        onProgress({
          stage: 'link-providers',
          message: `RAG index update failed (non-fatal): ${(err as Error).message}`,
          percent: 92,
        });
      }
    }

    // === Stage 9: Record in Skillfile ===
    if (!request.noSkillfile && !options.noSkillfile) {
      onProgress({
        stage: 'record-skillfile',
        message: 'Recording in Skillfile...',
        percent: 95,
      });
      const flagParts: string[] = [`--category=${options.category}`];
      if (options.providers && options.providers.length > 0) {
        flagParts.push(`--providers=${options.providers.join(',')}`);
      }
      if (ref && ref !== 'HEAD') flagParts.push(`--ref=${ref}`);
      if (options.subcategory) flagParts.push(`--subcategory=${options.subcategory}`);
      if (options.noAutoSubcategory) flagParts.push('--no-auto-subcategory');
      if (options.createCategory) flagParts.push('--create-category');

      const skillfileSource = source.pluginId ?? source.repoUrl ?? source.skillPath ?? '';
      if (skillfileSource) {
        addToSkillfile(paths.skillfile, skillfileSource, flagParts.join(' '));
      }
    }

    cleanupStaging(paths);
    onProgress({ stage: 'done', message: 'Installation complete', percent: 100 });

    return {
      success: true,
      skillName: transformResult.skillName,
      installPath: installResult.installPath,
      scanReport,
      provenanceReport,
      categorizationResult,
    };
  } catch (err) {
    cleanupStaging(paths);
    return {
      success: false,
      scanReport,
      provenanceReport,
      error: (err as Error).message,
    };
  }
}

// ============================================================
// Helpers
// ============================================================

const noopProgress: ProgressCallback = () => {};

/**
 * If the staged directory looks like a Claude Code plugin (has .claude-plugin/),
 * extract the first SKILL.md to a sub-directory and return its path. Otherwise
 * return null and let the caller use the staged dir as-is.
 */
async function maybeExtractPlugin(
  paths: LibraryPaths,
  stagedDir: string,
): Promise<string | null> {
  // Heuristic: presence of .claude-plugin/
  const fs = await import('node:fs');
  if (!fs.existsSync(join(stagedDir, '.claude-plugin'))) {
    return null;
  }
  const result = await extractSkillFromPluginDir(paths, stagedDir);
  return result.stagedDir;
}

// ============================================================
// Convenience: parse a URL or plugin command into an InstallSource
// ============================================================

/**
 * Parse a free-form input string from the CLI or extension into a
 * structured InstallSource. Handles GitHub URLs and plugin@marketplace
 * notation. Plugin resolution requires a marketplace adapter (Phase 4b).
 */
export function parseInstallTarget(target: string): InstallSource {
  const trimmed = target.trim();

  // GitHub URL
  if (/github\.com/.test(trimmed)) {
    const parsed = parseGithubUrl(trimmed);
    return {
      type: 'github-url',
      repoUrl: parsed.repo,
      skillPath: parsed.path,
      ref: parsed.ref,
    };
  }

  // Plugin format (name@marketplace or "claude plugin install ...")
  if (/@/.test(trimmed) || /^claude\s+plugin/.test(trimmed)) {
    const { name, marketplace } = parsePluginId(trimmed);
    return {
      type: 'plugin',
      pluginId: marketplace ? `${name}@${marketplace}` : name,
      marketplace,
    };
  }

  // Bare name — assume it's a search result identifier
  return {
    type: 'search-result',
    pluginId: trimmed,
  };
}
