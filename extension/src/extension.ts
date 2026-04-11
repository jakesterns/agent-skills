/**
 * extension.ts — VS Code extension activation entry point
 *
 * Responsibilities at activation time:
 *
 *   1. Construct the shared ExtensionState (paths, secrets, orchestrator)
 *   2. Register the Marketplace and Installed tree view providers
 *   3. Register all command palette commands
 *   4. Subscribe to configuration changes that need to rebuild the orchestrator
 *   5. Kick off the background marketplace refresh if enabled
 *   6. Kick off the Phase 7 RAG bootstrap (idempotent: only acts when the
 *      manifest has skills but the index is empty)
 *
 * The extension is bundled into a single dist/extension.js by esbuild.
 */

import * as vscode from 'vscode';
import { ExtensionState } from './state.js';
import { MarketplaceProvider } from './views/MarketplaceProvider.js';
import { InstalledProvider } from './views/InstalledProvider.js';
import { registerCommands } from './commands/index.js';
import { runBackgroundRefresh } from './backgroundRefresh.js';
import { bootstrapRagIndex } from './ragBootstrap.js';
import { syncGitHubTokenFromSession } from './githubAuth.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const state = new ExtensionState(context);
  context.subscriptions.push({ dispose: () => state.dispose() });

  // === Tree views ===
  const marketplaceProvider = new MarketplaceProvider(state);
  const installedProvider = new InstalledProvider(state);

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('agentSkillsMarketplace', marketplaceProvider),
    vscode.window.registerTreeDataProvider('agentSkillsInstalled', installedProvider),
  );

  // === Commands ===
  registerCommands(context, state);

  // === Configuration listener ===
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('agentSkills.enabledMarketplaces')) {
        state.rebuildOrchestrator();
      }
      if (event.affectsConfiguration('agentSkills.libraryRoot')) {
        // Library root changes require an extension reload to take effect
        // because LibraryPaths is computed once at construction time.
        vscode.window
          .showInformationMessage(
            'Agent Skills: library root changed. Reload window to apply.',
            'Reload Window',
          )
          .then((choice) => {
            if (choice === 'Reload Window') {
              void vscode.commands.executeCommand('workbench.action.reloadWindow');
            }
          });
      }
    }),
  );

  // === GitHub session sync ===
  // If the user is already signed into GitHub via Copilot, GitLens, etc.,
  // automatically pick up their token for higher API rate limits.
  void syncGitHubTokenFromSession(state).catch(() => {
    // Non-fatal — just means we run at the lower unauthenticated rate limit
  });

  // === Background marketplace refresh ===
  if (state.isBackgroundRefreshEnabled()) {
    void runBackgroundRefresh(state).catch((err) => {
      console.warn('[agent-skills] background refresh failed:', err);
    });
  }

  // === Phase 7 RAG bootstrap ===
  // Runs after a short delay so the editor finishes painting before any
  // potentially-noisy notification appears. The bootstrap is idempotent
  // and self-throttling: it bails immediately if the index is already
  // populated or if the user previously declined.
  setTimeout(() => {
    void bootstrapRagIndex(context, state).catch((err: Error) => {
      console.warn('[agent-skills] rag bootstrap failed:', err);
    });
  }, 2000);
}

export function deactivate(): void {
  // ExtensionState disposal happens via context.subscriptions
}
