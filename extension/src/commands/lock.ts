/**
 * lock.ts — Generate Skillfile.lock from current manifest state
 */

import { generateLockfile } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { showError, showInfo } from './helpers.js';

export async function commandLock(state: ExtensionState): Promise<void> {
  try {
    generateLockfile(state.paths);
    await showInfo(`Wrote ${state.paths.lockfile}`);
  } catch (err) {
    await showError(`Lock failed: ${(err as Error).message}`);
  }
}
