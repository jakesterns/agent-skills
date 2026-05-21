import { useEffect, useMemo, useState } from 'react';
import type { ExtToInsights, InsightsToExt, InsightsUiSnapshot } from '../../shared/messages.js';
import { getVsCodeApi, subscribeToMessages } from '../../shared/vscodeApi.js';

const vscode = getVsCodeApi<InsightsToExt>();

type Tab = 'doctor' | 'usage' | 'skills';

export function App(): JSX.Element {
  const [snapshot, setSnapshot] = useState<InsightsUiSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('doctor');

  useEffect(() => {
    const unsub = subscribeToMessages<ExtToInsights>((msg) => {
      switch (msg.type) {
        case 'init':
          setSnapshot(msg.snapshot);
          setError(null);
          break;
        case 'error':
          setError(msg.message);
          break;
      }
    });
    vscode.postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const topIssues = useMemo(() => snapshot?.issues.slice(0, 80) ?? [], [snapshot]);

  return (
    <div className="insights-app">
      <header className="header">
        <div>
          <h1>Insights & Skill Doctor</h1>
          <p>Local-only metadata for library health, search behavior, and skill quality.</p>
        </div>
        <button className="secondary" onClick={() => vscode.postMessage({ type: 'refresh' })}>Refresh</button>
      </header>

      {error && <div className="error-banner">{error}</div>}
      {!snapshot ? <div className="notice">Loading insights...</div> : (
        <>
          <Summary snapshot={snapshot} />
          <nav className="tabs">
            <button className={tab === 'doctor' ? 'active' : ''} onClick={() => setTab('doctor')}>Skill Doctor</button>
            <button className={tab === 'usage' ? 'active' : ''} onClick={() => setTab('usage')}>Usage</button>
            <button className={tab === 'skills' ? 'active' : ''} onClick={() => setTab('skills')}>Skills</button>
          </nav>
          {tab === 'doctor' && <Doctor issues={topIssues} />}
          {tab === 'usage' && <Usage snapshot={snapshot} />}
          {tab === 'skills' && <Skills snapshot={snapshot} />}
        </>
      )}
    </div>
  );
}

function Summary({ snapshot }: { snapshot: InsightsUiSnapshot }): JSX.Element {
  const cards = [
    ['Skills', snapshot.totals.skills],
    ['References', snapshot.totals.references],
    ['Issues', snapshot.totals.issues],
    ['Warnings', snapshot.totals.warnings],
    ['Searches', snapshot.totals.recentSearches],
    ['Installs', snapshot.totals.installsTracked],
  ];
  return (
    <section className="summary">
      {cards.map(([label, value]) => (
        <div key={label} className="summary-card">
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </section>
  );
}

function Doctor({ issues }: { issues: InsightsUiSnapshot['issues'] }): JSX.Element {
  if (issues.length === 0) {
    return <section className="panel empty-state">No library health issues found.</section>;
  }
  return (
    <section className="panel">
      <div className="table issue-table">
        {issues.map((issue, index) => (
          <div key={`${issue.code}:${issue.skillName}:${index}`} className="row">
            <span className={`severity ${issue.severity}`}>{issue.severity}</span>
            <div>
              <strong>{issue.title}</strong>
              <p>{issue.detail}</p>
              {issue.skillName && <small>{issue.skillName}</small>}
            </div>
            {issue.installPath && (
              <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSkill', installPath: issue.installPath! })}>Open</button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Usage({ snapshot }: { snapshot: InsightsUiSnapshot }): JSX.Element {
  return (
    <section className="usage-grid">
      <div className="panel">
        <h2>Top Queries</h2>
        {snapshot.topQueries.length === 0 ? <p>No searches tracked yet.</p> : (
          snapshot.topQueries.map((query) => (
            <div key={query.queryPreview} className="usage-row">
              <span>{query.queryPreview}</span>
              <strong>{query.count}</strong>
            </div>
          ))
        )}
      </div>
      <div className="panel">
        <h2>Recent Events</h2>
        {snapshot.recentEvents.length === 0 ? <p>No local events tracked yet.</p> : (
          snapshot.recentEvents.map((event, index) => (
            <div key={`${event.at}:${index}`} className="event-row">
              <strong>{event.type}</strong>
              <span>{event.skillName || event.queryPreview || event.source || 'event'}</span>
              <small>{new Date(event.at).toLocaleString()}</small>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function Skills({ snapshot }: { snapshot: InsightsUiSnapshot }): JSX.Element {
  return (
    <section className="panel">
      <div className="table skill-table">
        <div className="head">
          <span>Name</span>
          <span>Category</span>
          <span>Metadata</span>
          <span>Issues</span>
        </div>
        {snapshot.skillRows.map((skill) => (
          <div key={skill.installPath || skill.name} className="skill-row">
            <strong>{skill.name}</strong>
            <span>{skill.category}</span>
            <span>{skill.tagCount} tags · {skill.providerCount} providers</span>
            <button className="secondary" onClick={() => vscode.postMessage({ type: 'openSkill', installPath: skill.installPath })}>
              {skill.issues.length} issues
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
