/**
 * install.ts — Install commands (URL, plugin, search-result)
 *
 * Three command palette entries map to the install pipeline:
 *
 *   agentSkills.installFromUrl              — prompts for a GitHub URL
 *   agentSkills.installFromPlugin           — prompts for a plugin command
 *   agentSkills.installFromSearchResult     — invoked by tree view click
 *
 * All three converge on the same `runInstall` helper which calls
 * `runInstallPipeline` from @agent-skills/core. Progress is forwarded
 * to a withProgress notification, scan failures show an error dialog
 * with a "View details" action that opens an output channel.
 */

import * as vscode from 'vscode';
import type { InstallSource, MetaSearchResult } from '@agent-skills/core';
import {
  parseGithubUrl,
  parseInstallTarget,
  runInstallPipeline,
} from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import {
  getLastProviders,
  makeProgressForwarder,
  promptForCategory,
  promptForProviders,
  runWithProgress,
  showError,
  showInfo,
} from './helpers.js';
import { getOrCreateOutputChannel } from './outputChannel.js';
import { SkillDetailWebview } from '../webviews/skill-detail/SkillDetailWebview.js';
import { getCachedContext } from './contextHolder.js';
import { recordInsightEvent, summarizeResultForInstall } from '../insights.js';

// ============================================================
// Install from a GitHub URL
// ============================================================

export async function commandInstallFromUrl(state: ExtensionState): Promise<void> {
  const url = await vscode.window.showInputBox({
    title: 'Install skill from GitHub URL',
    prompt: 'Paste a GitHub URL pointing at a skill directory',
    placeHolder: 'https://github.com/owner/repo/tree/main/skills/my-skill',
    ignoreFocusOut: true,
    validateInput: (value) => {
      if (!value) return 'URL is required';
      if (!/github\.com/i.test(value)) return 'Must be a github.com URL';
      return null;
    },
  });
  if (!url) return;

  const parsed = parseGithubUrl(url);
  const source: InstallSource = {
    type: 'github-url',
    repoUrl: parsed.repo,
    skillPath: parsed.path,
    ref: parsed.ref,
  };

  await runInstallFlow(state, source);
}

// ============================================================
// Install from a plugin command (name@marketplace)
// ============================================================

export async function commandInstallFromPlugin(state: ExtensionState): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: 'Install skill from plugin command',
    prompt: 'Paste a plugin identifier or "claude plugin install ..." command',
    placeHolder: 'name@marketplace OR claude plugin install name@marketplace',
    ignoreFocusOut: true,
    validateInput: (value) => (value ? null : 'Plugin identifier is required'),
  });
  if (!input) return;

  const source = parseInstallTarget(input);
  await runInstallFlow(state, source);
}

// ============================================================
// Install from a tree view search result click
// ============================================================

/**
 * Open the rich skill detail webview for a search result. Phase 4d users
 * see scan/install/categorize all in one panel.
 */
export function commandOpenSkillDetail(
  state: ExtensionState,
  result: MetaSearchResult,
): void {
  const context = getCachedContext();
  if (!context) return;
  SkillDetailWebview.show(context, state, result);
}

export async function commandInstallFromSearchResult(
  state: ExtensionState,
  result: MetaSearchResult,
  preSelectedCategory?: string,
): Promise<void> {
  if (!result || !result.repo) {
    await showError('Cannot install: search result has no repo URL.');
    return;
  }

  const source: InstallSource = {
    type: 'search-result',
    repoUrl: result.repo,
    skillPath: result.path ?? '.',
    ref: result.ref ?? 'HEAD',
    marketplace: result.marketplace,
    pluginId: result.id,
  };

  await runInstallFlow(state, source, preSelectedCategory, result);
}

// ============================================================
// Shared install flow
// ============================================================

async function runInstallFlow(
  state: ExtensionState,
  source: InstallSource,
  preSelectedCategory?: string,
  searchResult?: MetaSearchResult,
): Promise<void> {
  let categoryName: string;
  let createCategory: boolean;

  if (preSelectedCategory) {
    categoryName = preSelectedCategory;
    // Check if the category already exists in the manifest
    createCategory = true; // always safe — pipeline only creates if missing
  } else {
    const category = await promptForCategory(state);
    if (!category) return;
    categoryName = category.name;
    createCategory = category.created;
  }

  // When coming from the marketplace UI (preSelectedCategory set), skip the
  // provider prompt and reuse the last selection (or defaults). For command
  // palette flows, prompt so the user can choose.
  const providers = preSelectedCategory ? getLastProviders() : await promptForProviders();

  const doInstall = async (force?: boolean) => {
    return await runWithProgress('Installing skill…', async (progress) => {
      const forward = makeProgressForwarder(progress);
      return await runInstallPipeline(state.paths, {
        source,
        options: {
          category: categoryName,
          createCategory,
          providers,
          force,
        },
        orchestrator: state.orchestrator,
        githubToken: await state.secrets.get('GITHUB_TOKEN'),
        onProgress: (event) => forward({ message: event.message, percent: event.percent }),
      });
    });
  };

  let result = await doInstall();

  // Offer force-install when scan returns WARN
  if (!result.success && result.error?.includes('WARN') && result.scanReport?.result === 'WARN') {
    const channel = getOrCreateOutputChannel();
    logInstallFailure(channel, result);

    const action = await showError(
      `Scan returned WARN — install blocked.`,
      'Force install',
      'View details',
    );
    if (action === 'Force install') {
      result = await doInstall(true);
    } else {
      if (action === 'View details') channel.show();
      return;
    }
  }

  if (!result.success) {
    const channel = getOrCreateOutputChannel();
    logInstallFailure(channel, result);

    const action = await showError(
      `Install failed: ${result.error}`,
      'View details',
    );
    if (action === 'View details') channel.show();
    return;
  }

  state.fireInstalledChange();
  await recordInsightEvent(state, {
    type: 'install',
    ...(searchResult ? summarizeResultForInstall(searchResult) : {}),
    source: searchResult?.repo ?? ('repoUrl' in source ? source.repoUrl : source.type),
  });

  const action = await showInfo(
    `Installed: ${result.skillName} → ${result.installPath}`,
    'View skills.json',
  );
  if (action === 'View skills.json') {
    const doc = await vscode.workspace.openTextDocument(state.paths.manifest);
    await vscode.window.showTextDocument(doc);
  }
}

function logInstallFailure(
  channel: vscode.OutputChannel,
  result: { error?: string; scanReport?: any; provenanceReport?: any },
): void {
  channel.appendLine('=== Install failed ===');
  channel.appendLine(`Error: ${result.error}`);
  if (result.scanReport && result.scanReport.findings.length > 0) {
    channel.appendLine('\nScan findings:');
    for (const finding of result.scanReport.findings) {
      channel.appendLine(
        `  [${finding.severity}] [${finding.category}] ${finding.description}`,
      );
      channel.appendLine(`    File: ${finding.file}`);
    }
  }
  if (result.provenanceReport && result.provenanceReport.warnings.length > 0) {
    channel.appendLine('\nProvenance warnings:');
    for (const w of result.provenanceReport.warnings) channel.appendLine(`  ${w}`);
  }
}
