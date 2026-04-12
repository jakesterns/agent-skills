/**
 * Settings webview — graphical panel for managing API keys and accounts
 */

import { useEffect, useState } from 'react';
import type { ExtToSettings, SecretStatus, SettingsToExt } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<SettingsToExt>();

interface AppState {
  initialized: boolean;
  secrets: SecretStatus[];
  githubSignedIn: boolean;
  libraryRoot: string;
  editingKey: string | null;
  editValue: string;
  error: string | null;
}

const INITIAL: AppState = {
  initialized: false,
  secrets: [],
  githubSignedIn: false,
  libraryRoot: '',
  editingKey: null,
  editValue: '',
  error: null,
};

const GROUP_LABELS: Record<string, string> = {
  github: 'GitHub Account',
  embedding: 'Embedding Providers',
  enterprise: 'Enterprise / Cloud',
  local: 'Local Inference',
  marketplace: 'Marketplace APIs',
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL);

  useEffect(() => {
    const unsub = subscribeToMessages<ExtToSettings>((msg) => {
      switch (msg.type) {
        case 'init':
          setState((s) => ({
            ...s,
            initialized: true,
            secrets: msg.secrets,
            githubSignedIn: msg.githubSignedIn,
            libraryRoot: msg.libraryRoot,
          }));
          break;
        case 'updated':
          setState((s) => ({
            ...s,
            secrets: msg.secrets,
            githubSignedIn: msg.githubSignedIn,
            editingKey: null,
            editValue: '',
          }));
          break;
        case 'error':
          setState((s) => ({ ...s, error: msg.message }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const handleSave = (key: string, value: string): void => {
    if (!value.trim()) return;
    vscode.postMessage({ type: 'setSecret', key, value: value.trim() });
  };

  const handleClear = (key: string): void => {
    vscode.postMessage({ type: 'clearSecret', key });
  };

  if (!state.initialized) {
    return <div className="settings-app"><div className="loading-state">Loading...</div></div>;
  }

  const groups = ['github', 'embedding', 'enterprise', 'local', 'marketplace'] as const;

  return (
    <div className="settings-app">
      <h1>Agent Skills Settings</h1>
      <p className="settings-subtitle">Library: <code>{state.libraryRoot}</code></p>

      {state.error && <div className="error-banner">{state.error}</div>}

      {/* GitHub OAuth section */}
      <section className="settings-section">
        <h2>{GROUP_LABELS.github}</h2>
        <div className="github-auth-row">
          {state.githubSignedIn ? (
            <>
              <span className="status-badge set">Signed in</span>
              <span>GitHub API rate limit: 5,000 req/hr</span>
              <button className="secondary" onClick={() => vscode.postMessage({ type: 'signOutGitHub' })}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <span className="status-badge unset">Not signed in</span>
              <span>Rate limit: 60 req/hr (sign in for 5,000)</span>
              <button onClick={() => vscode.postMessage({ type: 'signInGitHub' })}>
                Sign in with GitHub
              </button>
            </>
          )}
        </div>
      </section>

      {/* Secret groups */}
      {groups.filter(g => g !== 'github').map((group) => {
        const secrets = state.secrets.filter((s) => s.group === group);
        if (secrets.length === 0) return null;

        return (
          <section key={group} className="settings-section">
            <h2>{GROUP_LABELS[group]}</h2>
            <div className="secrets-table">
              {secrets.map((secret) => (
                <div key={secret.key} className="secret-row">
                  <div className="secret-info">
                    <span className="secret-label">{secret.label}</span>
                    <span className="secret-desc">{secret.description}</span>
                  </div>
                  <div className="secret-actions">
                    <span className={`status-badge ${secret.isSet ? 'set' : 'unset'}`}>
                      {secret.isSet ? 'Set' : 'Not set'}
                    </span>
                    {state.editingKey === secret.key ? (
                      <div className="secret-edit">
                        <input
                          type={secret.isUrl ? 'text' : 'password'}
                          value={state.editValue}
                          onChange={(e) => setState((s) => ({ ...s, editValue: e.target.value }))}
                          placeholder={secret.isUrl ? 'http://localhost:11434' : 'Paste key...'}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSave(secret.key, state.editValue);
                            if (e.key === 'Escape') setState((s) => ({ ...s, editingKey: null }));
                          }}
                        />
                        <button onClick={() => handleSave(secret.key, state.editValue)}>Save</button>
                        <button className="secondary" onClick={() => setState((s) => ({ ...s, editingKey: null }))}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="secret-buttons">
                        <button
                          className="secondary"
                          onClick={() => setState((s) => ({ ...s, editingKey: secret.key, editValue: '' }))}
                        >
                          {secret.isSet ? 'Update' : 'Set'}
                        </button>
                        {secret.isSet && (
                          <button className="danger" onClick={() => handleClear(secret.key)}>
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
