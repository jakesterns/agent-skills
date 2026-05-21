import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import { getCachedContext } from './contextHolder.js';
import { InsightsWebview } from '../webviews/insights/InsightsWebview.js';

export async function commandOpenInsights(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await vscode.window.showErrorMessage(
      'Agent Skills: extension context not initialized. Reload the window.',
    );
    return;
  }
  InsightsWebview.show(context, state);
}
