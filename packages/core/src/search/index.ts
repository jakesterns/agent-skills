/**
 * Search subsystem barrel.
 *
 * Adapters and the meta orchestrator are surfaced through this file so
 * that consumers can import everything search-related with a single line:
 *
 *     import { createMetaOrchestrator, MetaOrchestrator } from '@agent-skills/core';
 *
 * The CLI uses `createMetaOrchestrator(secrets)` which is the simplest
 * factory. The VS Code extension constructs its own MetaOrchestrator with
 * a VSCodeSecretBackend injected.
 */

export * from './adapter.js';
export * from './skillsmp.js';
export * from './vercel.js';
export * from './anthropic.js';
export * from './github.js';
export * from './github-catalog.js';
export * from './meta.js';
