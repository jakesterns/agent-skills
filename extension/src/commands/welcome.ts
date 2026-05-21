import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import { WelcomeWebview } from '../webviews/welcome/WelcomeWebview.js';
import { getCachedContext } from './contextHolder.js';

export async function commandOpenWelcome(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await vscode.window.showErrorMessage(
      'Agent Skills: extension context not initialized. Reload the window.',
    );
    return;
  }
  WelcomeWebview.show(context, state);
}
