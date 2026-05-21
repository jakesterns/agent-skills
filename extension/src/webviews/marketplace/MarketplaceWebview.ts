/**
 * MarketplaceWebview.ts — Extension-host controller for the marketplace UI
 *
 * Owns a single panel instance (so reopening the command brings the existing
 * panel to the foreground instead of creating a duplicate). Forwards search
 * requests from the React UI to the meta orchestrator and pushes results
 * back via postMessage.
 *
 * Lifecycle:
 *   1. activate command runs MarketplaceWebview.show()
 *   2. show() either reveals the existing panel or constructs a new one
 *   3. The React UI sends `{ type: 'ready' }` after mount
 *   4. The controller responds with `{ type: 'init', cache, categories, ... }`
 *      so the UI shows the background-refresh cache immediately
 *   5. Search inputs trigger orchestrator.searchAll() and the results are
 *      streamed back as `searchResults` messages
 */

import * as vscode from 'vscode';
import { readManifest, GitHubCatalogAdapter } from '@agent-skills/core';
import { BasePanel } from '../BasePanel.js';
import type { ExtToMarketplace, FilterOptions, MarketplaceToExt, SearchFilters } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { runBackgroundRefresh } from '../../backgroundRefresh.js';
import { commandInstallFromSearchResult } from '../../commands/install.js';
import { SkillDetailWebview } from '../skill-detail/SkillDetailWebview.js';
import { queryMetadata, recordInsightEvent } from '../../insights.js';

export class MarketplaceWebview extends BasePanel<MarketplaceToExt, ExtToMarketplace> {
  private static current: MarketplaceWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState, initialQuery?: string): void {
    if (MarketplaceWebview.current) {
      MarketplaceWebview.current.reveal();
      if (initialQuery) {
        void MarketplaceWebview.current.runSearch(initialQuery);
      }
      return;
    }
    MarketplaceWebview.current = new MarketplaceWebview(context, state, initialQuery);
  }

  constructor(
    private readonly hostContext: vscode.ExtensionContext,
    private readonly state: ExtensionState,
    private readonly initialQuery?: string,
  ) {
    const context = hostContext;
    super(context, {
      viewType: 'agentSkills.marketplace',
      title: 'Agent Skills Marketplace',
      bundleName: 'marketplace',
    });

    // When the panel disposes, clear the static singleton
    this.panel.onDidDispose(() => {
      if (MarketplaceWebview.current === this) {
        MarketplaceWebview.current = undefined;
      }
    });

    // Re-render the UI whenever the marketplace cache changes
    this.track(state.onMarketplaceRefresh(() => {
      this.sendInit();
    }));
  }

  protected async handleMessage(msg: MarketplaceToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.sendInit();
        if (this.initialQuery) {
          await this.runSearch(this.initialQuery);
        }
        break;

      case 'search':
        await this.runSearch(msg.query, msg.filters);
        break;

      case 'refreshAll':
        try {
          await runBackgroundRefresh(this.state);
          // The state listener fires onMarketplaceRefresh which calls sendInit()
        } catch (err) {
          this.post({ type: 'searchError', error: (err as Error).message });
        }
        break;

      case 'install':
        // Pass the category the user already selected in the marketplace UI
        // so they don't get re-prompted for it.
        await commandInstallFromSearchResult(this.state, msg.result, msg.category);
        break;

      case 'openSkillDetail':
        SkillDetailWebview.show(this.hostContext, this.state, msg.result);
        break;
    }
  }

  // ============================================================
  // Internals
  // ============================================================

  private sendInit(): void {
    let categories: ReturnType<typeof readManifest>['categories'] = [];
    try {
      categories = readManifest(this.state.paths.manifest).categories;
    } catch {
      categories = [];
    }

    // Extract filter options from the catalog adapter if available
    let filterOptions: FilterOptions | null = null;
    const catalogAdapter = this.state.orchestrator.getAdapter('github-catalog');
    if (catalogAdapter && 'getFilterOptions' in catalogAdapter) {
      filterOptions = (catalogAdapter as GitHubCatalogAdapter).getFilterOptions();
    }

    this.post({
      type: 'init',
      cache: this.state.marketplaceCache,
      categories,
      enabledMarketplaces: this.state.orchestrator.listAdapters().map((a) => a.id),
      filterOptions,
    });
  }

  private async runSearch(query: string, filters?: SearchFilters): Promise<void> {
    this.post({ type: 'searchStart', query });
    try {
      const report = await this.state.orchestrator.searchAll({
        query,
        limit: 50,
        ...(filters ?? {}),
      });
      await recordInsightEvent(this.state, {
        type: 'marketplace-search',
        ...queryMetadata(query),
        resultCount: report.results.length,
      });
      this.post({ type: 'searchResults', report });
    } catch (err) {
      this.post({ type: 'searchError', error: (err as Error).message });
    }
  }
}
