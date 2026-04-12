/**
 * Skill Detail webview — interactive install workflow
 *
 * Layout:
 *
 *   ┌─────────────────────────────────────┐
 *   │ HEADER: name, marketplace, trust    │
 *   ├─────────────────────────────────────┤
 *   │ DESCRIPTION + tags + repo            │
 *   ├─────────────────────────────────────┤
 *   │ INSTALL FORM:                        │
 *   │  Category: [dropdown]                │
 *   │  Subcategory: (auto) | [override]    │
 *   │  Providers: [checkboxes]             │
 *   │  [Scan first]   [Install now]        │
 *   ├─────────────────────────────────────┤
 *   │ SCAN RESULTS (after Scan clicked)    │
 *   │  • Frontmatter: ✓ valid              │
 *   │  • Patterns: 2 warnings              │
 *   │  • Provenance: ★ 1247 / 2 months ago │
 *   │  Final: WARN                         │
 *   ├─────────────────────────────────────┤
 *   │ INSTALL PROGRESS (after Install)     │
 *   │  [25%] Fetching...                   │
 *   └─────────────────────────────────────┘
 */

import { useEffect, useState } from 'react';
import type {
  CategorizationResult,
  InstallResult,
  MetaSearchResult,
  ProvenanceReport,
  ScanReport,
  SkillCategory,
} from '@agent-skills/core';
import type { ExtToSkillDetail, SkillDetailToExt } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<SkillDetailToExt>();

interface AppState {
  initialized: boolean;
  result: MetaSearchResult | null;
  categories: SkillCategory[];
  defaultProviders: string[];
  selectedCategory: string;
  customCategory: string;
  selectedProviders: string[];
  scanRunning: boolean;
  scanReport: ScanReport | null;
  provenanceReport: ProvenanceReport | null;
  installRunning: boolean;
  installProgress: { message: string; percent: number } | null;
  installResult: InstallResult | null;
  categorization: CategorizationResult | null;
}

const NEW_CATEGORY_SENTINEL = '__new__';

