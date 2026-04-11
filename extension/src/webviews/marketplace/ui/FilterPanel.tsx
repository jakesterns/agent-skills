/**
 * FilterPanel.tsx — Collapsible filter panel for marketplace search
 *
 * Renders dropdowns for tools, roles, functionality, methodology, vendor,
 * and sort order. Populated from the catalog's filter options. Collapses
 * to a single row of active filter chips when not expanded.
 */

import { useState } from 'react';
import type { FilterOptions, SearchFilters } from '../../shared/messages.js';

interface FilterPanelProps {
  options: FilterOptions;
  filters: SearchFilters;
  onChange: (filters: SearchFilters) => void;
}

export function FilterPanel({ options, filters, onChange }: FilterPanelProps): JSX.Element {
  const [expanded, setExpanded] = useState(false);

  const activeCount = countActiveFilters(filters);

  const update = (patch: Partial<SearchFilters>): void => {
    onChange({ ...filters, ...patch });
  };

  const clearAll = (): void => {
    onChange({});
  };

  return (
    <div className="filter-panel">
      <div className="filter-panel-toggle" onClick={() => setExpanded(!expanded)}>
        <span className="filter-panel-icon">{expanded ? '▾' : '▸'}</span>
        <span className="filter-panel-label">
          Filters{activeCount > 0 ? ` (${activeCount} active)` : ''}
        </span>
        {activeCount > 0 && (
          <button
            className="filter-clear-btn"
            onClick={(e) => { e.stopPropagation(); clearAll(); }}
          >
            Clear all
          </button>
        )}
        <span className="filter-panel-stats">
          {options.totalEntries > 0 && `${options.vendorEntries} official / ${options.totalEntries} total`}
        </span>
      </div>

      {/* Active filter chips (always visible) */}
      {activeCount > 0 && !expanded && (
        <div className="filter-chips">
          {filters.vendorOnly && <Chip label="Official Only" onRemove={() => update({ vendorOnly: false })} />}
          {filters.vendor && <Chip label={`Vendor: ${filters.vendor}`} onRemove={() => update({ vendor: undefined })} />}
          {filters.tools?.map(t => <Chip key={t} label={t} onRemove={() => update({ tools: filters.tools?.filter(x => x !== t) })} />)}
          {filters.roles?.map(r => <Chip key={r} label={r} onRemove={() => update({ roles: filters.roles?.filter(x => x !== r) })} />)}
          {filters.functionality?.map(f => <Chip key={f} label={f} onRemove={() => update({ functionality: filters.functionality?.filter(x => x !== f) })} />)}
          {filters.sortBy && filters.sortBy !== 'stars' && (
            <Chip label={`Sort: ${filters.sortBy}`} onRemove={() => update({ sortBy: undefined })} />
          )}
        </div>
      )}

      {/* Expanded filter form */}
      {expanded && (
        <div className="filter-panel-body">
          <div className="filter-row">
            <label className="filter-row-toggle">
              <input
                type="checkbox"
                checked={filters.vendorOnly ?? false}
                onChange={(e) => update({ vendorOnly: e.target.checked || undefined })}
              />
              Official vendor skills only
            </label>
          </div>

          <div className="filter-grid">
            {options.vendors.length > 0 && (
              <FilterSelect
                label="Vendor"
                options={options.vendors}
                value={filters.vendor ?? ''}
                onChange={(v) => update({ vendor: v || undefined })}
              />
            )}

            {options.tools.length > 0 && (
              <FilterMultiSelect
                label="Tools"
                options={options.tools}
                selected={filters.tools ?? []}
                onChange={(v) => update({ tools: v.length > 0 ? v : undefined })}
              />
            )}

            {options.roles.length > 0 && (
              <FilterMultiSelect
                label="Roles"
                options={options.roles}
                selected={filters.roles ?? []}
                onChange={(v) => update({ roles: v.length > 0 ? v : undefined })}
              />
            )}

            {options.functionality.length > 0 && (
              <FilterMultiSelect
                label="Functionality"
                options={options.functionality}
                selected={filters.functionality ?? []}
                onChange={(v) => update({ functionality: v.length > 0 ? v : undefined })}
              />
            )}

            {options.methodology.length > 0 && (
              <FilterMultiSelect
                label="Methodology"
                options={options.methodology}
                selected={filters.methodology ?? []}
                onChange={(v) => update({ methodology: v.length > 0 ? v : undefined })}
              />
            )}

            {options.interests.length > 0 && (
              <FilterMultiSelect
                label="Topics & Interests"
                options={options.interests}
                selected={filters.interests ?? []}
                onChange={(v) => update({ interests: v.length > 0 ? v : undefined })}
              />
            )}

            <FilterSelect
              label="Sort by"
              options={options.sortOptions.map(s => s.key)}
              labels={Object.fromEntries(options.sortOptions.map(s => [s.key, s.label]))}
              value={filters.sortBy ?? 'stars'}
              onChange={(v) => update({ sortBy: v })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ──

function Chip({ label, onRemove }: { label: string; onRemove: () => void }): JSX.Element {
  return (
    <span className="filter-chip">
      {label}
      <button className="filter-chip-remove" onClick={onRemove}>×</button>
    </span>
  );
}

function FilterSelect({
  label,
  options,
  labels,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  labels?: Record<string, string>;
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <div className="filter-field">
      <label>{label}</label>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {labels?.[opt] ?? formatLabel(opt)}
          </option>
        ))}
      </select>
    </div>
  );
}

function FilterMultiSelect({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (value: string[]) => void;
}): JSX.Element {
  const toggle = (opt: string): void => {
    if (selected.includes(opt)) {
      onChange(selected.filter((s) => s !== opt));
    } else {
      onChange([...selected, opt]);
    }
  };

  return (
    <div className="filter-field">
      <label>{label}</label>
      <div className="filter-multi-options">
        {options.slice(0, 12).map((opt) => (
          <label key={opt} className="filter-multi-option">
            <input
              type="checkbox"
              checked={selected.includes(opt)}
              onChange={() => toggle(opt)}
            />
            {formatLabel(opt)}
          </label>
        ))}
      </div>
    </div>
  );
}

function formatLabel(s: string): string {
  return s.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function countActiveFilters(f: SearchFilters): number {
  let count = 0;
  if (f.vendorOnly) count++;
  if (f.vendor) count++;
  if (f.tools?.length) count += f.tools.length;
  if (f.roles?.length) count += f.roles.length;
  if (f.functionality?.length) count += f.functionality.length;
  if (f.methodology?.length) count += f.methodology.length;
  if (f.badges?.length) count += f.badges.length;
  if (f.sortBy && f.sortBy !== 'stars') count++;
  return count;
}
