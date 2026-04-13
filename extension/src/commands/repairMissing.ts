/**
 * repairMissing.ts — Find and re-install skills whose files are missing on disk
 *
 * Scans the manifest for skills whose skill.md no longer exists locally
 * (e.g. cloud-only entries, corrupted installs, deleted files). Removes the
 * stale manifest entry and re-runs the install pipeline using the original
 * source metadata to re-download the skill.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillEntry, InstallSource } from '@agent-skills/core';
import {
  readManifest,
  removeSkill,
  runInstallPipeline,
  writeManifest,
} from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import { runWithProgress, showInfo, showError } from './helpers.js';

export async function commandRepairMissing(state: ExtensionState): Promise<void> {
  const manifest = readManifest(state.paths.manifest);

  const missing = manifest.skills.filter(
    (s) => !existsSync(join(state.paths.root, s.path)),
  );

  if (missing.length === 0) {
    await showInfo('All installed skills are present on disk — nothing to repair.');
    return;
  }

  // Skills without source metadata can't be re-downloaded
  const repairable = missing.filter((s) => s.source?.repo);
  const unrepairable = missing.filter((s) => !s.source?.repo);

  if (repairable.length === 0) {
    await showError(
      `${missing.length} skill(s) missing on disk but none have source metadata to re-download. ` +
        `Remove stale entries with Uninstall or recreate them manually.`,
    );
    return;
  }

  const result = await runWithProgress(
    `Repairing ${repairable.length} missing skill(s)…`,
    async (progress) => {
      let repaired = 0;
      let failed = 0;

      for (const [idx, skill] of repairable.entries()) {
        progress.report({
          message: `[${idx + 1}/${repairable.length}] ${skill.name}`,
          increment: Math.round(((idx + 1) / repairable.length) * 100),
        });

        const source = buildSourceFromEntry(skill);
        if (!source) {
          failed++;
          continue;
        }

        try {
          // Remove the stale manifest entry so the pipeline doesn't reject
          // the install as a duplicate — the files are already gone from disk.
          const freshManifest = readManifest(state.paths.manifest);
          removeSkill(freshManifest, skill.name);
          writeManifest(state.paths.manifest, freshManifest);

          const installResult = await runInstallPipeline(state.paths, {
            source,
            options: {
              category: skill.category,
              subcategory: skill.subcategory ?? undefined,
              providers: skill.providers,
              createCategory: true,
              force: true,
            },
            noSkillfile: true,
            orchestrator: state.orchestrator,
            githubToken: await state.secrets.get('GITHUB_TOKEN'),
          });

          if (installResult.success) repaired++;
          else failed++;
        } catch {
          failed++;
        }
      }

      return { repaired, failed };
    },
  );

  state.fireInstalledChange();

  let msg = `Repair complete — repaired: ${result.repaired}, failed: ${result.failed}`;
  if (unrepairable.length > 0) {
    msg += `, ${unrepairable.length} local-only skill(s) cannot be re-downloaded`;
  }
  await showInfo(msg);
}

function buildSourceFromEntry(skill: SkillEntry): InstallSource | null {
  const src = skill.source;
  if (!src?.repo) return null;

  return {
    type: 'github-url',
    repoUrl: src.repo,
    skillPath: src.original_path || '.',
    ref: src.ref || 'HEAD',
    marketplace: src.marketplace,
  };
}
