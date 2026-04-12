/**
 * helpers.ts — Shared command helpers
 *
 * Common UI flows that multiple commands need: prompting for a category,
 * showing a withProgress spinner, presenting scan reports as quickpicks,
 * and converting core types into VS Code-friendly formats.
 */

import * as vscode from 'vscode';
import { readManifest } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';

/**
 * Prompt the user to pick a category from the manifest. If the user types
 * a name that doesn't exist, returns the typed value with `created: true`
 * so the caller can pass --create-category through to the install pipeline.
 */
export async function promptForCategory(
  state: ExtensionState,
): Promise<{ name: string; created: boolean } | undefined> {
  const manifest = readManifest(state.paths.manifest);
  const existing = manifest.categories.map((c) => ({
    label: c.display_name,
    description: c.name,
    detail: c.description,
    name: c.name,
  }));

  const picked = await vscode.window.showQuickPick(
    [
      ...existing,
      {
        label: '$(add) Create new category…',
        description: 'Type a kebab-case name on the next prompt',
        detail: undefined,
        name: '__new__',
      },
    ],
    {
      title: 'Select a category for this skill',
      placeHolder: 'Pick an existing category or create a new one',
      ignoreFocusOut: true,
    },
  );

  if (!picked) return undefined;

  if (picked.name === '__new__') {
    const newName = await vscode.window.showInputBox({
      title: 'New category name',
      prompt: 'Enter a kebab-case category name (e.g. "frontend")',
      validateInput: (value) =>
        /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(value)
          ? null
          : 'Must be kebab-case (lowercase letters, digits, hyphens)',
      ignoreFocusOut: true,
    });
    if (!newName) return undefined;
    return { name: newName, created: true };
  }

  return { name: picked.name, created: false };
}

/**
 * Prompt for an optional providers filter as a CSV. Returns undefined to
 * mean "use defaults" — i.e. all configured providers.
 */
export async function promptForProviders(): Promise<string[] | undefined> {
  const allProviders = ['claude-code', 'codex', 'copilot', 'openclaw', 'hermes-agent'];
  const last = getLastProviders();
  const picked = await vscode.window.showQuickPick(
    allProviders.map((p) => ({ label: p, picked: last ? last.includes(p) : true })),
    {
      title: 'Which providers should this skill be linked for?',
      placeHolder: 'All selected by default',
      canPickMany: true,
      ignoreFocusOut: true,
    },
  );
  if (!picked || picked.length === 0) return undefined;
  const result = picked.map((p) => p.label);
  setLastProviders(result);
  return result;
}

// ============================================================
// Provider selection memory
// ============================================================

let lastProviders: string[] | undefined;

/** Get the previously selected providers, or undefined for defaults */
export function getLastProviders(): string[] | undefined {
  return lastProviders;
}

/** Save the last provider selection for reuse across installs */
export function setLastProviders(providers: string[]): void {
  lastProviders = providers;
}

/**
 * Run an async task with a withProgress notification. Forwards the cancel
 * token so callers can opt into cancellation if their underlying call
 * supports it.
 */
export async function runWithProgress<T>(
  title: string,
  task: (
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken,
  ) => Promise<T>,
): Promise<T> {
  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title,
      cancellable: false,
    },
    task,
  );
}

/** Show a transient info message at the bottom of the editor */
export function showInfo(message: string, ...actions: string[]): Thenable<string | undefined> {
  return vscode.window.showInformationMessage(message, ...actions);
}

export function showError(message: string, ...actions: string[]): Thenable<string | undefined> {
  return vscode.window.showErrorMessage(message, ...actions);
}

/**
 * Convert the core's percent-based ProgressEvent into VS Code's incremental
 * progress reporting. Tracks the previous percent so the increment is the
 * delta from the last call.
 */
export function makeProgressForwarder(
  progress: vscode.Progress<{ message?: string; increment?: number }>,
): (event: { message: string; percent: number }) => void {
  let lastPercent = 0;
  return (event) => {
    const increment = Math.max(0, event.percent - lastPercent);
    lastPercent = event.percent;
    progress.report({ message: event.message, increment });
  };
}
