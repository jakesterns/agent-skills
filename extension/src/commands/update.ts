/**
 * update.ts - open the graphical update manager.
 */

import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import { getCachedContext } from './contextHolder.js';
import { UpdatesWebview } from '../webviews/updates/UpdatesWebview.js';

export async function commandCheckForUpdates(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await vscode.window.showErrorMessage(
      'Agent Skills: extension context not initialized. Reload the window.',
    );
    return;
  }
  UpdatesWebview.show(context, state);
}
