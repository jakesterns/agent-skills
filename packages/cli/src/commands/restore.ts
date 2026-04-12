/**
 * restore.ts — Install all entries from the Skillfile
 *
 * Usage:
 *   agent-skills restore              # install all pending entries
 *   agent-skills restore --force      # retry failed entries too
 *   agent-skills restore --locked     # use Skillfile.lock for exact versions
 */

import type { LibraryPaths } from '@agent-skills/core';
import {
  parseSkillfile,
  runInstallPipeline,
  createMetaOrchestrator,
  EnvSecretBackend,
} from '@agent-skills/core';

export async function runRestore(paths: LibraryPaths, args: string[]): Promise<number> {
  const force = args.includes('--force');

  const entries = parseSkillfile(paths.skillfile);
  if (entries.length === 0) {
    console.log('Skillfile is empty — nothing to restore.');
    return 0;
  }

  const secrets = new EnvSecretBackend();
  const orchestrator = createMetaOrchestrator(secrets, paths);

  const skillEntries = entries.filter((e) => e.type === 'skill');
  console.log(`\x1b[1mRestoring ${skillEntries.length} skill(s) from Skillfile...\x1b[22m\n`);

  let installed = 0;
  let skipped = 0;
  let failed = 0;

  for (const entry of skillEntries) {
    const flags = entry.parsedFlags;
    const category = flags.category ?? 'uncategorized';
    const source = entry.source.trim();

    process.stdout.write(`  ${source}... `);

    try {
      const result = await runInstallPipeline(paths, {
        source: {
          type: 'plugin',
          pluginId: source,
        },
        options: {
          category,
          subcategory: flags.subcategory,
          ref: flags.ref,
          force: force,
          createCategory: flags['create-category'] !== undefined,
          noSkillfile: true,
        },
        orchestrator,
        onProgress: () => {},
      });

      if (result.success) {
        console.log(`\x1b[32m✓ ${result.skillName}\x1b[39m`);
        installed++;
      } else {
        console.log(`\x1b[31m✗ ${result.error}\x1b[39m`);
        failed++;
      }
    } catch (err) {
      console.log(`\x1b[31m✗ ${(err as Error).message}\x1b[39m`);
      failed++;
    }
  }

  console.log(`\n\x1b[1mRestore complete:\x1b[22m ${installed} installed, ${skipped} skipped, ${failed} failed`);
  return failed > 0 ? 1 : 0;
}
