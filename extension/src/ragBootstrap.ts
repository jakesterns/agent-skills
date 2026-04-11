/**
 * ragBootstrap.ts — Phase 7 activation-time RAG initialization
 *
 * Runs once after the extension activates and the marketplace cache has
 * been primed. The bootstrap is intentionally non-blocking and defensive:
 *
 *   1. Read the manifest. If there are zero installed skills, do nothing
 *      — there's nothing to index.
 *
 *   2. Try to construct the RAG index lazily via state.getRagIndex(). If
 *      construction fails (LanceDB native binary missing, model directory
 *      corrupt, etc.), surface a single notification with a "Show details"
 *      action and bail out — the rest of the extension still works.
 *
 *   3. Check chunkCount(). If non-zero, the index is already populated;
 *      do nothing.
 *
 *   4. If the index is empty AND the manifest has skills, the user is
 *      either a fresh Phase 7 install or a v0.1 user upgrading. Prompt
 *      them to authorize the bulk indexing pass with a one-time dialog
 *      that explains what's about to happen ("This is a one-time setup
 *      that takes ~30 seconds for 100 skills. The model and index live
 *      entirely on your machine.").
 *
 *   5. If they accept, run reindexAll() inside a withProgress notification
 *      and fire onRagIndexReady so any open find webview can refresh.
 *
 * The "fall back to manual install instructions" path triggers when the
 * model cache directory can't be created or the LanceDB binary fails to
 * load. We treat that as a "missing native dependency" condition and
 * point the user at the migration guide.
 */

import * as vscode from 'vscode';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '@agent-skills/core';
import type { ExtensionState } from './state.js';
import { getOrCreateOutputChannel } from './commands/outputChannel.js';
import {
  activateRagRuntime,
  inspectRuntime,
  installRagRuntime,
} from './ragRuntimeInstaller.js';
import { isVsCodeLmAvailable, VsCodeLmEmbeddingProvider } from './lmEmbeddingProvider.js';

const BOOTSTRAP_FLAG_KEY = 'agentSkills.ragBootstrap.declined';
const RUNTIME_DECLINED_KEY = 'agentSkills.ragRuntime.declined';

