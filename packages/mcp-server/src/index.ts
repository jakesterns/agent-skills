#!/usr/bin/env node
/**
 * @agent-skills/mcp-server — MCP stdio server exposing the local skill index
 *
 * This is the cross-vendor surface for Phase 7. Once a user installs this
 * server and adds it to their agent's MCP config, ANY MCP-capable agent —
 * Claude Code, Codex CLI, Cursor, Cline, Gemini CLI, Antigravity, and any
 * future entrant — can semantically search the user's local skill library
 * by calling the `find_skill` tool.
 *
 * The server exposes one tool initially:
 *
 *   find_skill(query, limit?, type?)
 *     → SearchResult[]
 *
 * It uses stdio transport so the host agent can spawn it as a subprocess
 * via `npx -y @agent-skills/mcp-server` (or via a global install).
 *
 * Authentication:
 *   - SKILLSMP_API_KEY  (not used by find_skill, reserved for future tools)
 *   - GITHUB_TOKEN      (not used by find_skill, reserved for future tools)
 *   - OPENAI_API_KEY    (optional, upgrades the embedding tier to OpenAI)
 *   - VOYAGE_API_KEY    (optional, upgrades the embedding tier to Voyage)
 *
 * Library location:
 *   - Defaults to ~/.agent-skills/ via resolveLibraryPaths()
 *   - Override with the AGENT_SKILLS_HOME environment variable
 *
 * Future tools to add (not in v1):
 *   - list_categories             — return the full category tree
 *   - get_skill(name)             — return a specific skill's full content
 *   - install_skill(url, category)— forward to the install pipeline
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  EnvSecretBackend,
  loadMarketplaceConfig,
  readManifest,
  resolveLibraryPaths,
} from '@agent-skills/core';
import { createRagIndex } from '@agent-skills/rag';
import type { RagIndex, SearchResult } from '@agent-skills/rag';

// ============================================================
// Lazy RagIndex initialization
// ============================================================
//
// We don't construct the index at server startup because that would pay
// the cold-start cost (model load + LanceDB binary load) for every spawn,
// even if the agent never calls find_skill. Instead, the first call to
// find_skill triggers construction and the result is cached for the
// lifetime of the process.

let cachedIndex: RagIndex | null = null;
let cachedIndexError: Error | null = null;

async function getIndex(): Promise<RagIndex> {
  if (cachedIndex) return cachedIndex;

  // Allow retry: if a previous attempt failed (e.g. transient disk issue),
  // clear the cached error so the next call can retry rather than permanently fail.
  // cachedIndex being null while cachedIndexError is set = last attempt failed.
  if (cachedIndexError) {
    console.warn('[agent-skills] Previous RAG index creation failed; retrying…');
    cachedIndexError = null;
  }

  try {
    const paths = resolveLibraryPaths();
    const config = loadMarketplaceConfig(paths);
    const ragConfig = config.rag ?? {
      enabled: true,
      default_model: 'auto' as const,
      chunk_size: 512,
      chunk_overlap: 50,
      min_score: 0.3,
    };

    cachedIndex = await createRagIndex({
      paths,
      secrets: new EnvSecretBackend(),
      config: ragConfig,
    });
    return cachedIndex;
  } catch (err) {
    cachedIndexError = err as Error;
    throw cachedIndexError;
  }
}

// ============================================================
// MCP server setup
// ============================================================

const server = new McpServer({
  name: 'agent-skills',
  version: '0.1.0',
});

// ============================================================
// Tool: find_skill
// ============================================================

server.tool(
  'find_skill',
  'Semantic search over the local Agent Skills library. Returns ranked skills and references that match the natural-language query.',
  {
    query: z.string().describe(
      'Natural-language description of the task. The query is embedded with the same model used to index the library, so the best matches surface first.',
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe('Maximum number of results to return. Defaults to 10.'),
    type: z
      .enum(['skill', 'reference', 'any'])
      .optional()
      .describe(
        'Filter by record type. "skill" returns only executable skills, "reference" returns only markdown reference documents, "any" returns both. Defaults to "any".',
      ),
  },
  async ({ query, limit, type }) => {
    const maxResults = limit ?? 10;
    let results: SearchResult[];

    // Try RAG index first (highest quality — vector similarity)
    try {
      const index = await getIndex();
      results = await index.findSkills(query, {
        limit: maxResults,
        type: type ?? 'any',
      });
    } catch {
      // RAG unavailable — fall back to manifest keyword search
      // This ensures find_skill works for ALL users even without
      // the embedding runtime installed
      results = keywordSearchManifest(query, maxResults);
    }

    if (results.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: `No skills matched the query "${query}". Try a different phrasing, or check that your local library has skills installed under ~/.agent-skills/skills/.`,
          },
        ],
      };
    }

    const formatted = formatResults(results);
    return {
      content: [{ type: 'text', text: formatted }],
    };
  },
);

// ============================================================
// Helpers
// ============================================================

/**
 * Format results as a markdown-style list. MCP tool responses are plain
 * text by spec, but markdown renders cleanly in every host agent's
 * tool-output panel and is easy for the model to read.
 */
