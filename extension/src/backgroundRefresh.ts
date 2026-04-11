/**
 * backgroundRefresh.ts — Activation-time marketplace prefetch
 *
 * Runs once when the extension activates. Calls `meta.searchAll({ query: '' })`
 * which returns the default browse list from each adapter:
 *
 *   - Anthropic returns the full curated marketplace catalog
 *   - GitHub topic search returns popular repos tagged with claude-skill etc.
 *   - Vercel skills.sh requires a query so it returns empty (search to browse)
 *   - SkillsMP requires a query so it returns empty (no error)
 *
 * Results are cached in ExtensionState with a 60-minute TTL by default.
 * The Marketplace tree view reads from this cache for instant load on
 * first expand. A manual "Refresh" button on the tree view forces a re-scrape.
 *
 * Failure is non-fatal — adapter errors are logged to the console and
 * surfaced in the tree view's error nodes; the extension stays functional.
 */

import type { ExtensionState } from './state.js';

export async function runBackgroundRefresh(state: ExtensionState): Promise<void> {
  // Empty query — the catalog adapter returns all vendor-official skills
  // for the browse experience. High limit so users can scroll the full catalog.
  const report = await state.orchestrator.searchAll({ query: '', limit: 500 });
  state.setMarketplaceCache(report);
}
