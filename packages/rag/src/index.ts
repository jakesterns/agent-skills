/**
 * @agent-skills/rag — public API barrel
 *
 * This is the only file that downstream consumers (core, cli, extension,
 * mcp-server) should import from. Internal modules like store.ts and
 * embeddings/local.ts are not re-exported because they're implementation
 * details that may change.
 */

export * from './types.js';
export { chunkSkill, chunkReference } from './chunker.js';
export { resolveTier, createEmbeddingProvider } from './embeddings/provider.js';
export { createRagIndex } from './indexer.js';