/**
 * Fallback keyword search over skills.json manifest when RAG is unavailable.
 * Matches the query against skill name, description, tags, and category.
 * Lower quality than vector search but works without any embedding model.
 */
function keywordSearchManifest(query: string, limit: number): SearchResult[] {
  try {
    const paths = resolveLibraryPaths();
    const manifest = readManifest(paths.manifest);
    const queryLower = query.toLowerCase();
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);

    const scored: Array<{ skill: typeof manifest.skills[0]; score: number }> = [];

    for (const skill of manifest.skills) {
      const haystack = [
        skill.name,
        skill.display_name,
        skill.description,
        skill.category,
        ...skill.tags,
      ].join(' ').toLowerCase();

      let score = 0;
      for (const word of queryWords) {
        if (haystack.includes(word)) score++;
      }
      if (skill.name.toLowerCase().includes(queryLower)) score += 3;
      if (skill.description.toLowerCase().includes(queryLower)) score += 2;

      if (score > 0) {
        scored.push({ skill, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map(({ skill, score }) => ({
      type: 'skill' as const,
      name: skill.name,
      category: skill.category,
      subcategory: skill.subcategory ?? '',
      installPath: skill.install_path,
      score: Math.min(score / 5, 1),
      matchedChunk: skill.description,
    }));
  } catch {
    return [];
  }
}

function formatResults(results: SearchResult[]): string {
  const lines: string[] = [];
  lines.push(`Found ${results.length} matching skill(s):\n`);

  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    const scorePct = Math.round(r.score * 100);
    const subcategory = r.subcategory ? `/${r.subcategory}` : '';

    lines.push(`## ${i + 1}. ${r.name} (${r.type}) — ${scorePct}% match`);
    lines.push(`- **Path:** \`${r.installPath}\``);
    lines.push(`- **Category:** \`${r.category}${subcategory}\``);
    lines.push('');
    lines.push(`> ${r.matchedChunk.replace(/\s+/g, ' ').slice(0, 300).trim()}${r.matchedChunk.length > 300 ? '…' : ''}`);
    lines.push('');
  }

  lines.push(
    '\n_To use any of these skills in your current task, read the corresponding `skill.md` file from the path above and follow its instructions._',
  );

  return lines.join('\n');
}

// ============================================================
// Lifecycle
// ============================================================

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Stay alive until the host disconnects. The MCP SDK handles graceful
  // shutdown automatically; this just keeps the event loop spinning.
  await new Promise<void>((resolve) => {
    process.on('SIGTERM', resolve);
    process.on('SIGINT', resolve);
  });

  // Clean up the index if it was constructed
  if (cachedIndex) {
    await cachedIndex.close().catch(() => undefined);
  }
}

main().catch((err: Error) => {
  // Stderr is the only safe channel for diagnostics in an MCP stdio server.
  // Stdout is reserved for the JSON-RPC protocol.
  process.stderr.write(`agent-skills mcp-server: fatal error: ${err.message}\n`);
  process.exit(1);
});
