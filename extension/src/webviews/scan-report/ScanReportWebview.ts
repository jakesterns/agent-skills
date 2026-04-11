/**
 * ScanReportWebview.ts — Read-only standalone scan report panel
 *
 * Used when the user runs "Scan only" without intending to install. The
 * controller fetches the skill into staging, runs scan + provenance, then
 * disposes the staging dir and renders the report in a new panel.
 */

import * as vscode from 'vscode';
import {
  cleanupStaging,
  fetchSkillFromGithub,
  loadMarketplaceConfig,
  scanProvenance,
  scanSkill,
} from '@agent-skills/core';
import type { ProvenanceReport, ScanReport } from '@agent-skills/core';
import { join } from 'node:path';
import { BasePanel } from '../BasePanel.js';
import type { ExtToScanReport, ScanReportToExt } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';

export interface ScanTarget {
  /** GitHub repo URL */
  repoUrl: string;
  /** Path inside the repo */
  skillPath: string;
  /** Git ref */
  ref: string;
  /** Display name for the panel title and header */
  displayName: string;
  /** Source string shown beneath the title (e.g. owner/repo URL) */
  sourceLabel: string;
}

export class ScanReportWebview extends BasePanel<ScanReportToExt, ExtToScanReport> {
  static async show(
    context: vscode.ExtensionContext,
    state: ExtensionState,
    target: ScanTarget,
  ): Promise<void> {
    const panel = new ScanReportWebview(context, state, target);
    await panel.runScan();
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
    private readonly target: ScanTarget,
  ) {
    super(context, {
      viewType: 'agentSkills.scanReport',
      title: `Scan: ${target.displayName}`,
      bundleName: 'scan-report',
    });
  }

  protected handleMessage(msg: ScanReportToExt): void {
    if (msg.type === 'close') {
      this.dispose();
    }
    // 'ready' messages are handled below in runScan() — by the time the UI
    // mounts and sends 'ready', the scan results are already cached and can
    // be sent immediately. We hold them in pending* fields until then.
    if (msg.type === 'ready' && this.pendingScan && this.pendingProvenance) {
      this.post({
        type: 'init',
        scanReport: this.pendingScan,
        provenanceReport: this.pendingProvenance,
        skillName: this.target.displayName,
        source: this.target.sourceLabel,
      });
    }
  }

  // ============================================================
  // Scan execution
  // ============================================================

  private pendingScan: ScanReport | null = null;
  private pendingProvenance: ProvenanceReport | null = null;

  private async runScan(): Promise<void> {
    const config = loadMarketplaceConfig(this.state.paths);
    const githubToken = await this.state.secrets.get('GITHUB_TOKEN');

    try {
      await fetchSkillFromGithub(this.state.paths, {
        repoUrl: this.target.repoUrl,
        skillPath: this.target.skillPath,
        ref: this.target.ref,
      });

      const stagedDir = join(this.state.paths.stagingDir, 'skill');
      this.pendingScan = await scanSkill(this.state.paths, stagedDir, config);
      this.pendingProvenance = await scanProvenance(
        this.target.repoUrl,
        config,
        githubToken,
      );
    } catch (err) {
      this.pendingScan = {
        result: 'FAIL',
        frontmatterOk: false,
        frontmatterErrors: [(err as Error).message],
        findings: [],
        scriptCount: 0,
        scriptFiles: [],
      };
      this.pendingProvenance = { result: 'FAIL', warnings: [(err as Error).message] };
    } finally {
      cleanupStaging(this.state.paths);
    }

    // If the UI is already mounted, push the result immediately.
    // Otherwise, the 'ready' handler will pick it up.
    this.post({
      type: 'init',
      scanReport: this.pendingScan,
      provenanceReport: this.pendingProvenance,
      skillName: this.target.displayName,
      source: this.target.sourceLabel,
    });
  }
}
