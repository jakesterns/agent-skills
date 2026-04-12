/**
 * ResultCard.tsx — Single search result card
 *
 * Shows the skill's name, description, marketplace badge, trust tier, star
 * count, and a category dropdown for one-click install. Clicking elsewhere
 * on the card opens the skill detail panel for a deeper look.
 */

import { useState } from 'react';
import type { MetaSearchResult, SkillCategory } from '@agent-skills/core';

const NEW_CATEGORY_SENTINEL = '__new__';

interface ResultCardProps {
  result: MetaSearchResult;
  categories: SkillCategory[];
  onInstall: (result: MetaSearchResult, category: string) => void;
  onOpenDetail: (result: MetaSearchResult) => void;
}

export function ResultCard({
  result,
  categories,
  onInstall,
  onOpenDetail,
}: ResultCardProps): JSX.Element {
  const [selectedCategory, setSelectedCategory] = useState<string>(
    result.category ?? categories[0]?.name ?? '',
  );
  const [customCategory, setCustomCategory] = useState('');

  const trustTier = trustTierFromScore(result.trustScore ?? 0);

  return (
    <div className="result-card" onClick={() => onOpenDetail(result)}>
      <div className="result-card-header">
        <span className={`trust-badge ${trustTier}`}>{trustTier.replace('-', ' ')}</span>
        <span className="result-card-marketplace">{result.marketplace}</span>
        {result.stars !== undefined && (
          <span className="result-card-stars">★ {result.stars.toLocaleString()}</span>
        )}
      </div>

      <h3 className="result-card-name">{result.name}</h3>

      {result.description && (
        <p className="result-card-description">{truncate(result.description, 200)}</p>
      )}

      {result.tags && result.tags.length > 0 && (
        <div className="result-card-tags">
          {result.tags.slice(0, 6).map((tag) => (
            <span key={tag} className="tag">
              {tag}
            </span>
          ))}
        </div>
      )}

      {result.repo && <code className="result-card-repo">{shortRepo(result.repo)}</code>}

      {result.alsoFoundIn.length > 0 && (
        <div className="result-card-also">
          Also in: {result.alsoFoundIn.join(', ')}
        </div>
      )}

      <div className="result-card-actions" onClick={(e) => e.stopPropagation()}>
        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          aria-label="Target category"
        >
          {categories.map((c) => (
            <option key={c.name} value={c.name}>
              {c.display_name}
            </option>
          ))}
          <option value={NEW_CATEGORY_SENTINEL}>+ New category…</option>
        </select>
        {selectedCategory === NEW_CATEGORY_SENTINEL && (
          <input
            type="text"
            placeholder="kebab-case-name"
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            aria-label="New category name"
          />
        )}
        <button
          onClick={() => {
            const cat = selectedCategory === NEW_CATEGORY_SENTINEL
              ? customCategory.trim()
              : selectedCategory;
            if (cat) onInstall(result, cat);
          }}
          disabled={
            selectedCategory === NEW_CATEGORY_SENTINEL
              ? !customCategory.trim()
              : !selectedCategory
          }
        >
          Install
        </button>
        <button className="secondary" onClick={() => onOpenDetail(result)}>
          Details…
        </button>
      </div>
    </div>
  );
}

function trustTierFromScore(score: number): string {
  if (score >= 100) return 'vendor-official';
  if (score >= 80) return 'verified';
  if (score >= 50) return 'aggregator';
  return 'community';
}

function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max - 1) + '…';
}

function shortRepo(repo: string): string {
  return repo.replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/\.git$/, '');
}
