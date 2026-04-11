/**
 * scanTree.ts — Scan all installed skills for security issues
 *
 * Walks the user's installed skills directory and runs the security scanner
 * against each skill. Shows results in an output channel with pass/warn/fail
 * counts and per-skill details.
 */

import * as vscode from 'vscode';
import { loadMarketplaceConfig, scanInstalledTree } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { getOrCreateOutputChannel } from './outputChannel.js';

export async function commandScanInstalledSkills(state: ExtensionState): Promise<void> {
  const config = loadMarketplaceConfig(state.paths);

  const report = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Agent Skills: Scanning installed skills...',
      cancellable: false,
    },
    async () => {
      return scanInstalledTree(state.paths, config);
    },
  );

  // Show summary notification
  if (report.totalSkills === 0) {
    void vscode.window.showInformationMessage('No installed skills found to scan.');
    return;
  }

  const summary = [
    `Scanned ${report.totalSkills} skill(s):`,
    `  ✅ Passed: ${report.passed}`,
    report.warned > 0 ? `  ⚠️ Warned: ${report.warned}` : null,
    report.failed > 0 ? `  ❌ Failed: ${report.failed}` : null,
    report.errored > 0 ? `  💥 Errors: ${report.errored}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  // Write detailed results to output channel
  const channel = getOrCreateOutputChannel();
  channel.appendLine('');
  channel.appendLine('═══════════════════════════════════════════');
  channel.appendLine('  Agent Skills — Installed Skills Scan');
  channel.appendLine(`  ${new Date().toISOString()}`);
  channel.appendLine('═══════════════════════════════════════════');
  channel.appendLine('');
  channel.appendLine(summary);
  channel.appendLine('');

  for (const skill of report.skills) {
    const icon = skill.report.result === 'PASS' ? '✅' : skill.report.result === 'WARN' ? '⚠️' : '❌';
    channel.appendLine(`${icon} ${skill.name} (${skill.installPath})`);

    if (skill.report.frontmatterErrors.length > 0) {
      for (const err of skill.report.frontmatterErrors) {
        channel.appendLine(`    Frontmatter: ${err}`);
      }
    }

    for (const finding of skill.report.findings) {
      channel.appendLine(`    [${finding.severity}] ${finding.category}: ${finding.description}`);
      if (finding.file) channel.appendLine(`           File: ${finding.file}`);
    }

    if (skill.report.result === 'PASS' && skill.report.findings.length === 0) {
      channel.appendLine('    No issues found.');
    }
    channel.appendLine('');
  }

  // Show notification with action to view details
  const hasIssues = report.warned > 0 || report.failed > 0 || report.errored > 0;
  const action = await vscode.window.showInformationMessage(
    hasIssues
      ? `Scan complete: ${report.warned + report.failed} issue(s) found in ${report.totalSkills} skill(s).`
      : `Scan complete: all ${report.totalSkills} skill(s) passed.`,
    'View Details',
  );

  if (action === 'View Details') {
    channel.show();
  }
}
