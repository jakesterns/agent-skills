/**
 * update.ts — Check installed skills for available upstream updates
 *
 * Shows update status in an output channel and offers to apply updates
 * for skills that haven't been locally modified.
 */

import * as vscode from 'vscode';
import { checkForUpdates } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { getOrCreateOutputChannel } from './outputChannel.js';

export async function commandCheckForUpdates(state: ExtensionState): Promise<void> {
  const report = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Agent Skills: checking for updates...',
      cancellable: false,
    },
    async () => {
      // Try to get GitHub token from secrets for better rate limits
      let githubToken: string | undefined;
      try {
        githubToken = await state.secrets.get('GITHUB_TOKEN') || undefined;
      } catch { /* no token */ }

      return checkForUpdates(state.paths, { githubToken });
    },
  );

  if (report.totalInstalled === 0) {
    void vscode.window.showInformationMessage('No installed skills to check.');
    return;
  }

  // Write detailed results to output channel
  const channel = getOrCreateOutputChannel();
  channel.appendLine('');
  channel.appendLine('═══════════════════════════════════════════');
  channel.appendLine('  Agent Skills — Update Check');
  channel.appendLine(`  ${report.checkedAt}`);
  channel.appendLine('═══════════════════════════════════════════');
  channel.appendLine('');

  const icons: Record<string, string> = {
    'up-to-date': '✅',
    'update-available': '⬆️',
    'locally-modified': '✏️',
    'conflict': '⚠️',
    'local-only': '📁',
    'check-failed': '❌',
  };

  for (const skill of report.skills) {
    const icon = icons[skill.status] ?? '?';
    channel.appendLine(`${icon} ${skill.name} — ${skill.message}`);
    if (skill.repo) channel.appendLine(`   Repo: ${skill.repo}`);
    if (skill.isLocallyModified) channel.appendLine('   ⚠ Local modifications detected');
    channel.appendLine('');
  }

  channel.appendLine(`Total: ${report.totalInstalled} | Up to date: ${report.upToDate} | Updates: ${report.updatesAvailable} | Modified: ${report.locallyModified} | Conflicts: ${report.conflicts}`);

  // Show summary notification
  if (report.updatesAvailable > 0) {
    const action = await vscode.window.showInformationMessage(
      `${report.updatesAvailable} skill update(s) available.`,
      'View Details',
      'Update All',
    );
    if (action === 'View Details') {
      channel.show();
    } else if (action === 'Update All') {
      void vscode.window.showInformationMessage(
        'Use the CLI to apply updates: agent-skills update --all',
      );
    }
  } else {
    const action = await vscode.window.showInformationMessage(
      `All ${report.totalInstalled} installed skill(s) are up to date.`,
      'View Details',
    );
    if (action === 'View Details') channel.show();
  }
}