export async function bootstrapRagIndex(
  context: vscode.ExtensionContext,
  state: ExtensionState,
): Promise<void> {
  // Step 0: any skills to index? Check this first so we never bother the
  // user about installing native deps for an empty library.
  let manifest;
  try {
    manifest = readManifest(state.paths.manifest);
  } catch {
    return;
  }
  const totalToIndex = manifest.skills.length + manifest.references.length;
  if (totalToIndex === 0) return;

  // Step 1: ensure the native RAG runtime is installed in globalStorage.
  // If it isn't, prompt the user once. They can decline permanently.
  const runtimeReady = await ensureRagRuntime(context);
  if (!runtimeReady) {
    return;
  }

  // Step 2: try to get the index. Failures here are non-fatal.
  let ragIndex;
  try {
    ragIndex = await state.getRagIndex();
  } catch (err) {
    showRagInitFailureNotification(state.getRagIndexError() ?? (err as Error));
    return;
  }
  if (!ragIndex) {
    showRagInitFailureNotification(state.getRagIndexError() ?? new Error('unknown'));
    return;
  }

  // Step 3: is the index already populated?
  let existingChunks: number;
  try {
    existingChunks = await ragIndex.chunkCount();
  } catch (err) {
    showRagInitFailureNotification(err as Error);
    return;
  }
  if (existingChunks > 0) {
    // Already indexed — nothing to do at activation time. The Stage 8b
    // hook in the install pipeline keeps it fresh on subsequent installs.
    return;
  }

  // Step 4: prompt the user once. If they previously declined, respect
  // that and bail until they explicitly trigger a reindex from the find
  // webview or the command palette.
  const declined = context.globalState.get<boolean>(BOOTSTRAP_FLAG_KEY, false);
  if (declined) {
    return;
  }

  const modelDir = state.getRagModelCacheDir();
  const modelBundled = existsSync(modelDir) && hasModelFiles(modelDir);

  const message = modelBundled
    ? `Agent Skills found ${totalToIndex} installed item(s) but no RAG index. ` +
      `Build the index now? This is a one-time setup that runs entirely on your machine.`
    : `Agent Skills found ${totalToIndex} installed item(s) but no RAG index. ` +
      `Building the index requires a one-time download of the embedding model (~22 MB). ` +
      `Continue?`;

  const choice = await vscode.window.showInformationMessage(
    message,
    { modal: false },
    'Build index',
    'Not now',
    "Don't ask again",
  );

  if (choice === "Don't ask again") {
    await context.globalState.update(BOOTSTRAP_FLAG_KEY, true);
    return;
  }
  if (choice !== 'Build index') {
    return;
  }

  // Step 5: run the bulk reindex inside a progress notification
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Agent Skills: indexing ${totalToIndex} item(s) for semantic search…`,
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Loading embedding model…' });

      try {
        const result = await ragIndex.reindexAll();
        state.fireRagIndexReady();

        if (result.failed > 0) {
          const channel = getOrCreateOutputChannel();
          channel.appendLine(
            `[rag] reindex finished with ${result.failed} failure(s) out of ${
              result.indexed + result.failed
            }. Some skills could not be embedded — check the manifest.`,
          );
          await vscode.window.showWarningMessage(
            `Agent Skills: indexed ${result.indexed} item(s), ${result.failed} failed. See output for details.`,
            'Show output',
          ).then((action) => {
            if (action === 'Show output') channel.show();
          });
        } else {
          await vscode.window.showInformationMessage(
            `Agent Skills: indexed ${result.indexed} item(s). Try "Agent Skills: Find" to search them.`,
          );
        }
      } catch (err) {
        showRagInitFailureNotification(err as Error);
      }
    },
  );
}

// ============================================================
// Native runtime install gate
// ============================================================

/**
 * Make sure the native RAG runtime is installed in globalStorage. Returns
 * true if the runtime is ready to use (either pre-existing or just
 * installed), false if the user declined or if the install failed.
 *
 * The conversation flow on first activation:
 *
 *   1. Inspect globalStorage. If the runtime is present, activate the
 *      NODE_PATH override and return true immediately.
 *   2. If absent and the user has previously declined, return false
 *      silently. They can re-trigger the install later from the find
 *      webview's "Manage runtime" button.
 *   3. Otherwise, show an info notification explaining the ~120 MB
 *      one-time download. Three buttons: Install, Not now, Don't ask again.
 *   4. If they accept, run the installer. On success, activate the
 *      runtime and return true.
 */
async function ensureRagRuntime(context: vscode.ExtensionContext): Promise<boolean> {
  const status = inspectRuntime(context.globalStorageUri);
  if (status.installed) {
    return activateRagRuntime(context.globalStorageUri);
  }

  const declined = context.globalState.get<boolean>(RUNTIME_DECLINED_KEY, false);
  if (declined) {
    return false;
  }

  // Check if vscode.lm models are available as an alternative
  const lmVendor = await isVsCodeLmAvailable();
  const lmAvailable = lmVendor !== null;
  const vendorLabel = lmVendor ? formatVendorName(lmVendor) : '';
  const lmNote = lmAvailable
    ? ` You can also use ${vendorLabel} as a lightweight fallback.`
    : '';

  const buttons = lmAvailable
    ? ['Install', 'Use AI fallback', 'Not now', "Don't ask again"]
    : ['Install', 'Not now', "Don't ask again"];

  const choice = await vscode.window.showInformationMessage(
    `Agent Skills: semantic search needs a one-time runtime download (~120 MB) ` +
      `for the embedding model and vector store.${lmNote} Continue?`,
    { modal: false },
    ...buttons,
  );

  if (choice === "Don't ask again") {
    await context.globalState.update(RUNTIME_DECLINED_KEY, true);
    return false;
  }

  if (choice === 'Use AI fallback') {
    // Set the lm-fallback flag so createRagIndex uses the vscode.lm provider
    await context.globalState.update('agentSkills.ragTier.lmFallback', true);
    void vscode.window.showInformationMessage(
      'Agent Skills: using your AI extension for semantic search. ' +
        'For best results, install the full runtime later via "Agent Skills: Refresh Skills Catalog".',
    );
    return true;
  }

  if (choice !== 'Install') {
    return false;
  }

  try {
    await installRagRuntime(context.globalStorageUri);
    const ready = activateRagRuntime(context.globalStorageUri);
    if (!ready) {
      throw new Error('runtime installed but activation failed');
    }
    void vscode.window.showInformationMessage(
      'Agent Skills: RAG runtime installed.',
    );
    return true;
  } catch (err) {
    showRagInitFailureNotification(err as Error);
    return false;
  }
}

// ============================================================
// Internals
// ============================================================

/**
 * Show a single notification when RAG initialization fails. The user
 * gets one click to view the error in the output channel and one click
 * to open the migration/setup docs.
 */
function showRagInitFailureNotification(error: Error): void {
  const channel = getOrCreateOutputChannel();
  channel.appendLine(`[rag] initialization failed:`);
  channel.appendLine(error.stack ?? error.message);

  void vscode.window
    .showErrorMessage(
      `Agent Skills: RAG features unavailable (${error.message}). The rest of the extension still works.`,
      'Show details',
      'Setup help',
    )
    .then((action) => {
      if (action === 'Show details') channel.show();
      if (action === 'Setup help') {
        void vscode.env.openExternal(
          vscode.Uri.parse(
            'https://github.com/jakesterns/agent-skills/blob/main/docs/migration-bash-to-typescript.md',
          ),
        );
      }
    });
}

/**
 * Heuristic check for "is the bundled model present?" The xenova cache
 * layout puts the actual weight files under
 * `<cacheDir>/Xenova/all-MiniLM-L6-v2/onnx/`. We accept the model as
 * "bundled" if that path or anything resembling a model.onnx exists.
 */
/** Map vscode.lm vendor IDs to user-friendly names */
function formatVendorName(vendor: string): string {
  const names: Record<string, string> = {
    copilot: 'GitHub Copilot',
    anthropic: 'Anthropic (via Copilot)',
    openai: 'OpenAI (via Copilot)',
    gemini: 'Google Gemini (via Copilot)',
    ollama: 'Ollama (via Copilot)',
    azure: 'Azure OpenAI (via Copilot)',
    xai: 'xAI/Grok (via Copilot)',
    openrouter: 'OpenRouter (via Copilot)',
  };
  return names[vendor] ?? vendor;
}

function hasModelFiles(modelDir: string): boolean {
  const candidates = [
    join(modelDir, 'Xenova', 'all-MiniLM-L6-v2'),
    join(modelDir, 'all-MiniLM-L6-v2'),
  ];
  return candidates.some((p) => existsSync(p));
}
