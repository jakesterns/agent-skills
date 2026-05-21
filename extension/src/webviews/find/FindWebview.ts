/**
 * FindWebview.ts — Extension-host controller for the Phase 7 find panel
 *
 * Owns a single panel instance (singleton). The React UI mounts, sends a
 * `ready` message, and the controller responds with the current runtime
 * status (which may be "not installed", "empty index", or "ready").
 *
 * From there:
 *   - search messages run state.getRagIndex().findSkills() and stream
 *     results back as `searchResults`
 *   - reindex messages run reindexAll() inside a withProgress notification
 *     and emit `reindexComplete` when done
 *   - installRuntime messages re-trigger the bootstrap (which prompts
 *     for the ~120MB native install)
 *   - openSkill messages call vscode.commands.executeCommand to open the
 *     installed skill.md in a new editor tab
 *   - copyPath messages write the install path to the clipboard
 *
 * The controller subscribes to state.onRagIndexReady so reindex events
 * triggered elsewhere (e.g. activation bootstrap) immediately refresh
 * the panel without the user having to manually re-search.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import { BasePanel } from '../BasePanel.js';
import type { ExtToFind, FindResultRow, FindRuntimeStatus, FindToExt } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { inspectRuntime } from '../../ragRuntimeInstaller.js';
import { bootstrapRagIndex } from '../../ragBootstrap.js';
import { isLmRankerAvailable, rankSkillsWithLm } from '../../lmRanker.js';
import { queryMetadata, recordInsightEvent } from '../../insights.js';

export class FindWebview extends BasePanel<FindToExt, ExtToFind> {
  private static current: FindWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (FindWebview.current) {
      FindWebview.current.reveal();
      return;
    }
    FindWebview.current = new FindWebview(context, state);
  }

  constructor(
    private readonly hostContext: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(hostContext, {
      viewType: 'agentSkills.find',
      title: 'Agent Skills: Find',
      bundleName: 'find',
    });

    this.panel.onDidDispose(() => {
      if (FindWebview.current === this) {
        FindWebview.current = undefined;
      }
    });

    // Refresh the UI whenever a reindex finishes elsewhere (e.g. via the
    // activation bootstrap or an install)
    this.track(state.onRagIndexReady(() => {
      void this.sendStatus();
    }));

    this.track(state.onInstalledChange(() => {
      // The install pipeline updates the index inline; refresh the status
      // pill so the chunk count is accurate
      void this.sendStatus();
    }));
  }

  protected async handleMessage(msg: FindToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.sendStatus();
        break;

      case 'search':
        await this.runSearch(msg.query, msg.limit, msg.typeFilter);
        break;

      case 'reindex':
        await this.runReindex();
        break;

      case 'installRuntime':
        // Re-trigger the bootstrap which handles the prompt + install flow
        await bootstrapRagIndex(this.hostContext, this.state);
        await this.sendStatus();
        break;

      case 'openSkill': {
        const absolutePath = join(this.state.paths.root, msg.installPath, 'skill.md');
        try {
          const doc = await vscode.workspace.openTextDocument(absolutePath);
          await vscode.window.showTextDocument(doc, {
            viewColumn: vscode.ViewColumn.Beside,
            preview: false,
          });
        } catch (err) {
          await vscode.window.showErrorMessage(
            `Failed to open ${msg.installPath}: ${(err as Error).message}`,
          );
        }
        break;
      }

      case 'copyPath':
        await vscode.env.clipboard.writeText(msg.installPath);
        void vscode.window.setStatusBarMessage(
          `Copied: ${msg.installPath}`,
          2000,
        );
        break;
    }
  }

  // ============================================================
  // Internals
  // ============================================================

  /**
   * Inspect the runtime + index and post a status snapshot to the UI.
   * The UI uses this to render the empty-state experience (runtime
   * missing, index empty, or ready to search).
   */
  private async sendStatus(): Promise<void> {
    const runtimeInspection = inspectRuntime(this.hostContext.globalStorageUri);

    if (!runtimeInspection.installed) {
      // Even without RAG, we can search if an LLM is available
      const lmAvailable = await isLmRankerAvailable();
      this.post({
        type: 'init',
        status: {
          ready: lmAvailable,
          reason: lmAvailable
            ? 'Using AI-powered search (install RAG runtime for faster results)'
            : (runtimeInspection.reason ?? 'native runtime not installed'),
          embeddingModel: lmAvailable ? 'vscode.lm (AI-powered)' : undefined,
        },
      });
      return;
    }

    let chunkCount: number | undefined;
    let embeddingModel: string | undefined;

    try {
      const ragIndex = await this.state.getRagIndex();
      if (!ragIndex) {
        const err = this.state.getRagIndexError();
        this.post({
          type: 'init',
          status: {
            ready: false,
            reason: err?.message ?? 'failed to construct RAG index',
          },
        });
        return;
      }
      chunkCount = await ragIndex.chunkCount();
      // The embedding model is internal to the index; the UI just shows
      // a simple "auto" / "openai" / "voyage" badge based on env vars.
      embeddingModel = this.detectEmbeddingTier();
    } catch (err) {
      this.post({
        type: 'init',
        status: {
          ready: false,
          reason: (err as Error).message,
        },
      });
      return;
    }

    const status: FindRuntimeStatus = {
      ready: true,
      chunkCount,
      embeddingModel,
    };
    this.post({ type: 'init', status });
  }

  private async runSearch(
    query: string,
    limit: number,
    typeFilter: 'skill' | 'reference' | 'any',
  ): Promise<void> {
    if (!query.trim()) return;

    this.post({ type: 'searchStart' });

    try {
      // Try RAG index first (highest quality, fastest)
      const ragIndex = await this.state.getRagIndex();
      if (ragIndex) {
        const results = await ragIndex.findSkills(query, {
          limit,
          type: typeFilter,
        });

        const rows: FindResultRow[] = results.map((r) => ({
          type: r.type,
          name: r.name,
          category: r.category,
          subcategory: r.subcategory,
          installPath: r.installPath,
          score: r.score,
          matchedChunk: r.matchedChunk,
        }));

        this.post({ type: 'searchResults', results: rows, query });
        await recordInsightEvent(this.state, {
          type: 'semantic-find',
          ...queryMetadata(query),
          resultCount: rows.length,
        });
        return;
      }

      // Fall back to LLM-as-ranker if any chat model is available
      const lmAvailable = await isLmRankerAvailable();
      if (lmAvailable) {
        const rows = await rankSkillsWithLm(this.state.paths, query, limit);
        this.post({ type: 'searchResults', results: rows, query });
        await recordInsightEvent(this.state, {
          type: 'semantic-find',
          ...queryMetadata(query),
          resultCount: rows.length,
        });
        return;
      }

      // No search backend available
      this.post({
        type: 'searchError',
        error: 'No search backend available. Install the RAG runtime or GitHub Copilot to enable skill search.',
      });
    } catch (err) {
      this.post({ type: 'searchError', error: (err as Error).message });
    }
  }

  private async runReindex(): Promise<void> {
    this.post({ type: 'reindexStart' });

    try {
      const ragIndex = await this.state.getRagIndex();
      if (!ragIndex) {
        this.post({
          type: 'reindexError',
          error: 'RAG index unavailable. Install the runtime first.',
        });
        return;
      }

      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Agent Skills: rebuilding index…',
          cancellable: false,
        },
        async () => {
          return await ragIndex.reindexAll();
        },
      );

      this.post({
        type: 'reindexComplete',
        indexed: result.indexed,
        failed: result.failed,
      });
      this.state.fireRagIndexReady();
      await this.sendStatus();
    } catch (err) {
      this.post({ type: 'reindexError', error: (err as Error).message });
    }
  }

  private detectEmbeddingTier(): string {
    if (process.env.VOYAGE_API_KEY) return 'voyage-3 (cloud)';
    if (process.env.OPENAI_API_KEY) return 'text-embedding-3-small (cloud)';
    return 'all-MiniLM-L6-v2 (local)';
  }
}
