/**
 * scan.ts — Standalone "Scan only" command
 *
 * Prompts the user for a GitHub URL or marketplace identifier, resolves it
 * through the meta orchestrator, then opens the ScanReportWebview which
 * runs the actual scan and renders the report.
 *
 * Useful for vetting unfamiliar skills before committing to an install.
 */

import * as vscode from 'vscode';
import { parseGithubUrl, parseInstallTarget } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { ScanReportWebview } from '../webviews/scan-report/ScanReportWebview.js';
import { getCachedContext } from './contextHolder.js';
import { showError } from './helpers.js';

export async function commandScanOnly(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await showError('Extension context not initialized. Reload the window.');
    return;
  }

  const input = await vscode.window.showInputBox({
    title: 'Scan a skill',
    prompt: 'Enter a GitHub URL or plugin identifier (name@marketplace)',
    placeHolder: 'https://github.com/user/repo OR name@anthropic',
    ignoreFocusOut: true,
    validateInput: (value) => (value ? null : 'Identifier is required'),
  });
  if (!input) return;

  // Resolve to a concrete repo + path + ref
  let repoUrl: string;
  let skillPath: string;
  let ref: string;
  let displayName: string;
  let sourceLabel: string;

  try {
    if (/github\.com/i.test(input)) {
      const parsed = parseGithubUrl(input);
      repoUrl = parsed.repo;
      skillPath = parsed.path;
      ref = parsed.ref;
      displayName = lastPathSegment(parsed.path === '.' ? parsed.repo : parsed.path);
      sourceLabel = input;
    } else {
      const source = parseInstallTarget(input);
      if (source.type === 'github-url' && source.repoUrl) {
        repoUrl = source.repoUrl;
        skillPath = source.skillPath ?? '.';
        ref = source.ref ?? 'HEAD';
        displayName = lastPathSegment(skillPath === '.' ? repoUrl : skillPath);
        sourceLabel = input;
      } else {
        // Plugin/search-result format → use the orchestrator to resolve
        const resolved = await state.orchestrator.resolveAny(input);
        repoUrl = resolved.repo;
        skillPath = resolved.path;
        ref = resolved.ref;
        displayName = source.pluginId ?? input;
        sourceLabel = `${displayName} (${resolved.marketplace})`;
      }
    }
  } catch (err) {
    await showError(`Failed to resolve source: ${(err as Error).message}`);
    return;
  }

  await ScanReportWebview.show(context, state, {
    repoUrl,
    skillPath,
    ref,
    displayName,
    sourceLabel,
  });
}

function lastPathSegment(path: string): string {
  const cleaned = path.replace(/\/$/, '').replace(/\.git$/, '');
  const parts = cleaned.split('/');
  return parts[parts.length - 1] ?? cleaned;
}
