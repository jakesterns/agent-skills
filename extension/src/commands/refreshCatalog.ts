/**
 * refreshCatalog.ts — Refresh the local skills catalog from GitHub
 *
 * Placeholder implementation for the "Agent Skills: Refresh Skills Catalog"
 * command. A full implementation would run the incremental crawler logic
 * from scripts/build-catalog.ts, but for v0.1.0 we show a message directing
 * users to run the build script manually.
 */

import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';

export async function commandRefreshCatalog(state: ExtensionState): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    'Refresh the skills catalog by running the build script with a GitHub token.\n\n' +
      'Run in a terminal:\n' +
      'GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts',
    'Copy Command',
    'Open Terminal',
  );

  if (choice === 'Copy Command') {
    await vscode.env.clipboard.writeText(
      'GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts',
    );
    void vscode.window.showInformationMessage('Command copied to clipboard.');
  } else if (choice === 'Open Terminal') {
    const terminal = vscode.window.createTerminal('Catalog Refresh');
    terminal.show();
    terminal.sendText('# Set your GitHub token and run the catalog builder:');
    terminal.sendText('# GITHUB_TOKEN=ghp_xxx npx tsx scripts/build-catalog.ts');
  }

  // Invalidate cached marketplace data so the next search picks up any new catalog
  state.invalidateMarketplaceCache();
}
