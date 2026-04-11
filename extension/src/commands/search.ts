/**
 * search.ts — Open the marketplace webview
 *
 * Phase 4d replaces the Phase 4c QuickPick with the dedicated marketplace
 * webview. The command simply opens (or reveals) the panel — all search
 * interaction happens inside the React UI, which talks to the extension
 * host via the MarketplaceWebview controller.
 */

import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import { MarketplaceWebview } from '../webviews/marketplace/MarketplaceWebview.js';
import { getCachedContext } from './contextHolder.js';

export async function commandSearch(state: ExtensionState): Promise<void> {
  const context = getCachedContext();
  if (!context) {
    await vscode.window.showErrorMessage(
      'Agent Skills: extension context not initialized. Reload the window.',
    );
    return;
  }
  MarketplaceWebview.show(context, state);
}
