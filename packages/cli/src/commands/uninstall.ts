import type { LibraryPaths } from '@agent-skills/core';
import { removeFromSkillfile, uninstallSkill } from '@agent-skills/core';
import pc from 'picocolors';
import { parseArgs } from '../args.js';
import { getRagIndex } from '../ragHelper.js';

export async function runUninstall(paths: LibraryPaths, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const name = args.positionals[0];
  if (!name) {
    console.error(pc.red('Error: skill name is required'));
    return 1;
  }

  const result = uninstallSkill(paths, name);
  removeFromSkillfile(paths.skillfile, name);

  // Phase 7: remove the skill's chunks from the RAG index. Failures
  // here are non-fatal — the entries will be cleaned up on the next
  // `find --reindex`.
  try {
    const ragIndex = await getRagIndex(paths);
    await ragIndex.removeSkill(name);
    await ragIndex.close().catch(() => undefined);
  } catch (err) {
    console.warn(
      pc.yellow(`[warn] failed to remove ${name} from RAG index: ${(err as Error).message}`),
    );
  }

  console.log(pc.green(`✓ Uninstalled: ${name}`));
  console.log(
    pc.dim(
      `  removedFromDisk=${result.removedFromDisk}, removedFromManifest=${result.removedFromManifest}`,
    ),
  );
  return 0;
}
