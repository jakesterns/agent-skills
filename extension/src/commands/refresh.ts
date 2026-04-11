/**
 * refresh.ts — Manual refresh of marketplace cache and installed view
 */

import type { ExtensionState } from '../state.js';
import { runBackgroundRefresh } from '../backgroundRefresh.js';
import { runWithProgress, showError, showInfo } from './helpers.js';

export async function commandRefreshMarketplaces(state: ExtensionState): Promise<void> {
  try {
    await runWithProgress('Refreshing marketplaces…', async () => {
      await runBackgroundRefresh(state);
    });
    const cache = state.marketplaceCache;
    if (cache) {
      const counts = Object.entries(cache.perAdapter)
        .map(([id, s]) => `${id}: ${s.count}`)
        .join(', ');
      await showInfo(`Marketplaces refreshed — ${counts}`);
    } else {
      await showInfo('Marketplaces refreshed.');
    }
  } catch (err) {
    await showError(`Refresh failed: ${(err as Error).message}`);
  }
}

export function commandRefreshInstalled(state: ExtensionState): void {
  state.fireInstalledChange();
}
