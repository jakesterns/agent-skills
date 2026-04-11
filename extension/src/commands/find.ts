/**
 * find.ts — "Agent Skills: Find" command palette entry
 *
 * Opens (or reveals) the find webview panel. The actual search UI lives
 * inside the React webview; this command is just the activation glue.
 */

import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import { FindWebview } from '../webviews/find/FindWebview.js';
import { getCachedContext } from './contextHolder.js';

export async function commandFind(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await vscode.window.showErrorMessage(
      'Agent Skills: extension context not initialized. Reload the window.',
    );
    return;
  }
  FindWebview.show(context, state);
}
