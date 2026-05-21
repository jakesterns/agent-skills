/**
 * InsightsWebview.ts - local insights and Skill Doctor dashboard.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import { BasePanel } from '../BasePanel.js';
import type { ExtToInsights, InsightsToExt, InsightsUiSnapshot } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { buildInsightsSnapshot } from '../../insights.js';

export class InsightsWebview extends BasePanel<InsightsToExt, ExtToInsights> {
  private static current: InsightsWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (InsightsWebview.current) {
      InsightsWebview.current.reveal();
      return;
    }
    InsightsWebview.current = new InsightsWebview(context, state);
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(context, {
      viewType: 'agentSkills.insights',
      title: 'Agent Skills Insights',
      bundleName: 'insights',
    });

    this.panel.onDidDispose(() => {
      if (InsightsWebview.current === this) {
        InsightsWebview.current = undefined;
      }
    });
  }

  protected async handleMessage(msg: InsightsToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
      case 'refresh':
        this.sendSnapshot();
        break;
      case 'openSkill':
        await this.openSkill(msg.installPath);
        break;
    }
  }

  private sendSnapshot(): void {
    try {
      this.post({ type: 'init', snapshot: buildInsightsSnapshot(this.state) as InsightsUiSnapshot });
    } catch (err) {
      this.post({ type: 'error', message: (err as Error).message });
    }
  }

  private async openSkill(installPath: string): Promise<void> {
    const candidates = [
      join(this.state.paths.root, installPath, 'skill.md'),
      join(this.state.paths.root, installPath, 'SKILL.md'),
    ];
    for (const candidate of candidates) {
      try {
        const doc = await vscode.workspace.openTextDocument(candidate);
        await vscode.window.showTextDocument(doc, { preview: false });
        return;
      } catch {
        // Try next candidate.
      }
    }
    await vscode.window.showErrorMessage(`Could not open skill at ${installPath}`);
  }
}
