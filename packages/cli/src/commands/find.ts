/**
 * find.ts — Semantic search over the local skill library
 *
 * Phase 7 CLI surface for the RAG retrieval engine. Embeds the query via
 * the layered tier (cloud > local) and returns ranked SearchResults from
 * the LanceDB index.
 *
 * Usage:
 *   agent-skills find "review my typescript pull request"
 *   agent-skills find --type=reference "owasp top 10"
 *   agent-skills find --limit=5 --reindex "deploy to docker"
 */

import type { LibraryPaths } from '@agent-skills/core';
import pc from 'picocolors';
import { bool, flag, parseArgs } from '../args.js';
import { getRagIndex } from '../ragHelper.js';

export async function runFind(paths: LibraryPaths, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const query = args.positionals.join(' ').trim();

  if (!query && !bool(args, 'reindex')) {
    console.error(pc.red('Error: provide a search query as a positional argument'));
    console.error(pc.dim("Example: agent-skills find 'review my typescript code'"));
    return 1;
  }

  const limit = parseIntOr(flag(args, 'limit'), 10);
  const typeFilter = flag(args, 'type') as 'skill' | 'reference' | 'any' | undefined;
  const minScore = flag(args, 'min-score') ? parseFloat(flag(args, 'min-score')!) : undefined;

  console.log(pc.dim('Loading RAG index…'));
  const index = await getRagIndex(paths);

  // Reindex shortcut: rebuild the entire index from skills.json before querying
  if (bool(args, 'reindex')) {
    console.log(pc.dim('Rebuilding the index from skills.json…'));
    const result = await index.reindexAll();
    console.log(
      pc.green(
        `✓ Reindexed ${result.indexed} item(s) (${result.failed} failed)`,
      ),
    );
    if (!query) {
      await index.close();
      return 0;
    }
  }

  const total = await index.chunkCount();
  if (total === 0) {
    console.log(pc.yellow('Index is empty. Run `agent-skills find --reindex` to bootstrap.'));
    await index.close();
    return 1;
  }

  console.log(pc.dim(`Searching ${total} chunk(s) for: "${query}"`));
  console.log('');

  const results = await index.findSkills(query, {
    limit,
    type: typeFilter ?? 'any',
    minScore,
  });

  if (results.length === 0) {
    console.log(pc.yellow('No matches found.'));
    await index.close();
    return 0;
  }

  // Print results as a ranked card list
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    const rank = pc.bold(pc.cyan(`${i + 1}.`));
    const score = scoreBadge(r.score);
    const subcat = r.subcategory ? `/${r.subcategory}` : '';
    const heading = `${rank} ${score} ${pc.bold(r.name)} ${pc.dim(`(${r.type})`)}`;
    const path = pc.dim(`   ${r.installPath}`);
    const cat = pc.dim(`   ${r.category}${subcat}`);
    const excerpt = pc.dim(`   ${truncate(r.matchedChunk.replace(/\s+/g, ' '), 140)}`);

    console.log(heading);
    console.log(cat);
    console.log(path);
    console.log(excerpt);
    console.log('');
  }

  await index.close();
  return 0;
}

function scoreBadge(score: number): string {
  const pct = Math.round(score * 100);
  if (score >= 0.7) return pc.green(`[${pct}%]`);
  if (score >= 0.5) return pc.yellow(`[${pct}%]`);
  return pc.dim(`[${pct}%]`);
}

function parseIntOr(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}
