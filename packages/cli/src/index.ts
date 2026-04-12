#!/usr/bin/env node
/**
 * @agent-skills/cli — TypeScript-based CLI binary
 *
 * This is the headless companion to the VS Code extension. It wraps
 * @agent-skills/core and exposes the same command surface as the legacy
 * bash CLI (scripts/install-skill.sh) so that CI environments and power
 * users have a path that doesn't need bash.
 *
 * Commands implemented in Phase 4a (no marketplace adapters yet):
 *   help                                 Print usage
 *   list [--marketplace]                 List installed skills
 *   status                               Show Skillfile status
 *   lock                                 Generate Skillfile.lock
 *   install --github <url> [opts]        Install from a GitHub URL
 *   install-reference <url> [opts]       Install a reference markdown file
 *   uninstall <name>                     Remove an installed skill
 *   uninstall-reference <name>           Remove an installed reference
 *
 * Phase 4b will add `search` and `install <name@market>` once the
 * marketplace adapters land.
 */

import { resolveLibraryPaths } from '@agent-skills/core';
import { runFind } from './commands/find.js';
import { runHelp } from './commands/help.js';
import { runInstall } from './commands/install.js';
import { runInstallReference } from './commands/install-reference.js';
import { runList } from './commands/list.js';
import { runLock } from './commands/lock.js';
import { runSearch } from './commands/search.js';
import { runStatus } from './commands/status.js';
import { runRestore } from './commands/restore.js';
import { runScan } from './commands/scan.js';
import { runUninstall } from './commands/uninstall.js';
import { runUninstallReference } from './commands/uninstall-reference.js';
import { runUpdate } from './commands/update.js';
import { runCreate } from './commands/create.js';

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    runHelp();
    return 0;
  }

  const command = argv[0]!;
  const rest = argv.slice(1);
  const paths = resolveLibraryPaths();

  try {
    switch (command) {
      case 'help':
      case '--help':
      case '-h':
        runHelp();
        return 0;

      case 'search':
        return await runSearch(paths, rest);

      case 'find':
        return await runFind(paths, rest);

      case 'list':
        return await runList(paths, rest);

      case 'status':
        return await runStatus(paths, rest);

      case 'lock':
        return await runLock(paths, rest);

      case 'install':
        return await runInstall(paths, rest);

      case 'install-reference':
        return await runInstallReference(paths, rest);

      case 'uninstall':
        return await runUninstall(paths, rest);

      case 'uninstall-reference':
        return await runUninstallReference(paths, rest);

      case 'update':
        return await runUpdate(paths, rest);

      case 'restore':
        return await runRestore(paths, rest);

      case 'scan':
        return await runScan(paths, rest);

      case 'create':
        return await runCreate(paths, rest);

      default:
        console.error(`Unknown command: ${command}`);
        console.error(`Run '${process.argv[1]} help' for usage.`);
        return 1;
    }
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
