/**
 * SearchBar.tsx — Top search input + refresh button
 */

import { useState } from 'react';

interface SearchBarProps {
  query: string;
  loading: boolean;
  onSearch: (query: string) => void;
  onRefresh: () => void;
}

export function SearchBar({ query, loading, onSearch, onRefresh }: SearchBarProps): JSX.Element {
  const [value, setValue] = useState(query);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      onSearch(value);
    }
  };

  return (
    <div className="search-bar">
      <input
        type="search"
        placeholder="Search SkillsMP, Vercel, Anthropic, GitHub topics…"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        autoFocus
      />
      <button onClick={() => onSearch(value)} disabled={loading}>
        {loading ? <div className="spinner" /> : 'Search'}
      </button>
      <button className="secondary" onClick={onRefresh} disabled={loading} title="Refresh marketplace cache">
        ↻ Refresh
      </button>
    </div>
  );
}
