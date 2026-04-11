/**
 * restore.ts — Install all entries from the Skillfile
 *
 * Wraps the core's restoreSkills() functionality but with VS Code-friendly
 * progress reporting. Phase 4c does NOT yet implement the full restore loop
 * in the extension because the core's bash-flavored restore lives in
 * skillfile.sh and the TS port doesn't have a one-call wrapper yet.
 *
 * For now this command parses the Skillfile and runs each entry through
 * the install pipeline sequentially, showing per-entry progress.
 */

import type { ExtensionState } from '../state.js';
import {
  isSkillInstalled,
  parseInstallTarget,
  parseSkillfile,
  readManifest,
  runInstallPipeline,
} from '@agent-skills/core';
import { runWithProgress, showInfo } from './helpers.js';

// `isSkillInstalled` is a manifest helper that takes (manifest, name)
// — re-imported here for convenience.

export async function commandRestore(state: ExtensionState): Promise<void> {
  const entries = parseSkillfile(state.paths.skillfile);
  const skillEntries = entries.filter((e) => e.type === 'skill');
  if (skillEntries.length === 0) {
    await showInfo('Skillfile is empty — nothing to restore.');
    return;
  }

  const manifest = readManifest(state.paths.manifest);

  const result = await runWithProgress(
    `Restoring ${skillEntries.length} skill(s) from Skillfile…`,
    async (progress) => {
      let installed = 0;
      let skipped = 0;
      let failed = 0;

      for (const [idx, entry] of skillEntries.entries()) {
        const percent = Math.round((idx / skillEntries.length) * 100);
        progress.report({
          message: `[${idx + 1}/${skillEntries.length}] ${entry.source}`,
          increment: percent,
        });

        const category = entry.parsedFlags.category;
        if (!category) {
          failed++;
          continue;
        }

        // Skip if already installed (best-effort name match)
        const guessedName = guessSkillName(entry.source);
        if (guessedName && isSkillInstalled(manifest, guessedName)) {
          skipped++;
          continue;
        }

        try {
          const source = parseInstallTarget(entry.source);
          const installResult = await runInstallPipeline(state.paths, {
            source,
            options: {
              category,
              subcategory: entry.parsedFlags.subcategory,
              providers: entry.parsedFlags.providers
                ? entry.parsedFlags.providers.split(',')
                : undefined,
              ref: entry.parsedFlags.ref,
              createCategory: entry.parsedFlags['create-category'] === 'true',
              noSkillfile: true,
            },
            orchestrator: state.orchestrator,
            githubToken: await state.secrets.get('GITHUB_TOKEN'),
          });

          if (installResult.success) installed++;
          else failed++;
        } catch {
          failed++;
        }
      }

      return { installed, skipped, failed };
    },
  );

  state.fireInstalledChange();
  await showInfo(
    `Restore complete — installed: ${result.installed}, skipped: ${result.skipped}, failed: ${result.failed}`,
  );
}

function guessSkillName(source: string): string | null {
  // name@marketplace
  const m = source.match(/^([a-z0-9-]+)@/);
  if (m) return m[1] ?? null;
  // GitHub URL: take last path segment
  const segs = source.split('/').filter(Boolean);
  return segs.length > 0 ? (segs[segs.length - 1] ?? null) : null;
}
