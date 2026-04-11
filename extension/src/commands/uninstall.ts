/**
 * uninstall.ts — Remove an installed skill
 *
 * Two entry points:
 *   - Command palette: prompts for skill name via QuickPick
 *   - Tree view inline button: passes the skill node directly
 */

import * as vscode from 'vscode';
import type { SkillEntry } from '@agent-skills/core';
import { readManifest, removeFromSkillfile, uninstallSkill } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { showError, showInfo } from './helpers.js';

export async function commandUninstall(
  state: ExtensionState,
  fromTree?: { skill: SkillEntry } | SkillEntry,
): Promise<void> {
  let skillName: string | undefined;

  // Tree view passes either a node ({ skill }) or the skill directly
  if (fromTree) {
    const skill = 'skill' in fromTree ? fromTree.skill : fromTree;
    skillName = skill.name;
  }

  if (!skillName) {
    const manifest = readManifest(state.paths.manifest);
    if (manifest.skills.length === 0) {
      await showInfo('No installed skills to uninstall.');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      manifest.skills.map((s) => ({
        label: s.name,
        description: `${s.category}${s.subcategory ? '/' + s.subcategory : ''}`,
        detail: s.description,
      })),
      {
        title: 'Uninstall a skill',
        placeHolder: 'Pick a skill to remove',
        matchOnDescription: true,
        matchOnDetail: true,
        ignoreFocusOut: true,
      },
    );
    if (!picked) return;
    skillName = picked.label;
  }

  const confirm = await vscode.window.showWarningMessage(
    `Uninstall "${skillName}"? This deletes its directory and removes it from skills.json.`,
    { modal: true },
    'Uninstall',
  );
  if (confirm !== 'Uninstall') return;

  try {
    const result = uninstallSkill(state.paths, skillName);
    removeFromSkillfile(state.paths.skillfile, skillName);
    state.fireInstalledChange();
    await showInfo(
      `Uninstalled ${skillName} (disk: ${result.removedFromDisk}, manifest: ${result.removedFromManifest})`,
    );
  } catch (err) {
    await showError(`Uninstall failed: ${(err as Error).message}`);
  }
}
