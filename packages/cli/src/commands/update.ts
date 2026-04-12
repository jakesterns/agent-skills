/**
 * update.ts — Check for and apply skill updates
 *
 * Usage:
 *   agent-skills update              # check all installed skills
 *   agent-skills update --all        # check and apply all safe updates
 *   agent-skills update <name>       # check/update a specific skill
 *   agent-skills update --force      # update even locally-modified skills
 */

import type { LibraryPaths } from '@agent-skills/core';
import {
  checkForUpdates,
  runInstallPipeline,
  readManifest,
} from '@agent-skills/core';
import type { UpdateCheckReport } from '@agent-skills/core';

export async function runUpdate(paths: LibraryPaths, args: string[]): Promise<number> {
  const applyAll = args.includes('--all');
  const force = args.includes('--force');
  const skillNames = args.filter((a) => !a.startsWith('--'));

  // Get GitHub token from env
  const githubToken = process.env.GITHUB_TOKEN;

  console.log('\x1b[2mChecking for updates...\x1b[22m\n');

  const report = await checkForUpdates(paths, {
    githubToken,
    skillNames: skillNames.length > 0 ? skillNames : undefined,
  });

  // Display results
  printReport(report);

  if (report.updatesAvailable === 0 && report.conflicts === 0) {
    console.log('\n\x1b[32mAll skills are up to date.\x1b[39m');
    return 0;
  }

  // If --all flag, apply updates
  if (applyAll) {
    const toUpdate = report.skills.filter((s) => {
      if (s.status === 'update-available') return true;
      if (s.status === 'conflict' && force) return true;
      return false;
    });

    if (toUpdate.length === 0) {
      console.log('\nNo safe updates to apply.');
      if (report.conflicts > 0 && !force) {
        console.log('Use --force to update skills with local modifications.');
      }
      return 0;
    }

    console.log(`\n\x1b[1mApplying ${toUpdate.length} update(s)...\x1b[22m\n`);

    const manifest = readManifest(paths.manifest);
    let succeeded = 0;
    let failed = 0;

    for (const info of toUpdate) {
      const skill = manifest.skills.find((s) => s.name === info.name);
      if (!skill?.source) {
        console.log(`  \x1b[33m⚠ ${info.name}: no source metadata, skipping\x1b[39m`);
        failed++;
        continue;
      }

      process.stdout.write(`  Updating ${info.name}...`);

      try {
        const result = await runInstallPipeline(paths, {
          source: {
            type: 'github-url',
            repoUrl: skill.source.repo,
            skillPath: skill.source.original_path,
            ref: skill.source.ref,
            marketplace: skill.source.marketplace,
          },
          options: {
            category: skill.category,
            force: true,
            noSkillfile: true,
          },
          onProgress: () => {},
        });

        if (result.success) {
          console.log(` \x1b[32m✓ updated\x1b[39m`);
          succeeded++;
        } else {
          console.log(` \x1b[31m✗ ${result.error}\x1b[39m`);
          failed++;
        }
      } catch (err) {
        console.log(` \x1b[31m✗ ${(err as Error).message}\x1b[39m`);
        failed++;
      }
    }

    console.log(`\n\x1b[1mUpdate complete:\x1b[22m ${succeeded} succeeded, ${failed} failed`);
  }

  return 0;
}

function printReport(report: UpdateCheckReport): void {
  const icons: Record<string, string> = {
    'up-to-date': '\x1b[32m✓\x1b[39m',
    'update-available': '\x1b[33m↑\x1b[39m',
    'locally-modified': '\x1b[36m✎\x1b[39m',
    'conflict': '\x1b[31m⚠\x1b[39m',
    'local-only': '\x1b[2m·\x1b[22m',
    'check-failed': '\x1b[31m✗\x1b[39m',
  };

  for (const skill of report.skills) {
    const icon = icons[skill.status] ?? '?';
    console.log(`  ${icon} ${skill.name} — ${skill.message}`);
  }

  console.log(`\n  Total: ${report.totalInstalled} | ` +
    `Up to date: ${report.upToDate} | ` +
    `Updates: ${report.updatesAvailable} | ` +
    `Modified: ${report.locallyModified} | ` +
    `Conflicts: ${report.conflicts}`);
}
