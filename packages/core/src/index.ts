/**
 * @agent-skills/core — Public API barrel
 *
 * The VS Code extension and the CLI both import from this entry point.
 * Adapter implementations live under ./search/ and are re-exported via meta.ts
 * once Phase 4b lands.
 */

export * from './types.js';
export * from './config.js';
export * from './catalog.js';
export * from './manifest.js';
export * from './secrets.js';
export * from './fetch.js';
export * from './scan.js';
export * from './scanTree.js';
export * from './updates.js';
export * from './scaffold.js';
export * from './transform.js';
export * from './categorize.js';
export * from './install.js';
export * from './linkProviders.js';
export * from './references.js';
export * from './skillfile.js';
export * from './pipeline.js';
export * from './search/index.js';
