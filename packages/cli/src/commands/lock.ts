import type { LibraryPaths } from '@agent-skills/core';
import { generateLockfile } from '@agent-skills/core';
import pc from 'picocolors';

export async function runLock(paths: LibraryPaths, _argv: string[]): Promise<number> {
  generateLockfile(paths);
  console.log(pc.green(`✓ Wrote ${paths.lockfile}`));
  return 0;
}
