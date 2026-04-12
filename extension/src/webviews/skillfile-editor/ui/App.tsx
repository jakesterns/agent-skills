/**
 * Skillfile Editor webview — visual manager for Skillfile entries
 */

import { useEffect, useState } from 'react';
import type { ExtToSkillfileEditor, SkillfileEditorToExt, SkillfileRow } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<SkillfileEditorToExt>();

interface AppState {
  initialized: boolean;
  rows: SkillfileRow[];
  totals: { ok: number; pending: number; failed: number; drift: number };
  addSource: string;
  addFlags: string;
  restoring: Set<string>;
  error: string | null;
}

const INITIAL: AppState = {
  initialized: false,
  rows: [],
  totals: { ok: 0, pending: 0, failed: 0, drift: 0 },
  addSource: '',
  addFlags: '',
  restoring: new Set(),
  error: null,
};

const STATUS_ICONS: Record<string, string> = {
  OK: '✅',
  PEND: '⏳',
  FAIL: '❌',
  DRIFT: '🔄',
  SKIP: '⏭️',
};

const STATUS_COLORS: Record<string, string> = {
  OK: 'var(--vscode-testing-iconPassed, #388a34)',
  PEND: 'var(--vscode-charts-yellow, #cca700)',
  FAIL: 'var(--vscode-testing-iconFailed, #f44)',
  DRIFT: 'var(--vscode-charts-blue, #3794ff)',
  SKIP: 'var(--vscode-descriptionForeground)',
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL);

  useEffect(() => {
    const unsub = subscribeToMessages<ExtToSkillfileEditor>((msg) => {
      switch (msg.type) {
        case 'init':
        case 'updated':
          setState((s) => ({
            ...s,
            initialized: true,
            rows: msg.rows,
            totals: msg.totals,
            restoring: new Set(),
            error: null,
          }));
          break;
        case 'restoreProgress':
          setState((s) => {
            const restoring = new Set(s.restoring);
            if (msg.status === 'installing') restoring.add(msg.name);
            else restoring.delete(msg.name);
            return { ...s, restoring };
          });
          break;
        case 'error':
          setState((s) => ({ ...s, error: msg.message }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const handleAdd = (): void => {
    if (!state.addSource.trim()) return;
    vscode.postMessage({
      type: 'addEntry',
      source: state.addSource.trim(),
      flags: state.addFlags.trim(),
    });
    setState((s) => ({ ...s, addSource: '', addFlags: '' }));
  };

  const handleRemove = (name: string): void => {
    vscode.postMessage({ type: 'removeEntry', name });
  };

  const handleRestoreAll = (): void => {
    vscode.postMessage({ type: 'restore' });
  };

  const handleRestoreOne = (name: string): void => {
    vscode.postMessage({ type: 'restore', names: [name] });
  };

  if (!state.initialized) {
    return <div className="skillfile-app"><div className="loading-state">Loading...</div></div>;
  }

  const pendingCount = state.rows.filter((r) => r.status === 'PEND' || r.status === 'FAIL').length;

  return (
    <div className="skillfile-app">
      <header className="skillfile-header">
        <h1>Skillfile Editor</h1>
        <div className="skillfile-actions">
          <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSkillfile' })}>
            Open Raw Skillfile
          </button>
          {pendingCount > 0 && (
            <button onClick={handleRestoreAll}>
              Restore {pendingCount} Pending
            </button>
          )}
        </div>
      </header>

      {/* Status summary */}
      <div className="status-summary">
        <span className="status-pill" style={{ background: STATUS_COLORS.OK }}>
          {state.totals.ok} installed
        </span>
        {state.totals.pending > 0 && (
          <span className="status-pill" style={{ background: STATUS_COLORS.PEND }}>
            {state.totals.pending} pending
          </span>
        )}
        {state.totals.failed > 0 && (
          <span className="status-pill" style={{ background: STATUS_COLORS.FAIL }}>
            {state.totals.failed} failed
          </span>
        )}
        {state.totals.drift > 0 && (
          <span className="status-pill" style={{ background: STATUS_COLORS.DRIFT }}>
            {state.totals.drift} drifted
          </span>
        )}
      </div>

      {state.error && <div className="error-banner">{state.error}</div>}

      {/* Add entry form */}
      <div className="add-entry-form">
        <input
          type="text"
          value={state.addSource}
          onChange={(e) => setState((s) => ({ ...s, addSource: e.target.value }))}
          placeholder="Source (e.g. mongodb@anthropic, https://github.com/...)"
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        />
        <input
          type="text"
          value={state.addFlags}
          onChange={(e) => setState((s) => ({ ...s, addFlags: e.target.value }))}
          placeholder="Flags (e.g. --category=database --ref=v1.0)"
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        />
        <button onClick={handleAdd} disabled={!state.addSource.trim()}>Add</button>
      </div>

      {/* Entry table */}
      {state.rows.length === 0 ? (
        <div className="empty-state">
          <p>No entries in the Skillfile yet.</p>
          <p>Add entries above or install skills from the marketplace.</p>
        </div>
      ) : (
        <table className="skillfile-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Name</th>
              <th>Type</th>
              <th>Category</th>
              <th>Path</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {state.rows.map((row) => (
              <tr key={row.name} className={`status-${row.status.toLowerCase()}`}>
                <td>
                  <span title={row.status}>{STATUS_ICONS[row.status] ?? '?'}</span>
                </td>
                <td className="name-cell">{row.name}</td>
                <td>{row.type}</td>
                <td>{row.category}</td>
                <td className="path-cell"><code>{row.installPath || '—'}</code></td>
                <td className="actions-cell">
                  {(row.status === 'PEND' || row.status === 'FAIL') && (
                    <button
                      className="small"
                      onClick={() => handleRestoreOne(row.name)}
                      disabled={state.restoring.has(row.name)}
                    >
                      {state.restoring.has(row.name) ? 'Installing...' : 'Install'}
                    </button>
                  )}
                  <button className="small danger" onClick={() => handleRemove(row.name)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
