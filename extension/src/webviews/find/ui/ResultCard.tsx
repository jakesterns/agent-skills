/**
 * ResultCard.tsx — One row in the find results list
 *
 * Shows the rank, score bar, name, category path, and the matched chunk
 * excerpt. Clicking the card opens the underlying skill.md in a new
 * editor tab; secondary actions copy the install path or open the
 * containing folder.
 */

import type { FindResultRow } from '../../shared/messages.js';

interface ResultCardProps {
  rank: number;
  result: FindResultRow;
  onOpen: (installPath: string) => void;
  onCopy: (installPath: string) => void;
}

export function ResultCard({ rank, result, onOpen, onCopy }: ResultCardProps): JSX.Element {
  const scorePct = Math.round(result.score * 100);
  const scoreClass = scoreTier(result.score);
  const subcategory = result.subcategory ? `/${result.subcategory}` : '';

  return (
    <div className="find-result-card" onClick={() => onOpen(result.installPath)}>
      <div className="find-result-header">
        <span className="find-result-rank">#{rank}</span>
        <span className={`find-result-score ${scoreClass}`}>{scorePct}%</span>
        <span className="find-result-type">{result.type}</span>
        <span className="find-result-name">{result.name}</span>
      </div>

      <div className="find-result-path">
        {result.category}
        {subcategory}
        {' · '}
        <code>{result.installPath}</code>
      </div>

      <p className="find-result-excerpt">{truncate(result.matchedChunk.replace(/\s+/g, ' '), 220)}</p>

      <div className="find-result-actions" onClick={(e) => e.stopPropagation()}>
        <button onClick={() => onOpen(result.installPath)}>Open skill.md</button>
        <button className="secondary" onClick={() => onCopy(result.installPath)}>
          Copy path
        </button>
      </div>
    </div>
  );
}

function scoreTier(score: number): string {
  if (score >= 0.7) return 'high';
  if (score >= 0.5) return 'medium';
  return 'low';
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}
