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
import { syncGitHubTokenFromSession } from './githubAuth.js';
import { configureAgentBridges } from './agentBridge.js';
import { WelcomeWebview } from './webviews/welcome/WelcomeWebview.js';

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

  // === Auto-configure AI agent bridges ===
  // Detects Claude Code, Codex, Cursor, Cline and configures them to
  // use the skill library via MCP server and bridge files. Plug-and-play
  // — users install the extension and their AI agents can immediately
  // find and use skills.
  configureAgentBridges(state.paths, context.extensionUri.fsPath);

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

  // === First-run onboarding ===
  void WelcomeWebview.maybeShowFirstRun(context, state).catch((err) => {
    console.warn('[agent-skills] welcome panel failed:', err);
  });

  // === Phase 7 RAG bootstrap ===
  // Deferred: RAG initialization only happens when the user explicitly
  // opens the Find panel. This avoids showing LanceDB errors to users
  // who don't use semantic search. The bootstrapRagIndex() function is
  // called from FindWebview.handleMessage('installRuntime') instead.
}

export function deactivate(): void {
  // ExtensionState disposal happens via context.subscriptions
}
