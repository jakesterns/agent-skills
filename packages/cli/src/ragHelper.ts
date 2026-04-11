/**
 * ragHelper.ts — Lazy RagIndex construction for CLI commands
 *
 * The CLI is a short-lived process — every invocation pays the cold-start
 * cost of loading the embedding model and opening LanceDB. We don't want
 * commands like `agent-skills list` to incur that cost since they don't
 * need retrieval, so the helper is opt-in: only commands that actually
 * need an index call `getRagIndex(paths)`.
 *
 * The helper handles layered tier resolution: if the user has
 * OPENAI_API_KEY or VOYAGE_API_KEY in their environment, those win over
 * the local model.
 */

import { EnvSecretBackend, type LibraryPaths, loadMarketplaceConfig } from '@agent-skills/core';
import { createRagIndex } from '@agent-skills/rag';
import type { RagIndex } from '@agent-skills/rag';

export async function getRagIndex(paths: LibraryPaths): Promise<RagIndex> {
  const config = loadMarketplaceConfig(paths);
  const ragConfig = config.rag ?? {
    enabled: true,
    default_model: 'auto' as const,
    chunk_size: 512,
    chunk_overlap: 50,
    min_score: 0.3,
  };

  return createRagIndex({
    paths,
    secrets: new EnvSecretBackend(),
    config: ragConfig,
  });
}
