import type { ExtensionState } from '../state.js';
import { SettingsWebview } from '../webviews/settings/SettingsWebview.js';
import { getCachedContext } from './contextHolder.js';

export function commandOpenSettings(state: ExtensionState): void {
  const context = getCachedContext();
  if (context) SettingsWebview.show(context, state);
}