const INITIAL_STATE: AppState = {
  initialized: false,
  result: null,
  categories: [],
  defaultProviders: [],
  selectedCategory: '',
  customCategory: '',
  selectedProviders: [],
  scanRunning: false,
  scanReport: null,
  provenanceReport: null,
  installRunning: false,
  installProgress: null,
  installResult: null,
  categorization: null,
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  useEffect(() => {
    const unsubscribe = subscribeToMessages<ExtToSkillDetail>((msg) => {
      switch (msg.type) {
        case 'init':
          setState((s) => ({
            ...s,
            initialized: true,
            result: msg.result,
            categories: msg.categories,
            defaultProviders: msg.defaultProviders,
            selectedCategory: msg.result.category ?? msg.categories[0]?.name ?? '',
            selectedProviders: msg.defaultProviders,
          }));
          break;
        case 'scanStarted':
          setState((s) => ({ ...s, scanRunning: true, scanReport: null, provenanceReport: null }));
          break;
        case 'scanComplete':
          setState((s) => ({
            ...s,
            scanRunning: false,
            scanReport: msg.scanReport,
            provenanceReport: msg.provenanceReport,
          }));
          break;
        case 'installStarted':
          setState((s) => ({
            ...s,
            installRunning: true,
            installProgress: { message: 'Starting…', percent: 0 },
            installResult: null,
          }));
          break;
        case 'installProgress':
          setState((s) => ({
            ...s,
            installProgress: { message: msg.message, percent: msg.percent },
          }));
          break;
        case 'installComplete':
          setState((s) => ({
            ...s,
            installRunning: false,
            installResult: msg.result,
          }));
          break;
        case 'categorizationPreview':
          setState((s) => ({ ...s, categorization: msg.result }));
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  const handleScan = (): void => {
    vscode.postMessage({ type: 'scan' });
  };

  const resolveCategory = (): string => {
    return state.selectedCategory === NEW_CATEGORY_SENTINEL
      ? state.customCategory.trim()
      : state.selectedCategory;
  };

  const handleInstall = (): void => {
    const category = resolveCategory();
    if (!category) return;
    vscode.postMessage({
      type: 'install',
      category,
      providers: state.selectedProviders,
    });
  };

  const handleForceInstall = (): void => {
    const category = resolveCategory();
    if (!category) return;
    vscode.postMessage({
      type: 'install',
      category,
      providers: state.selectedProviders,
      force: true,
    });
  };

  const toggleProvider = (provider: string): void => {
    setState((s) => ({
      ...s,
      selectedProviders: s.selectedProviders.includes(provider)
        ? s.selectedProviders.filter((p) => p !== provider)
        : [...s.selectedProviders, provider],
    }));
  };

  if (!state.initialized || !state.result) {
    return <div className="skill-detail-app loading">Loading…</div>;
  }

  const result = state.result;
  const trustTier = trustTierFromScore(result.trustScore ?? 0);
  const installSucceeded = state.installResult?.success === true;
  const installFailed = state.installResult && !state.installResult.success;

  return (
    <div className="skill-detail-app">
      {/* Header */}
      <header className="skill-detail-header">
        <div className="skill-detail-header-row">
          <span className={`trust-badge ${trustTier}`}>{trustTier.replace('-', ' ')}</span>
          <span className="skill-detail-marketplace">{result.marketplace}</span>
          {result.stars !== undefined && (
            <span className="skill-detail-stars">★ {result.stars.toLocaleString()}</span>
          )}
        </div>
        <h1 className="skill-detail-name">{result.name}</h1>
        {result.description && <p className="skill-detail-description">{result.description}</p>}
        {result.repo && (
          <code className="skill-detail-repo">
            {result.repo.replace(/\.git$/, '').replace(/^https?:\/\//, '')}
          </code>
        )}
        {result.tags && result.tags.length > 0 && (
          <div className="skill-detail-tags">
            {result.tags.map((tag) => (
              <span key={tag} className="tag">
                {tag}
              </span>
            ))}
          </div>
        )}
      </header>

      {/* Install form */}
      <section className="skill-detail-section">
        <h2>Install</h2>
        <div className="form-row">
          <label htmlFor="category">Category</label>
          <select
            id="category"
            value={state.selectedCategory}
            onChange={(e) => setState((s) => ({ ...s, selectedCategory: e.target.value }))}
          >
            {state.categories.map((c) => (
              <option key={c.name} value={c.name}>
                {c.display_name}
              </option>
            ))}
            <option value={NEW_CATEGORY_SENTINEL}>+ Create new category…</option>
          </select>
          {state.selectedCategory === NEW_CATEGORY_SENTINEL && (
            <input
              type="text"
              placeholder="kebab-case-name"
              value={state.customCategory}
              onChange={(e) => setState((s) => ({ ...s, customCategory: e.target.value }))}
              style={{ marginTop: '4px' }}
            />
          )}
        </div>

        <div className="form-row">
          <label>Providers</label>
          <div className="provider-checkboxes">
            {state.defaultProviders.map((provider) => (
              <label key={provider} className="checkbox-label">
                <input
                  type="checkbox"
                  checked={state.selectedProviders.includes(provider)}
                  onChange={() => toggleProvider(provider)}
                />
                {provider}
              </label>
            ))}
          </div>
        </div>

        <div className="form-actions">
          <button
            className="secondary"
            onClick={handleScan}
            disabled={state.scanRunning || state.installRunning}
          >
            {state.scanRunning ? <div className="spinner" /> : 'Scan first'}
          </button>
          <button
            onClick={handleInstall}
            disabled={
              state.installRunning ||
              state.scanReport?.result === 'FAIL' ||
              (state.selectedCategory === NEW_CATEGORY_SENTINEL && !state.customCategory.trim())
            }
          >
            {state.installRunning ? <div className="spinner" /> : 'Install'}
          </button>
        </div>
      </section>

      {/* Scan results */}
      {state.scanReport && state.provenanceReport && (
        <section className="skill-detail-section scan-section">
          <h2>Scan results</h2>
          <ScanSummary scanReport={state.scanReport} provenanceReport={state.provenanceReport} />
        </section>
      )}

      {/* Install progress */}
      {state.installRunning && state.installProgress && (
        <section className="skill-detail-section">
          <h2>Installing…</h2>
          <div className="progress-bar-wrapper">
            <div
              className="progress-bar"
              style={{ width: `${state.installProgress.percent}%` }}
            />
          </div>
          <p className="progress-message">{state.installProgress.message}</p>
        </section>
      )}

      {/* Install result */}
      {installSucceeded && state.installResult && (
        <section className="skill-detail-section success">
          <h2>✓ Installation complete</h2>
          <p>
            Installed at: <code>{state.installResult.installPath}</code>
          </p>
          {state.installResult.categorizationResult?.subcategory && (
            <p>
              Auto-categorized as:{' '}
              <strong>{state.installResult.categorizationResult.subcategory}</strong>
            </p>
          )}
        </section>
      )}

      {installFailed && state.installResult && (
        <section className="skill-detail-section failure">
          <h2>✗ Installation failed</h2>
          <p>{state.installResult.error}</p>
          {state.installResult.scanReport?.result === 'WARN' && (
            <button onClick={handleForceInstall} disabled={state.installRunning}>
              Force install (override warnings)
            </button>
          )}
        </section>
      )}
    </div>
  );
}

interface ScanSummaryProps {
  scanReport: ScanReport;
  provenanceReport: ProvenanceReport;
}

function ScanSummary({ scanReport, provenanceReport }: ScanSummaryProps): JSX.Element {
  const failCount = scanReport.findings.filter((f) => f.severity === 'FAIL').length;
  const warnCount = scanReport.findings.filter((f) => f.severity === 'WARN').length;
  const overall = scanReport.result === 'FAIL'
    ? 'fail'
    : scanReport.result === 'WARN'
      ? 'warn'
      : 'pass';

  return (
    <div className="scan-summary">
      <div className="scan-summary-row">
        <span>Overall:</span>
        <span className={`severity-badge ${overall}`}>{scanReport.result}</span>
      </div>

      <div className="scan-summary-row">
        <span>Frontmatter:</span>
        <span>{scanReport.frontmatterOk ? '✓ valid' : '✗ invalid'}</span>
      </div>

      <div className="scan-summary-row">
        <span>Findings:</span>
        <span>
          {failCount > 0 && <span className="severity-badge fail">{failCount} fail</span>}{' '}
          {warnCount > 0 && <span className="severity-badge warn">{warnCount} warn</span>}{' '}
          {failCount === 0 && warnCount === 0 && '✓ none'}
        </span>
      </div>

      <div className="scan-summary-row">
        <span>Scripts:</span>
        <span>{scanReport.scriptCount === 0 ? '✓ none' : `${scanReport.scriptCount} files`}</span>
      </div>

      <hr />

      <div className="scan-summary-row">
        <span>Provenance:</span>
        <span className={`severity-badge ${provenanceReport.result.toLowerCase()}`}>
          {provenanceReport.result}
        </span>
      </div>

      {provenanceReport.stars !== undefined && (
        <div className="scan-summary-row">
          <span>GitHub stars:</span>
          <span>{provenanceReport.stars.toLocaleString()}</span>
        </div>
      )}
      {provenanceReport.monthsAgo !== undefined && (
        <div className="scan-summary-row">
          <span>Last push:</span>
          <span>{provenanceReport.monthsAgo} months ago</span>
        </div>
      )}
      {provenanceReport.license && (
        <div className="scan-summary-row">
          <span>License:</span>
          <span>{provenanceReport.license}</span>
        </div>
      )}

      {scanReport.findings.length > 0 && (
        <details className="findings-details">
          <summary>Show all findings ({scanReport.findings.length})</summary>
          <ul>
            {scanReport.findings.map((finding, idx) => (
              <li key={idx}>
                <span className={`severity-badge ${finding.severity.toLowerCase()}`}>
                  {finding.severity}
                </span>{' '}
                <strong>{finding.category}</strong>: {finding.description}
                <br />
                <code>{finding.file}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function trustTierFromScore(score: number): string {
  if (score >= 100) return 'vendor-official';
  if (score >= 80) return 'verified';
  if (score >= 50) return 'aggregator';
  return 'community';
}
