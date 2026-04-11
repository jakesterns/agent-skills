/**
 * App.tsx — Marketplace search webview root component
 *
 * Three-panel layout:
 *
 *   ┌─────────────────────────────────────────────┐
 *   │  [Search box]              [Refresh] [Filter]│
 *   ├─────────────────────────────────────────────┤
 *   │  Adapter status row                          │
 *   │  ✓ anthropic 73ms · ✓ vercel 730ms · ...    │
 *   ├─────────────────────────────────────────────┤
 *   │                                              │
 *   │  Result cards (one per skill)                │
 *   │                                              │
 *   └─────────────────────────────────────────────┘
 *
 * Communication with the extension host:
 *   - On mount: post `{ type: 'ready' }` to request the cached results
 *   - On search: post `{ type: 'search', query }` and wait for `searchResults`
 *   - On install click: post `{ type: 'install', result, category }`
 */

import { useEffect, useMemo, useState } from 'react';
import type { MetaSearchReport, MetaSearchResult, SkillCategory } from '@agent-skills/core';
import type { ExtToMarketplace, FilterOptions, MarketplaceToExt, SearchFilters } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';
import { ResultCard } from './ResultCard.js';
import { AdapterStatusRow } from './AdapterStatusRow.js';
import { SearchBar } from './SearchBar.js';
import { FilterPanel } from './FilterPanel.js';

const vscode = getVsCodeApi<MarketplaceToExt>();

interface AppState {
  initialized: boolean;
  loading: boolean;
  query: string;
  report: MetaSearchReport | null;
  categories: SkillCategory[];
  enabledMarketplaces: string[];
  marketplaceFilter: string | null;
  filterOptions: FilterOptions | null;
  filters: SearchFilters;
  error: string | null;
}

const INITIAL_STATE: AppState = {
  initialized: false,
  loading: false,
  query: '',
  report: null,
  categories: [],
  enabledMarketplaces: [],
  marketplaceFilter: null,
  filterOptions: null,
  filters: {},
  error: null,
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  // Subscribe to extension-host messages
  useEffect(() => {
    const unsubscribe = subscribeToMessages<ExtToMarketplace>((msg) => {
      switch (msg.type) {
        case 'init':
          setState((s) => ({
            ...s,
            initialized: true,
            report: msg.cache,
            categories: msg.categories,
            enabledMarketplaces: msg.enabledMarketplaces,
            filterOptions: msg.filterOptions ?? null,
          }));
          break;
        case 'searchStart':
          setState((s) => ({ ...s, loading: true, query: msg.query, error: null }));
          break;
        case 'searchResults':
          setState((s) => ({ ...s, loading: false, report: msg.report, error: null }));
          break;
        case 'searchError':
          setState((s) => ({ ...s, loading: false, error: msg.error }));
          break;
      }
    });

    vscode.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  const handleSearch = (query: string): void => {
    const hasFilters = Object.keys(state.filters).length > 0;
    if (!query.trim() && !hasFilters) return;
    vscode.postMessage({
      type: 'search',
      query: query || '',
      filters: hasFilters ? state.filters : undefined,
    });
  };

  const handleFilterChange = (filters: SearchFilters): void => {
    setState((s) => ({ ...s, filters }));
    // Auto-search when filters change
    const hasFilters = Object.keys(filters).length > 0;
    if (state.query || hasFilters) {
      vscode.postMessage({
        type: 'search',
        query: state.query || '',
        filters: hasFilters ? filters : undefined,
      });
    }
  };

  const handleRefresh = (): void => {
    vscode.postMessage({ type: 'refreshAll' });
  };

  const handleInstall = (result: MetaSearchResult, category: string): void => {
    vscode.postMessage({ type: 'install', result, category });
  };

  const handleOpenDetail = (result: MetaSearchResult): void => {
    vscode.postMessage({ type: 'openSkillDetail', result });
  };

  const filteredResults = useMemo(() => {
    if (!state.report) return [];
    if (!state.marketplaceFilter) return state.report.results;
    return state.report.results.filter((r) => r.marketplace === state.marketplaceFilter);
  }, [state.report, state.marketplaceFilter]);

  return (
    <div className="marketplace-app">
      <header className="marketplace-header">
        <SearchBar
          query={state.query}
          loading={state.loading}
          onSearch={handleSearch}
          onRefresh={handleRefresh}
        />
      </header>

      {state.filterOptions && (
        <FilterPanel
          options={state.filterOptions}
          filters={state.filters}
          onChange={handleFilterChange}
        />
      )}

      {state.report && (
        <AdapterStatusRow
          report={state.report}
          activeFilter={state.marketplaceFilter}
          onFilterChange={(id) =>
            setState((s) => ({
              ...s,
              marketplaceFilter: s.marketplaceFilter === id ? null : id,
            }))
          }
        />
      )}

      {state.error && <div className="error-banner">{state.error}</div>}

      <main className="marketplace-results">
        {!state.initialized && <div className="empty-state">Loading…</div>}

        {state.initialized && !state.report && !state.loading && (
          <div className="empty-state">
            <p>No data yet.</p>
            <p>Type a query and press Enter, or click Refresh to prime the cache.</p>
          </div>
        )}

        {state.loading && (
          <div className="loading-state">
            <div className="spinner" />
            <span>Searching marketplaces…</span>
          </div>
        )}

        {state.report && filteredResults.length === 0 && !state.loading && (
          <div className="empty-state">
            <p>No results for this filter.</p>
          </div>
        )}

        {filteredResults.map((result) => (
          <ResultCard
            key={`${result.marketplace}:${result.id}`}
            result={result}
            categories={state.categories}
            onInstall={handleInstall}
            onOpenDetail={handleOpenDetail}
          />
        ))}
      </main>
    </div>
  );
}
