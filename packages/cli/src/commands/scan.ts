/**
 * scan.ts — Scan installed skills for security issues
 *
 * Usage:
 *   agent-skills scan              # scan all installed skills
 *   agent-skills scan <name>       # scan a specific skill
 */

import type { LibraryPaths } from '@agent-skills/core';
import {
  loadMarketplaceConfig,
  scanInstalledTree,
} from '@agent-skills/core';

export async function runScan(paths: LibraryPaths, _args: string[]): Promise<number> {
  const config = loadMarketplaceConfig(paths);

  console.log('\x1b[2mScanning installed skills...\x1b[22m\n');

  const report = await scanInstalledTree(paths, config);

  if (report.totalSkills === 0) {
    console.log('No installed skills found to scan.');
    return 0;
  }

  for (const skill of report.skills) {
    const icon = skill.report.result === 'PASS'
      ? '\x1b[32m✓\x1b[39m'
      : skill.report.result === 'WARN'
        ? '\x1b[33m⚠\x1b[39m'
        : '\x1b[31m✗\x1b[39m';

    console.log(`  ${icon} ${skill.name} (${skill.installPath})`);

    if (skill.report.frontmatterErrors.length > 0) {
      for (const err of skill.report.frontmatterErrors) {
        console.log(`    \x1b[2mFrontmatter: ${err}\x1b[22m`);
      }
    }

    for (const finding of skill.report.findings) {
      console.log(`    [${finding.severity}] ${finding.category}: ${finding.description}`);
      if (finding.file) console.log(`           File: ${finding.file}`);
    }

    if (skill.report.result === 'PASS' && skill.report.findings.length === 0) {
      console.log('    \x1b[2mNo issues found.\x1b[22m');
    }
  }

  console.log(`\n\x1b[1mScan complete:\x1b[22m ${report.totalSkills} skill(s) — ` +
    `${report.passed} passed, ${report.warned} warned, ${report.failed} failed`);

  return report.failed > 0 ? 1 : 0;
}
