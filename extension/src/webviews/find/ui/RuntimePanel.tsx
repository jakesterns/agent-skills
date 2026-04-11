/**
 * RuntimePanel.tsx — Status pill + management controls for the RAG runtime
 *
 * Three states:
 *
 *   1. Not installed — shows the install CTA explaining the ~120 MB one-time
 *      download
 *   2. Installed but empty index — explains the bootstrap is needed
 *   3. Ready — shows the chunk count, embedding model badge, and a manual
 *      reindex button
 *
 * The button labels are deliberately specific so users know exactly what
 * happens when they click. No "Continue" or "OK" — every action says what
 * it does.
 */

import type { FindRuntimeStatus } from '../../shared/messages.js';

interface RuntimePanelProps {
  status: FindRuntimeStatus;
  reindexing: boolean;
  onReindex: () => void;
  onInstallRuntime: () => void;
}

export function RuntimePanel({
  status,
  reindexing,
  onReindex,
  onInstallRuntime,
}: RuntimePanelProps): JSX.Element {
  if (!status.ready) {
    return (
      <div className="runtime-panel not-ready">
        <div className="runtime-panel-icon">⚠</div>
        <div className="runtime-panel-body">
          <h2>Semantic search runtime not installed</h2>
          <p>
            The Phase 7 RAG retrieval engine needs a one-time native runtime download
            (~120 MB) covering the embedding model and vector store. Everything runs
            entirely on your machine — no data leaves your computer.
          </p>
          {status.reason && <p className="dim">Reason: {status.reason}</p>}
          <button onClick={onInstallRuntime}>Install RAG runtime</button>
        </div>
      </div>
    );
  }

  const empty = (status.chunkCount ?? 0) === 0;

  if (empty) {
    return (
      <div className="runtime-panel empty">
        <div className="runtime-panel-icon">○</div>
        <div className="runtime-panel-body">
          <h2>Index is empty</h2>
          <p>
            The runtime is installed but no skills have been embedded yet. Build the index
            from your existing skills.json to enable semantic search.
          </p>
          <button onClick={onReindex} disabled={reindexing}>
            {reindexing ? <div className="spinner" /> : 'Build index'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="runtime-panel ready">
      <div className="runtime-panel-icon ok">✓</div>
      <div className="runtime-panel-body">
        <div className="runtime-stats">
          <span className="stat">
            <strong>{status.chunkCount}</strong> chunks indexed
          </span>
          {status.embeddingModel && (
            <span className="stat dim">model: {status.embeddingModel}</span>
          )}
        </div>
        <button className="secondary" onClick={onReindex} disabled={reindexing}>
          {reindexing ? <div className="spinner" /> : 'Rebuild index'}
        </button>
      </div>
    </div>
  );
}
