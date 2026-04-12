/**
 * SkillDetailWebview.ts — Controller for the skill detail panel
 *
 * Each detail panel is keyed on the (marketplace, skill id) pair so that
 * opening the same skill twice reuses the existing panel. The controller:
 *
 *   1. Sends `init` with the search result, categories, and default providers
 *   2. On `scan`: runs fetch + scan + provenance and sends back `scanComplete`
 *   3. On `install`: runs the full install pipeline with progress events
 *      forwarded as `installProgress` messages
 *
 * Multiple panels can exist at once (one per skill the user is investigating).
 */

import * as vscode from 'vscode';
import {
  cleanupStaging,
  fetchSkillFromGithub,
  loadMarketplaceConfig,
  readManifest,
  runInstallPipeline,
  scanProvenance,
  scanSkill,
} from '@agent-skills/core';
import type {
  InstallSource,
  MetaSearchResult,
  ProvenanceReport,
  ScanReport,
} from '@agent-skills/core';
import { join } from 'node:path';
import { BasePanel } from '../BasePanel.js';
import type { ExtToSkillDetail, SkillDetailToExt } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';

const PANEL_REGISTRY = new Map<string, SkillDetailWebview>();

function panelKey(result: MetaSearchResult): string {
  return `${result.marketplace}:${result.id}`;
}

export class SkillDetailWebview extends BasePanel<SkillDetailToExt, ExtToSkillDetail> {
  static show(
    context: vscode.ExtensionContext,
    state: ExtensionState,
    result: MetaSearchResult,
  ): void {
    const key = panelKey(result);
    const existing = PANEL_REGISTRY.get(key);
    if (existing) {
      existing.reveal();
      return;
    }
    const panel = new SkillDetailWebview(context, state, result);
    PANEL_REGISTRY.set(key, panel);
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
    private readonly result: MetaSearchResult,
  ) {
    super(context, {
      viewType: 'agentSkills.skillDetail',
      title: result.name,
      bundleName: 'skill-detail',
    });

    this.panel.onDidDispose(() => {
      PANEL_REGISTRY.delete(panelKey(result));
    });
  }

  protected async handleMessage(msg: SkillDetailToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.sendInit();
        break;

      case 'scan':
        await this.runScanOnly();
        break;

      case 'install':
        await this.runInstall(msg.category, msg.subcategory, msg.providers, msg.force);
        break;

      case 'cancel':
        this.dispose();
        break;
    }
  }

  // ============================================================
  // Internals
  // ============================================================

  private sendInit(): void {
    const config = loadMarketplaceConfig(this.state.paths);
    let categories: ReturnType<typeof readManifest>['categories'] = [];
    try {
      categories = readManifest(this.state.paths.manifest).categories;
    } catch {
      categories = [];
    }

    this.post({
      type: 'init',
      result: this.result,
      categories,
      defaultProviders: config.providers,
    });
  }

  /**
   * Fetch the skill into staging, run the scan + provenance check, then
   * send back the report. The staging dir is cleaned up after.
   */
  private async runScanOnly(): Promise<void> {
    if (!this.result.repo) {
      this.post({
        type: 'scanComplete',
        scanReport: this.makeEmptyScanReport('No repo URL on this result'),
        provenanceReport: { result: 'FAIL', warnings: ['No repo URL'] },
      });
      return;
    }

    this.post({ type: 'scanStarted' });

    const config = loadMarketplaceConfig(this.state.paths);
    const githubToken = await this.state.secrets.get('GITHUB_TOKEN');

    let scanReport: ScanReport;
    let provenanceReport: ProvenanceReport;

    try {
      await fetchSkillFromGithub(this.state.paths, {
        repoUrl: this.result.repo,
        skillPath: this.result.path ?? '.',
        ref: this.result.ref ?? 'HEAD',
      });

      const stagedDir = join(this.state.paths.stagingDir, 'skill');
      scanReport = await scanSkill(this.state.paths, stagedDir, config);
      provenanceReport = await scanProvenance(this.result.repo, config, githubToken);
    } catch (err) {
      scanReport = this.makeEmptyScanReport((err as Error).message);
      provenanceReport = { result: 'FAIL', warnings: [(err as Error).message] };
    } finally {
      cleanupStaging(this.state.paths);
    }

    this.post({ type: 'scanComplete', scanReport, provenanceReport });
  }

  /**
   * Run the full install pipeline. Progress events are streamed back to the
   * webview as `installProgress` messages so the UI can render a real
   * progress bar instead of a spinner.
   */
  private async runInstall(
    category: string,
    subcategory: string | undefined,
    providers: string[],
    force?: boolean,
  ): Promise<void> {
    if (!this.result.repo) return;

    this.post({ type: 'installStarted' });

    const source: InstallSource = {
      type: 'search-result',
      repoUrl: this.result.repo,
      skillPath: this.result.path ?? '.',
      ref: this.result.ref ?? 'HEAD',
      marketplace: this.result.marketplace,
      pluginId: this.result.id,
    };

    const githubToken = await this.state.secrets.get('GITHUB_TOKEN');

    const result = await runInstallPipeline(this.state.paths, {
      source,
      options: {
        category,
        subcategory,
        providers: providers.length > 0 ? providers : undefined,
        createCategory: true,
        force,
      },
      orchestrator: this.state.orchestrator,
      githubToken,
      onProgress: (event) => {
        this.post({
          type: 'installProgress',
          message: event.message,
          percent: event.percent,
        });
      },
    });

    this.post({ type: 'installComplete', result });

    if (result.success) {
      this.state.fireInstalledChange();
    }
  }

  private makeEmptyScanReport(error: string): ScanReport {
    return {
      result: 'FAIL',
      frontmatterOk: false,
      frontmatterErrors: [error],
      findings: [],
      scriptCount: 0,
      scriptFiles: [],
    };
  }
}
