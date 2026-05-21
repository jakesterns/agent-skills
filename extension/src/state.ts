/**
 * state.ts — Shared extension state
 *
 * A single ExtensionState object is constructed at activation time and
 * passed to every command handler and tree view provider. It owns:
 *
 *   - libraryPaths       — resolved from settings or AGENT_SKILLS_HOME
 *   - secrets            — VSCodeSecretBackend
 *   - orchestrator       — MetaOrchestrator built from settings
 *   - marketplaceCache   — in-memory cache primed by background refresh
 *   - ragIndex           — Phase 7 RAG index, lazy-loaded on first use
 *   - emitters           — EventEmitters that the tree views subscribe to
 *
 * Centralizing this state means commands and views never construct their
 * own orchestrators or paths; they always go through the same instance,
 * which keeps the in-memory caches consistent.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import type {
  LibraryPaths,
  MetaSearchReport,
  RagConfig,
  AdapterContext,
} from '@agent-skills/core';
import {
  loadMarketplaceConfig,
  resolveLibraryPaths,
  MetaOrchestrator,
  defaultUserAgent,
} from '@agent-skills/core';
import type { RagIndex } from '@agent-skills/rag';
import { createRagIndex } from '@agent-skills/rag';
import { VSCodeSecretBackend } from './secrets.js';

export class ExtensionState {
  readonly paths: LibraryPaths;
  readonly secrets: VSCodeSecretBackend;
  readonly extensionUri: vscode.Uri;
  readonly globalStorageUri: vscode.Uri;
  orchestrator: MetaOrchestrator;

  /** Last marketplace search results, primed by background refresh */
  marketplaceCache: MetaSearchReport | null = null;
  marketplaceCacheExpiresAt = 0;

  /**
   * Phase 7: RAG retrieval index. Lazy-loaded on first use because
   * constructing it loads the LanceDB native binary and (if needed)
   * the local embedding model — neither of which we want to pay for
   * on every extension activation.
   */
  private ragIndexPromise: Promise<RagIndex> | null = null;
  private ragIndexInitError: Error | null = null;

  /** Fired when the marketplace cache is refreshed */
  private readonly _onMarketplaceRefresh = new vscode.EventEmitter<void>();
  readonly onMarketplaceRefresh = this._onMarketplaceRefresh.event;

  /** Fired when the installed skill set changes (install, uninstall, restore) */
  private readonly _onInstalledChange = new vscode.EventEmitter<void>();
  readonly onInstalledChange = this._onInstalledChange.event;

  /** Fired when the RAG index finishes a bulk reindex (so the find webview can refresh) */
  private readonly _onRagIndexReady = new vscode.EventEmitter<void>();
  readonly onRagIndexReady = this._onRagIndexReady.event;

  constructor(context: vscode.ExtensionContext) {
    this.extensionUri = context.extensionUri;
    this.globalStorageUri = context.globalStorageUri;
    this.paths = resolveLibraryPaths(this.readLibraryRoot());
    this.secrets = new VSCodeSecretBackend(context.secrets);
    this.orchestrator = this.buildOrchestrator();
  }

  private buildOrchestrator(): MetaOrchestrator {
    const ctx: AdapterContext = {
      secrets: this.secrets,
      userAgent: defaultUserAgent(),
      catalogPaths: {
        bundled: join(this.extensionUri.fsPath, 'data', 'catalog.json'),
        local: this.paths.catalogFile,
      },
    };
    return new MetaOrchestrator(ctx, {
      enabledAdapters: this.readEnabledMarketplaces(),
    });
  }

  // ============================================================
  // RAG index lifecycle
  // ============================================================

  /**
   * Get (and lazily create) the RAG index. Returns null if construction
   * has previously failed — callers should fall back gracefully and show
   * the error via `getRagIndexError()`.
   */
  async getRagIndex(): Promise<RagIndex | null> {
    if (this.ragIndexInitError) return null;
    if (!this.ragIndexPromise) {
      this.ragIndexPromise = this.createRagIndex().catch((err: Error) => {
        this.ragIndexInitError = err;
        throw err;
      });
    }
    try {
      return await this.ragIndexPromise;
    } catch {
      return null;
    }
  }

  /** The error from the most recent RAG initialization attempt, if any */
  getRagIndexError(): Error | null {
    return this.ragIndexInitError;
  }

  /** Force the next getRagIndex() to rebuild from scratch (e.g. after model swap) */
  resetRagIndex(): void {
    this.ragIndexPromise = null;
    this.ragIndexInitError = null;
  }

  fireRagIndexReady(): void {
    this._onRagIndexReady.fire();
  }

  /**
   * Resolve the RAG model cache directory. If the extension ships with a
   * bundled model under `dist/models/`, point xenova/transformers there.
   * Otherwise fall back to a per-machine cache under the library root,
   * which causes the model to download on first use.
   */
  getRagModelCacheDir(): string {
    return join(this.extensionUri.fsPath, 'dist', 'models');
  }

  private async createRagIndex(): Promise<RagIndex> {
    const config = loadMarketplaceConfig(this.paths);
    const ragConfig: RagConfig = config.rag ?? {
      enabled: true,
      default_model: 'auto',
      chunk_size: 512,
      chunk_overlap: 50,
      min_score: 0.3,
    };

    return createRagIndex({
      paths: this.paths,
      secrets: this.secrets,
      config: ragConfig,
      modelCacheDir: this.getRagModelCacheDir(),
    });
  }

  /**
   * Read the configured library root override. Empty string falls through
   * to AGENT_SKILLS_HOME / ~/.agent-skills/.
   */
  private readLibraryRoot(): string | undefined {
    const config = vscode.workspace.getConfiguration('agentSkills');
    const root = config.get<string>('libraryRoot', '').trim();
    return root.length > 0 ? root : undefined;
  }

  private readEnabledMarketplaces(): string[] {
    const config = vscode.workspace.getConfiguration('agentSkills');
    return config.get<string[]>('enabledMarketplaces', [
      'anthropic',
      'vercel',
      'skillsmp',
      'github',
      'github-catalog',
    ]);
  }

  readBackgroundRefreshTtlMs(): number {
    const config = vscode.workspace.getConfiguration('agentSkills');
    const minutes = config.get<number>('backgroundRefreshTtlMinutes', 60);
    return Math.max(minutes, 5) * 60 * 1000;
  }

  isBackgroundRefreshEnabled(): boolean {
    const config = vscode.workspace.getConfiguration('agentSkills');
    return config.get<boolean>('backgroundRefresh', true);
  }

  /**
   * Rebuild the orchestrator. Called when the user changes the
   * enabledMarketplaces setting.
   */
  rebuildOrchestrator(): void {
    this.orchestrator = this.buildOrchestrator();
    this.invalidateMarketplaceCache();
  }

  setMarketplaceCache(report: MetaSearchReport): void {
    this.marketplaceCache = report;
    this.marketplaceCacheExpiresAt = Date.now() + this.readBackgroundRefreshTtlMs();
    this._onMarketplaceRefresh.fire();
  }

  invalidateMarketplaceCache(): void {
    this.marketplaceCache = null;
    this.marketplaceCacheExpiresAt = 0;
    this._onMarketplaceRefresh.fire();
  }

  fireInstalledChange(): void {
    this._onInstalledChange.fire();
  }

  isMarketplaceCacheFresh(): boolean {
    return this.marketplaceCache !== null && Date.now() < this.marketplaceCacheExpiresAt;
  }

  dispose(): void {
    this._onMarketplaceRefresh.dispose();
    this._onInstalledChange.dispose();
    this._onRagIndexReady.dispose();
    // Best-effort RAG cleanup
    if (this.ragIndexPromise) {
      void this.ragIndexPromise
        .then((idx) => idx.close())
        .catch(() => undefined);
    }
  }
}
