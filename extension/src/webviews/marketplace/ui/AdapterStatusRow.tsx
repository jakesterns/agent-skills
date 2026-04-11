/**
 * AdapterStatusRow.tsx — Per-adapter status pills
 *
 * Shows one pill per marketplace with its result count and request duration.
 * Click a pill to filter the results to that marketplace only. Click again
 * to clear the filter. Failed adapters get a red pill with the error in
 * the tooltip.
 */

import type { MetaSearchReport } from '@agent-skills/core';

interface AdapterStatusRowProps {
  report: MetaSearchReport;
  activeFilter: string | null;
  onFilterChange: (marketplaceId: string) => void;
}

export function AdapterStatusRow({
  report,
  activeFilter,
  onFilterChange,
}: AdapterStatusRowProps): JSX.Element {
  return (
    <div className="adapter-status-row">
      {Object.entries(report.perAdapter).map(([id, status]) => {
        const failed = !!status.error;
        const active = activeFilter === id;
        const className = [
          'adapter-pill',
          failed ? 'failed' : 'ok',
          active ? 'active' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const title = failed ? status.error : `${status.count} results · ${status.durationMs}ms`;
        return (
          <button
            key={id}
            className={className}
            title={title}
            onClick={() => onFilterChange(id)}
          >
            <span className="adapter-pill-icon">{failed ? '✗' : '✓'}</span>
            <span className="adapter-pill-name">{id}</span>
            <span className="adapter-pill-count">{failed ? '!' : status.count}</span>
          </button>
        );
      })}
    </div>
  );
}
