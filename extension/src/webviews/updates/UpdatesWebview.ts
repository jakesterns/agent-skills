/**
 * UpdatesWebview.ts - graphical update manager for installed skills.
 */

import * as vscode from 'vscode';
import {
  checkForUpdates,
  readManifest,
  runInstallPipeline,
  type SkillUpdateInfo,
  type UpdateCheckReport,
} from '@agent-skills/core';
import { join } from 'node:path';
import { BasePanel } from '../BasePanel.js';
import type { ExtToUpdates, UpdatesToExt, UpdateRow, UpdateSummary } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { SECRET_KEYS } from '@agent-skills/core';

export class UpdatesWebview extends BasePanel<UpdatesToExt, ExtToUpdates> {
  private static current: UpdatesWebview | undefined;
  private report: UpdateCheckReport | null = null;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (UpdatesWebview.current) {
      UpdatesWebview.current.reveal();
      return;
    }
    UpdatesWebview.current = new UpdatesWebview(context, state);
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(context, {
      viewType: 'agentSkills.updates',
      title: 'Agent Skills Updates',
      bundleName: 'updates',
    });

    this.panel.onDidDispose(() => {
      if (UpdatesWebview.current === this) {
        UpdatesWebview.current = undefined;
      }
    });
  }

  protected async handleMessage(msg: UpdatesToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
      case 'refresh':
        await this.refresh();
        break;
      case 'updateAllSafe':
        await this.updateAllSafe();
        break;
      case 'openSkill':
        await vscode.window.showTextDocument(
          vscode.Uri.file(join(this.state.paths.root, msg.installPath, 'skill.md')),
          { preview: false },
        );
        break;
    }
  }

  private async refresh(): Promise<void> {
    this.post({ type: 'loading', message: 'Checking installed skills...' });
    try {
      const githubToken = await this.state.secrets.get(SECRET_KEYS.GITHUB_TOKEN) || undefined;
      this.report = await checkForUpdates(this.state.paths, { githubToken });
      this.post({ type: 'init', summary: toSummary(this.report), rows: this.report.skills.map(toRow) });
    } catch (err) {
      this.post({ type: 'error', message: (err as Error).message });
    }
  }

  private async updateAllSafe(): Promise<void> {
    if (!this.report) {
      await this.refresh();
    }
    if (!this.report) return;

    const manifest = readManifest(this.state.paths.manifest);
    const safeUpdates = this.report.skills.filter((skill) => skill.status === 'update-available');

    for (const info of safeUpdates) {
      this.post({ type: 'updateProgress', name: info.name, status: 'updating' });
      const skill = manifest.skills.find((entry) => entry.name === info.name);
      if (!skill?.source) {
        this.post({ type: 'updateProgress', name: info.name, status: 'failed', error: 'Missing source metadata.' });
        continue;
      }

      try {
        const result = await runInstallPipeline(this.state.paths, {
          source: {
            type: 'github-url',
            repoUrl: skill.source.repo,
            skillPath: skill.source.original_path,
            ref: skill.source.ref,
            marketplace: skill.source.marketplace,
          },
          options: {
            category: skill.category,
            force: true,
            noSkillfile: true,
          },
          onProgress: () => undefined,
        });

        if (result.success) {
          this.post({ type: 'updateProgress', name: info.name, status: 'success' });
        } else {
          this.post({ type: 'updateProgress', name: info.name, status: 'failed', error: result.error });
        }
      } catch (err) {
        this.post({ type: 'updateProgress', name: info.name, status: 'failed', error: (err as Error).message });
      }
    }

    this.state.fireInstalledChange();
    await this.refresh();
  }
}

function toSummary(report: UpdateCheckReport): UpdateSummary {
  return {
    totalInstalled: report.totalInstalled,
    updatesAvailable: report.updatesAvailable,
    locallyModified: report.locallyModified,
    conflicts: report.conflicts,
    upToDate: report.upToDate,
    localOnly: report.localOnly,
    checkFailed: report.checkFailed,
  };
}

function toRow(info: SkillUpdateInfo): UpdateRow {
  return {
    name: info.name,
    status: info.status,
    message: info.message,
    repo: info.repo,
    installPath: info.installPath,
    isLocallyModified: info.isLocallyModified,
  };
}
