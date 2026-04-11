import type { LibraryPaths, MetaSearchResult } from '@agent-skills/core';
import { createMetaOrchestrator, EnvSecretBackend } from '@agent-skills/core';
import pc from 'picocolors';
import { flag, parseArgs } from '../args.js';

export async function runSearch(paths: LibraryPaths, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const query = args.positionals.join(' ').trim();
  const sourceFilter = flag(args, 'source');
  const limitStr = flag(args, 'limit');
  const limit = limitStr ? parseInt(limitStr, 10) : 25;

  if (!query) {
    console.error(pc.red('Error: provide a search query as a positional argument'));
    console.error(pc.dim("Example: agent-skills search 'docker optimization'"));
    return 1;
  }

  const orchestrator = createMetaOrchestrator(
    new EnvSecretBackend(),
    paths,
    sourceFilter ? { enabledAdapters: sourceFilter.split(',').map((s) => s.trim()) } : undefined,
  );

  console.log(pc.dim(`Searching ${orchestrator.listAdapters().length} marketplace(s)...`));
  console.log('');

  const report = await orchestrator.searchAll({ query, limit });

  // Per-adapter status line
  for (const [id, status] of Object.entries(report.perAdapter)) {
    const label = id.padEnd(10);
    if (status.error) {
      console.log(pc.red(`  ✗ ${label}`), pc.dim(`(${status.durationMs}ms)`), pc.red(status.error));
    } else {
      console.log(
        pc.green(`  ✓ ${label}`),
        pc.dim(`(${status.durationMs}ms)`),
        `${status.count} result(s)`,
      );
    }
  }
  console.log('');

  if (report.results.length === 0) {
    console.log(pc.yellow('No results found.'));
    return 0;
  }

  // Render result list
  console.log(pc.bold(`Found ${report.results.length} unique skill(s):`));
  console.log('');

  for (const result of report.results) {
    printResult(result);
  }

  console.log('');
  console.log(pc.dim('Install a result with:'));
  console.log(
    pc.dim('  agent-skills install --github <repo-url> --category=<category>'),
  );
  console.log('');

  return 0;
}

function printResult(result: MetaSearchResult): void {
  const tier = trustBadge(result.trustScore ?? 0);
  const stars = result.stars ? pc.yellow(`★ ${result.stars}`) : pc.dim('—');
  const name = pc.bold(result.name);
  const market = pc.cyan(`[${result.marketplace}]`);

  console.log(`  ${tier} ${market} ${name}  ${stars}`);
  if (result.description) {
    console.log(`    ${pc.dim(truncate(result.description, 100))}`);
  }
  if (result.repo) {
    console.log(`    ${pc.dim(result.repo)}`);
  }
  if (result.alsoFoundIn.length > 0) {
    console.log(`    ${pc.dim('also in: ' + result.alsoFoundIn.join(', '))}`);
  }
  console.log('');
}

function trustBadge(score: number): string {
  if (score >= 100) return pc.green('●');
  if (score >= 80) return pc.green('◉');
  if (score >= 50) return pc.yellow('◎');
  return pc.dim('○');
}

function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max - 1) + '…';
}
