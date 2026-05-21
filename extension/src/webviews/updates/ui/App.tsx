import { useEffect, useState } from 'react';
import type { ExtToUpdates, UpdatesToExt, UpdateRow, UpdateSummary } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<UpdatesToExt>();

interface State {
  loading: string | null;
  summary: UpdateSummary | null;
  rows: UpdateRow[];
  progress: Record<string, string>;
  error: string | null;
}

const INITIAL: State = {
  loading: null,
  summary: null,
  rows: [],
  progress: {},
  error: null,
};

export function App(): JSX.Element {
  const [state, setState] = useState<State>(INITIAL);

  useEffect(() => {
    const unsub = subscribeToMessages<ExtToUpdates>((msg) => {
      switch (msg.type) {
        case 'loading':
          setState((s) => ({ ...s, loading: msg.message, error: null }));
          break;
        case 'init':
          setState((s) => ({ ...s, loading: null, summary: msg.summary, rows: msg.rows, error: null }));
          break;
        case 'updateProgress':
          setState((s) => ({
            ...s,
            progress: {
              ...s.progress,
              [msg.name]: msg.status === 'failed' && msg.error ? `failed: ${msg.error}` : msg.status,
            },
          }));
          break;
        case 'error':
          setState((s) => ({ ...s, loading: null, error: msg.message }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const safeCount = state.rows.filter((row) => row.status === 'update-available').length;

  return (
    <div className="updates-app">
      <header className="updates-header">
        <div>
          <h1>Skill Updates</h1>
          <p>Review upstream changes, local edits, and safe updates for installed skills.</p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={() => vscode.postMessage({ type: 'refresh' })}>Refresh</button>
          <button disabled={safeCount === 0} onClick={() => vscode.postMessage({ type: 'updateAllSafe' })}>
            Update {safeCount} Safe
          </button>
        </div>
      </header>

      {state.loading && <div className="notice">{state.loading}</div>}
      {state.error && <div className="error-banner">{state.error}</div>}
      {state.summary && <Summary summary={state.summary} />}

      <div className="updates-table">
        <div className="table-head">
          <span>Status</span>
          <span>Skill</span>
          <span>Message</span>
          <span>Action</span>
        </div>
        {state.rows.map((row) => (
          <div key={row.name} className="table-row">
            <span className={`status ${row.status}`}>{state.progress[row.name] ?? row.status}</span>
            <strong>{row.name}</strong>
            <span>{row.message}</span>
            <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSkill', installPath: row.installPath })}>
              Open
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Summary({ summary }: { summary: UpdateSummary }): JSX.Element {
  const items = [
    ['Installed', summary.totalInstalled],
    ['Up to date', summary.upToDate],
    ['Updates', summary.updatesAvailable],
    ['Modified', summary.locallyModified],
    ['Conflicts', summary.conflicts],
    ['Failed checks', summary.checkFailed],
  ];
  return (
    <section className="summary">
      {items.map(([label, value]) => (
        <div key={label} className="summary-item">
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </section>
  );
}
