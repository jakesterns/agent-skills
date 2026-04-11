/**
 * contextHolder.ts — Module-level cache for the VS Code ExtensionContext
 *
 * VS Code command callbacks don't receive an ExtensionContext, but webview
 * controllers need it to compute asWebviewUri paths. The activation function
 * calls setCachedContext() once and command handlers retrieve it via
 * getCachedContext().
 *
 * This is the lightest-weight pattern for sharing context across modules
 * without threading it through every function signature. The alternative
 * (an ExtensionState property) would force every webview helper to import
 * state.ts, which creates a circular dependency between commands and state.
 */

import type * as vscode from 'vscode';

let cached: vscode.ExtensionContext | undefined;

export function setCachedContext(context: vscode.ExtensionContext): void {
  cached = context;
}

export function getCachedContext(): vscode.ExtensionContext | undefined {
  return cached;
}
