import type { LibraryPaths } from '@agent-skills/core';
import {
  cleanupReferenceStaging,
  fetchReference,
  installReference,
  scanReference,
} from '@agent-skills/core';
import pc from 'picocolors';
import { flag, parseArgs } from '../args.js';

export async function runInstallReference(
  paths: LibraryPaths,
  argv: string[],
): Promise<number> {
  const args = parseArgs(argv);

  const source = args.positionals[0];
  const topic = flag(args, 'topic');
  const subtopic = flag(args, 'subtopic');
  const name = flag(args, 'name');
  const ref = flag(args, 'ref');

  if (!source) {
    console.error(pc.red('Error: source URL is required as a positional argument'));
    return 1;
  }
  if (!topic) {
    console.error(pc.red('Error: --topic is required'));
    return 1;
  }

  console.log(pc.dim('Fetching reference...'));
  const fetchResult = await fetchReference(paths, source, ref ?? 'HEAD');

  console.log(pc.dim('Scanning...'));
  const scanResult = scanReference(fetchResult.stagedFile);
  if (scanResult.result === 'FAIL') {
    console.error(pc.red(`Scan failed: ${scanResult.warnings.join('; ')}`));
    cleanupReferenceStaging(paths);
    return 1;
  }
  if (scanResult.warnings.length > 0) {
    for (const w of scanResult.warnings) {
      console.warn(pc.yellow(`  WARN: ${w}`));
    }
  }

  console.log(pc.dim('Installing...'));
  const installResult = await installReference(paths, {
    stagedFile: fetchResult.stagedFile,
    topic,
    subtopic,
    name,
    source,
    ref,
  });

  cleanupReferenceStaging(paths);

  console.log('');
  console.log(pc.green(pc.bold(`✓ Reference installed: ${installResult.name}`)));
  console.log(pc.dim(`  Installed at: ${installResult.installPath}`));
  console.log(pc.dim(`  sha256: ${installResult.sha256}`));
  console.log('');
  return 0;
}
