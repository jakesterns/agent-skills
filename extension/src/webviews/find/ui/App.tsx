/**
 * App.tsx — Find webview root component
 *
 * Three modes the user can land in:
 *
 *   1. Runtime not installed → show the install prompt with the size
 *      disclaimer ("~120 MB one-time download")
 *   2. Runtime installed but index empty → show the reindex CTA
 *   3. Ready → show the search input + result cards
 *
 * The mode is driven by `state.status.ready` and `state.status.chunkCount`
 * which the controller pushes via `init` and `runtimeStatus` messages.
 */

import { useEffect, useState } from 'react';
import type {
  ExtToFind,
  FindResultRow,
  FindRuntimeStatus,
  FindToExt,
} from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';
import { ResultCard } from './ResultCard.js';
import { RuntimePanel } from './RuntimePanel.js';

const vscode = getVsCodeApi<FindToExt>();

interface AppState {
  initialized: boolean;
  status: FindRuntimeStatus | null;
  loading: boolean;
  reindexing: boolean;
  query: string;
  lastQuery: string;
  results: FindResultRow[];
  error: string | null;
  typeFilter: 'skill' | 'reference' | 'any';
  limit: number;
}

const INITIAL_STATE: AppState = {
  initialized: false,
  status: null,
  loading: false,
  reindexing: false,
  query: '',
  lastQuery: '',
  results: [],
  error: null,
  typeFilter: 'any',
  limit: 10,
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  useEffect(() => {
    const unsubscribe = subscribeToMessages<ExtToFind>((msg) => {
      switch (msg.type) {
        case 'init':
        case 'runtimeStatus':
          setState((s) => ({ ...s, initialized: true, status: msg.status }));
          break;

        case 'searchStart':
          setState((s) => ({ ...s, loading: true, error: null }));
          break;

        case 'searchResults':
          setState((s) => ({
            ...s,
            loading: false,
            results: msg.results,
            lastQuery: msg.query,
            error: null,
          }));
          break;

        case 'searchError':
          setState((s) => ({ ...s, loading: false, error: msg.error }));
          break;

        case 'reindexStart':
          setState((s) => ({ ...s, reindexing: true, error: null }));
          break;

        case 'reindexComplete':
          setState((s) => ({
            ...s,
            reindexing: false,
            error:
              msg.failed > 0
                ? `Indexed ${msg.indexed} item(s), ${msg.failed} failed`
                : null,
          }));
          break;

        case 'reindexError':
          setState((s) => ({
            ...s,
            reindexing: false,
            error: msg.error,
          }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  const handleSearch = (): void => {
    if (!state.query.trim()) return;
    vscode.postMessage({
      type: 'search',
      query: state.query,
      limit: state.limit,
      typeFilter: state.typeFilter,
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      handleSearch();
    }
  };

  const handleReindex = (): void => {
    vscode.postMessage({ type: 'reindex' });
  };

  const handleInstallRuntime = (): void => {
    vscode.postMessage({ type: 'installRuntime' });
  };

  const handleOpen = (installPath: string): void => {
    vscode.postMessage({ type: 'openSkill', installPath });
  };

  const handleCopy = (installPath: string): void => {
    vscode.postMessage({ type: 'copyPath', installPath });
  };

  if (!state.initialized || !state.status) {
    return <div className="find-app loading">Loading…</div>;
  }

  return (
    <div className="find-app">
      <RuntimePanel
        status={state.status}
        reindexing={state.reindexing}
        onReindex={handleReindex}
        onInstallRuntime={handleInstallRuntime}
      />

      {state.status.ready && (
        <>
          <header className="find-search-bar">
            <input
              type="search"
              placeholder="Find a skill by what it does (e.g. 'review my typescript pull request')"
              value={state.query}
              onChange={(e) => setState((s) => ({ ...s, query: e.target.value }))}
              onKeyDown={handleKeyDown}
              autoFocus
            />
            <select
              value={state.typeFilter}
              onChange={(e) =>
                setState((s) => ({
                  ...s,
                  typeFilter: e.target.value as AppState['typeFilter'],
                }))
              }
              aria-label="Filter by type"
            >
              <option value="any">All</option>
              <option value="skill">Skills only</option>
              <option value="reference">References only</option>
            </select>
            <button onClick={handleSearch} disabled={state.loading || !state.query.trim()}>
              {state.loading ? <div className="spinner" /> : 'Search'}
            </button>
          </header>

          {state.error && <div className="error-banner">{state.error}</div>}

          {state.loading && (
            <div className="loading-state">
              <div className="spinner" />
              <span>Embedding query and searching…</span>
            </div>
          )}

          {!state.loading && state.results.length === 0 && state.lastQuery && (
            <div className="empty-state">
              <p>No matches for "{state.lastQuery}".</p>
              <p>Try a different phrasing or rebuild the index.</p>
            </div>
          )}

          {!state.loading && state.results.length === 0 && !state.lastQuery && (
            <div className="empty-state">
              <p>Type a natural-language query and press Enter.</p>
              <p className="dim">
                The query is embedded with the same model used to index your skills, so
                the best matches surface first.
              </p>
            </div>
          )}

          {state.results.length > 0 && (
            <div className="result-list">
              <p className="result-count">
                {state.results.length} result(s) for "{state.lastQuery}"
              </p>
              {state.results.map((result, idx) => (
                <ResultCard
                  key={`${result.type}:${result.installPath}:${idx}`}
                  rank={idx + 1}
                  result={result}
                  onOpen={handleOpen}
                  onCopy={handleCopy}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
