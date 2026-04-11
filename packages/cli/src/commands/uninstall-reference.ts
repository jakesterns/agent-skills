import type { LibraryPaths } from '@agent-skills/core';
import { uninstallReference } from '@agent-skills/core';
import pc from 'picocolors';
import { flag, parseArgs } from '../args.js';

export async function runUninstallReference(
  paths: LibraryPaths,
  argv: string[],
): Promise<number> {
  const args = parseArgs(argv);
  const name = args.positionals[0];
  const topic = flag(args, 'topic');

  if (!name) {
    console.error(pc.red('Error: reference name is required'));
    return 1;
  }

  const result = uninstallReference(paths, name, topic);
  console.log(pc.green(`✓ Reference uninstalled: ${name}`));
  console.log(
    pc.dim(
      `  removedFromDisk=${result.removedFromDisk}, removedFromManifest=${result.removedFromManifest}`,
    ),
  );
  return 0;
}
