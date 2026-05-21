import { useEffect, useState } from 'react';
import type {
  BridgeStatusRow,
  ExtToWelcome,
  RecommendationGroup,
  WelcomeToExt,
  WorkspaceSignal,
} from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';
import type { MetaSearchResult } from '@agent-skills/core';

const vscode = getVsCodeApi<WelcomeToExt>();

interface State {
  initialized: boolean;
  loading: string | null;
  libraryRoot: string;
  bridgeStatuses: BridgeStatusRow[];
  workspaceSignals: WorkspaceSignal[];
  recommendations: RecommendationGroup[];
  error: string | null;
}

const INITIAL: State = {
  initialized: false,
  loading: null,
  libraryRoot: '',
  bridgeStatuses: [],
  workspaceSignals: [],
  recommendations: [],
  error: null,
};

const STARTER_PACKS = [
  { label: 'Frontend', query: 'react typescript frontend accessibility testing' },
  { label: 'Backend', query: 'api database backend python node code review' },
  { label: 'DevOps', query: 'docker kubernetes terraform github actions deployment' },
  { label: 'Security', query: 'security audit vulnerability code review secrets' },
  { label: 'Data', query: 'dbt sql analytics data warehouse testing' },
];

export function App(): JSX.Element {
  const [state, setState] = useState<State>(INITIAL);

  useEffect(() => {
    const unsub = subscribeToMessages<ExtToWelcome>((msg) => {
      switch (msg.type) {
        case 'loading':
          setState((s) => ({ ...s, loading: msg.message, error: null }));
          break;
        case 'init':
          setState({
            initialized: true,
            loading: null,
            libraryRoot: msg.libraryRoot,
            bridgeStatuses: msg.bridgeStatuses,
            workspaceSignals: msg.workspaceSignals,
            recommendations: msg.recommendations,
            error: null,
          });
          break;
        case 'error':
          setState((s) => ({ ...s, loading: null, error: msg.message }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const configured = state.bridgeStatuses.filter((row) => row.status === 'configured').length;
  const needsRepair = state.bridgeStatuses.some((row) => row.status === 'available' || row.status === 'stale');

  return (
    <div className="welcome-app">
      <header className="hero">
        <div>
          <p className="eyebrow">Agent Skills</p>
          <h1>Install skills once. Use them across your coding agents.</h1>
          <p className="subtitle">
            Browse trusted skills, wire them into your tools, and find the right one from inside the repo you are already working in.
          </p>
        </div>
        <div className="hero-actions">
          <button onClick={() => vscode.postMessage({ type: 'openMarketplace' })}>Browse Marketplace</button>
          <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSettings' })}>Settings</button>
        </div>
      </header>

      {state.loading && <div className="notice">{state.loading}</div>}
      {state.error && <div className="error-banner">{state.error}</div>}

      <section className="band setup-grid">
        <div className="setup-card">
          <h2>Setup</h2>
          <ol>
            <li>Pick a starter pack or use workspace recommendations.</li>
            <li>Inspect scan and trust details before installing.</li>
            <li>Let your agent discover installed skills through the MCP bridge.</li>
          </ol>
        </div>
        <div className="setup-card">
          <h2>Library</h2>
          <code>{state.libraryRoot || 'Loading...'}</code>
          <div className="inline-actions">
            <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSkillfile' })}>Skillfile</button>
            <button className="secondary" onClick={() => vscode.postMessage({ type: 'refresh' })}>Refresh</button>
          </div>
        </div>
        <div className="setup-card">
          <h2>Agent Bridges</h2>
          <p>{configured} of {state.bridgeStatuses.length} bridge targets configured.</p>
          {needsRepair && <button onClick={() => vscode.postMessage({ type: 'repairBridges' })}>Repair Bridges</button>}
        </div>
      </section>

      <section className="band">
        <div className="section-heading">
          <h2>Starter Packs</h2>
          <p>Search by role when you are not sure which skill to install first.</p>
        </div>
        <div className="pack-grid">
          {STARTER_PACKS.map((pack) => (
            <button
              key={pack.label}
              className="pack-button"
              onClick={() => vscode.postMessage({ type: 'openMarketplace', query: pack.query })}
            >
              {pack.label}
            </button>
          ))}
        </div>
      </section>

      <section className="band">
        <div className="section-heading">
          <h2>Bridge Health</h2>
          <p>Detected tools and the Agent Skills connection status.</p>
        </div>
        <div className="bridge-list">
          {state.bridgeStatuses.map((row) => (
            <div key={row.id} className="bridge-row">
              <span className={`status-dot ${row.status}`} />
              <div>
                <strong>{row.label}</strong>
                <p>{row.detail}</p>
              </div>
              <span className={`status-pill ${row.status}`}>{row.status}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="band">
        <div className="section-heading">
          <h2>Workspace Recommendations</h2>
          <p>{recommendationIntro(state.workspaceSignals, state.recommendations)}</p>
        </div>
        {state.recommendations.length === 0 && !state.loading ? (
          <div className="empty-state">No catalog recommendations yet. Open the marketplace to search manually.</div>
        ) : (
          state.recommendations.map((group) => (
            <RecommendationSection key={group.id} group={group} />
          ))
        )}
      </section>
    </div>
  );
}

function RecommendationSection({ group }: { group: RecommendationGroup }): JSX.Element {
  return (
    <div className="recommendation-group">
      <div className="group-header">
        <div>
          <h3>{group.title}</h3>
          <p>{group.reason}</p>
        </div>
        <button className="secondary" onClick={() => vscode.postMessage({ type: 'openMarketplace', query: group.query })}>More</button>
      </div>
      <div className="recommendation-grid">
        {group.results.map((result) => (
          <RecommendationCard key={`${result.marketplace}:${result.id}`} result={result} />
        ))}
      </div>
    </div>
  );
}

function RecommendationCard({ result }: { result: MetaSearchResult }): JSX.Element {
  const category = result.category || 'code-quality';
  return (
    <article className="recommendation-card">
      <div className="card-meta">
        <span>{result.marketplace}</span>
        {result.stars !== undefined && <span>{result.stars.toLocaleString()} stars</span>}
      </div>
      <h4>{result.name}</h4>
      <p>{truncate(result.description || 'No description available.', 150)}</p>
      <div className="card-actions">
        <button onClick={() => vscode.postMessage({ type: 'openDetail', result })}>Details</button>
        <button className="secondary" onClick={() => vscode.postMessage({ type: 'install', result, category })}>Install</button>
      </div>
    </article>
  );
}

function recommendationIntro(signals: WorkspaceSignal[], recommendations: RecommendationGroup[]): string {
  if (signals.length > 0) {
    return `Detected ${signals.map((s) => s.label).join(', ')} and found ${recommendations.length} matching groups.`;
  }
  return 'No workspace-specific stack detected yet, so these recommendations start with general starter packs.';
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}...`;
}
