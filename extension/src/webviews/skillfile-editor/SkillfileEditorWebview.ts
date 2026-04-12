/**
 * SkillfileEditorWebview.ts — Visual Skillfile editor
 *
 * Displays all Skillfile entries with their status (OK/PEND/FAIL/DRIFT),
 * allows adding/removing entries, and restoring pending entries.
 */

import * as vscode from 'vscode';
import {
  renderStatus,
  addToSkillfile,
  removeFromSkillfile,
  runInstallPipeline,
} from '@agent-skills/core';
import { BasePanel } from '../BasePanel.js';
import type {
  ExtToSkillfileEditor,
  SkillfileEditorToExt,
  SkillfileRow,
} from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';

export class SkillfileEditorWebview extends BasePanel<SkillfileEditorToExt, ExtToSkillfileEditor> {
  private static current: SkillfileEditorWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (SkillfileEditorWebview.current) {
      SkillfileEditorWebview.current.reveal();
      return;
    }
    SkillfileEditorWebview.current = new SkillfileEditorWebview(context, state);
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(context, {
      viewType: 'agentSkills.skillfileEditor',
      title: 'Skillfile Editor',
      bundleName: 'skillfile-editor',
    });

    this.panel.onDidDispose(() => {
      if (SkillfileEditorWebview.current === this) {
        SkillfileEditorWebview.current = undefined;
      }
    });

    state.onInstalledChange(() => {
      void this.sendInit();
    });
  }

  protected async handleMessage(msg: SkillfileEditorToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.sendInit();
        break;

      case 'addEntry':
        try {
          addToSkillfile(this.state.paths.skillfile, msg.source, msg.flags);
          await this.sendInit();
        } catch (err) {
          this.post({ type: 'error', message: (err as Error).message });
        }
        break;

      case 'removeEntry':
        try {
          removeFromSkillfile(this.state.paths.skillfile, msg.name);
          await this.sendInit();
        } catch (err) {
          this.post({ type: 'error', message: (err as Error).message });
        }
        break;

      case 'restore': {
        const status = renderStatus(this.state.paths);
        const toRestore = status.rows.filter((r) => {
          if (r.status !== 'PEND' && r.status !== 'FAIL') return false;
          if (msg.names && msg.names.length > 0) return msg.names.includes(r.name);
          return true;
        });

        for (const row of toRestore) {
          this.post({
            type: 'restoreProgress',
            name: row.name,
            status: 'installing',
          });

          try {
            await runInstallPipeline(this.state.paths, {
              source: { type: 'plugin', pluginId: row.name },
              options: {
                category: row.category || 'uncategorized',
                force: true,
                noSkillfile: true,
                createCategory: true,
              },
              orchestrator: this.state.orchestrator,
              onProgress: () => {},
            });

            this.post({ type: 'restoreProgress', name: row.name, status: 'success' });
            this.state.fireInstalledChange();
          } catch (err) {
            this.post({
              type: 'restoreProgress',
              name: row.name,
              status: 'failed',
              error: (err as Error).message,
            });
          }
        }

        await this.sendInit();
        break;
      }

      case 'openSkillfile': {
        const doc = await vscode.workspace.openTextDocument(this.state.paths.skillfile);
        await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
        break;
      }
    }
  }

  private async sendInit(): Promise<void> {
    try {
      const status = renderStatus(this.state.paths);
      const rows: SkillfileRow[] = status.rows.map((r) => ({
        type: r.type,
        source: r.name,
        flags: '',
        name: r.name,
        status: r.status,
        category: r.category,
        installPath: r.installPath,
      }));

      this.post({
        type: 'init',
        rows,
        totals: status.totals,
      });
    } catch (err) {
      this.post({ type: 'error', message: (err as Error).message });
    }
  }
}
