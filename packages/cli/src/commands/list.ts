import type { LibraryPaths } from '@agent-skills/core';
import { listInstalledSkills, listMarketplaceSkills } from '@agent-skills/core';
import pc from 'picocolors';
import { bool, parseArgs } from '../args.js';

export async function runList(paths: LibraryPaths, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const marketplaceOnly = bool(args, 'marketplace');

  const skills = marketplaceOnly ? listMarketplaceSkills(paths) : listInstalledSkills(paths);

  if (skills.length === 0) {
    console.log(pc.yellow('  No skills installed.'));
    return 0;
  }

  console.log('');
  console.log(
    pc.bold(
      `  ${'NAME'.padEnd(22)} ${'CATEGORY'.padEnd(15)} ${'VERSION'.padEnd(10)} ${'SOURCE'.padEnd(8)} DESCRIPTION`,
    ),
  );
  console.log(
    `  ${'----'.padEnd(22)} ${'--------'.padEnd(15)} ${'-------'.padEnd(10)} ${'------'.padEnd(8)} -----------`,
  );

  for (const skill of skills) {
    const sourceLabel = skill.source ? 'market' : 'local';
    const desc = skill.description.length > 40 ? skill.description.slice(0, 40) : skill.description;
    console.log(
      `  ${skill.name.padEnd(22)} ${skill.category.padEnd(15)} ${skill.version.padEnd(10)} ${sourceLabel.padEnd(8)} ${desc}`,
    );
  }
  console.log('');
  console.log(pc.green(`  Total: ${skills.length} skill(s)`));
  return 0;
}
