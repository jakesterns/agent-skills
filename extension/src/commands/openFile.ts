/**
 * openFile.ts — Open an installed skill or reference in the editor
 *
 * Tree view rows have an `command` that fires this command on click.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import type { ReferenceEntry, SkillEntry } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';

export async function commandOpenSkillFile(
  state: ExtensionState,
  skill: SkillEntry,
): Promise<void> {
  const absolute = join(state.paths.root, skill.path);
  const doc = await vscode.workspace.openTextDocument(absolute);
  await vscode.window.showTextDocument(doc);
}

export async function commandOpenReferenceFile(
  state: ExtensionState,
  reference: ReferenceEntry,
): Promise<void> {
  const absolute = join(state.paths.root, reference.install_path);
  const doc = await vscode.workspace.openTextDocument(absolute);
  await vscode.window.showTextDocument(doc);
}
