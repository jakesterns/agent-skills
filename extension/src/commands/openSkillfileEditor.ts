import type { ExtensionState } from '../state.js';
import { SkillfileEditorWebview } from '../webviews/skillfile-editor/SkillfileEditorWebview.js';
import { getCachedContext } from './contextHolder.js';

export function commandOpenSkillfileEditor(state: ExtensionState): void {
  const context = getCachedContext();
  if (context) SkillfileEditorWebview.show(context, state);
}
