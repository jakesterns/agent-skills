/**
 * Scan Report webview — read-only standalone scan summary
 *
 * This is invoked by the "Scan only" command (or by clicking a scan badge
 * elsewhere in the extension). It receives a single `init` message with the
 * scan + provenance reports and a skill identifier, then renders them.
 *
 * The skill detail webview embeds a similar summary inline. This standalone
 * version exists so the user can ask for a scan without committing to the
 * full install flow — useful for vetting unfamiliar skills.
 */

import { useEffect, useState } from 'react';
import type { ProvenanceReport, ScanReport } from '@agent-skills/core';
import type { ExtToScanReport, ScanReportToExt } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<ScanReportToExt>();

interface AppState {
  initialized: boolean;
  scanReport: ScanReport | null;
  provenanceReport: ProvenanceReport | null;
  skillName: string;
  source: string;
}

const INITIAL_STATE: AppState = {
  initialized: false,
  scanReport: null,
  provenanceReport: null,
  skillName: '',
  source: '',
};

export function App(): JSX.Element {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  useEffect(() => {
    const unsubscribe = subscribeToMessages<ExtToScanReport>((msg) => {
      if (msg.type === 'init') {
        setState({
          initialized: true,
          scanReport: msg.scanReport,
          provenanceReport: msg.provenanceReport,
          skillName: msg.skillName,
          source: msg.source,
        });
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  if (!state.initialized || !state.scanReport || !state.provenanceReport) {
    return <div className="scan-report-app loading">Scanning…</div>;
  }

  const { scanReport, provenanceReport } = state;
  const failCount = scanReport.findings.filter((f) => f.severity === 'FAIL').length;
  const warnCount = scanReport.findings.filter((f) => f.severity === 'WARN').length;
  const overall = scanReport.result.toLowerCase();
  const groupedFindings = groupFindingsByCategory(scanReport);

  return (
    <div className="scan-report-app">
      <header className="scan-report-header">
        <h1>{state.skillName}</h1>
        <code className="scan-report-source">{state.source}</code>
        <div className="scan-report-verdict">
          <span className={`severity-badge ${overall}`}>{scanReport.result}</span>
          {failCount > 0 && <span className="finding-count">{failCount} critical issue(s)</span>}
          {warnCount > 0 && <span className="finding-count">{warnCount} warning(s)</span>}
          {failCount === 0 && warnCount === 0 && <span className="finding-count">No issues</span>}
        </div>
      </header>

      <section className="scan-report-section">
        <h2>Frontmatter</h2>
        {scanReport.frontmatterOk ? (
          <p className="ok">✓ YAML structure valid, name and description present</p>
        ) : (
          <ul className="error-list">
            {scanReport.frontmatterErrors.map((err, idx) => (
              <li key={idx}>✗ {err}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="scan-report-section">
        <h2>Provenance</h2>
        <table className="provenance-table">
          <tbody>
            <tr>
              <td>GitHub repo</td>
              <td>
                <code>{provenanceReport.ownerRepo ?? '—'}</code>
              </td>
            </tr>
            <tr>
              <td>Stars</td>
              <td>{provenanceReport.stars?.toLocaleString() ?? '—'}</td>
            </tr>
            <tr>
              <td>Last push</td>
              <td>
                {provenanceReport.pushedAt ?? '—'}
                {provenanceReport.monthsAgo !== undefined && (
                  <> ({provenanceReport.monthsAgo} months ago)</>
                )}
              </td>
            </tr>
            <tr>
              <td>License</td>
              <td>{provenanceReport.license ?? '—'}</td>
            </tr>
          </tbody>
        </table>
        {provenanceReport.warnings.length > 0 && (
          <ul className="warning-list">
            {provenanceReport.warnings.map((warning, idx) => (
              <li key={idx}>⚠ {warning}</li>
            ))}
          </ul>
        )}
      </section>

      {scanReport.scriptCount > 0 && (
        <section className="scan-report-section">
          <h2>Scripts ({scanReport.scriptCount})</h2>
          <p className="warning-text">
            ⚠ This skill ships executable scripts. Review every file before installing.
          </p>
          <ul className="file-list">
            {scanReport.scriptFiles.map((file, idx) => (
              <li key={idx}>
                <code>{file}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {Object.entries(groupedFindings).map(([category, findings]) => (
        <section key={category} className="scan-report-section">
          <h2>{category} ({findings.length})</h2>
          <ul className="finding-list">
            {findings.map((finding, idx) => (
              <li key={idx} className={`finding ${finding.severity.toLowerCase()}`}>
                <div className="finding-header">
                  <span className={`severity-badge ${finding.severity.toLowerCase()}`}>
                    {finding.severity}
                  </span>
                  <span className="finding-description">{finding.description}</span>
                </div>
                <code className="finding-file">{finding.file}</code>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {Object.keys(groupedFindings).length === 0 && (
        <section className="scan-report-section">
          <h2>Content scan</h2>
          <p className="ok">✓ No suspicious patterns found in any markdown or script files</p>
        </section>
      )}
    </div>
  );
}

function groupFindingsByCategory(
  scanReport: ScanReport,
): Record<string, ScanReport['findings']> {
  const groups: Record<string, ScanReport['findings']> = {};
  for (const finding of scanReport.findings) {
    const list = groups[finding.category] ?? [];
    list.push(finding);
    groups[finding.category] = list;
  }
  return groups;
}
