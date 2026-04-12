/**
 * esbuild bundling script for the VS Code extension.
 *
 * Two distinct build targets:
 *
 *   1. Extension host code → dist/extension.js
 *      Platform: node, format: cjs, vscode external.
 *      This includes activation, commands, tree views, and the controllers
 *      that own each webview panel. The webview controllers communicate
 *      with the React UIs via postMessage.
 *
 *   2. Webview UIs → dist/webviews/<name>.js
 *      Platform: browser, format: iife (a single global), no externals.
 *      Each webview is a self-contained React app loaded into a sandboxed
 *      VS Code webview. They use `acquireVsCodeApi()` to talk back to the
 *      extension host. CSS is bundled inline via the `css` loader.
 *
 * The two targets share TypeScript types via @agent-skills/core (data shapes
 * only — no extension-host code is imported into the browser bundle).
 */

import esbuild from 'esbuild';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const watch = process.argv.includes('--watch');
const minify = !watch;

// ============================================================
// Discover webview entry points
// ============================================================
//
// Convention: every directory under src/webviews/<name>/ui/ that contains
// an index.tsx becomes a webview bundle named dist/webviews/<name>.js.
function discoverWebviews() {
  const webviewsRoot = 'src/webviews';
  const entries = {};
  if (!safeIsDir(webviewsRoot)) return entries;

  for (const name of readdirSync(webviewsRoot)) {
    if (name === 'shared') continue;
    const entry = join(webviewsRoot, name, 'ui', 'index.tsx');
    try {
      statSync(entry);
      entries[`webviews/${name}`] = entry;
    } catch {
      // No UI yet — skip
    }
  }
  return entries;
}

function safeIsDir(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// ============================================================
// Build configurations
// ============================================================

/**
 * Native-binary packages that esbuild cannot bundle. They contain `.node`
 * files that have to be loaded at runtime via require() from the actual
 * node_modules directory. Marking them external means:
 *
 *   1. esbuild leaves the `require('@xenova/transformers')` calls in
 *      dist/extension.js untouched
 *   2. Node resolves them at runtime from the .vsix's node_modules/
 *   3. The native binaries get loaded normally
 *
 * The trade-off is that the .vsix has to ship these packages in
 * node_modules/, which makes the package larger but is the only way to
 * get native code inside a VS Code extension.
 *
 * Phase 7 (RAG) introduced this requirement. Pre-Phase-7 the bundle was
 * fully self-contained because everything was pure JS.
 */
const NATIVE_EXTERNALS = [
  '@xenova/transformers',
  'onnxruntime-node',
  '@lancedb/lancedb',
  '@lancedb/lancedb-darwin-arm64',
  '@lancedb/lancedb-darwin-x64',
  '@lancedb/lancedb-linux-x64-gnu',
  '@lancedb/lancedb-linux-arm64-gnu',
  '@lancedb/lancedb-win32-x64-msvc',
  // Sharp / image processing pulled in by transformers (optional dep)
  'sharp',
];

/** @type {esbuild.BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode', ...NATIVE_EXTERNALS],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !minify,
  minify,
  treeShaking: true,
  logLevel: 'info',
  loader: { '.md': 'text', '.node': 'file' },
};

const webviewEntries = discoverWebviews();

/** @type {esbuild.BuildOptions} */
const webviewConfig = {
  entryPoints: webviewEntries,
  bundle: true,
  outdir: 'dist',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  sourcemap: !minify,
  minify,
  treeShaking: true,
  logLevel: 'info',
  loader: {
    '.css': 'css',
    '.svg': 'text',
  },
  define: {
    'process.env.NODE_ENV': minify ? '"production"' : '"development"',
  },
};

// ============================================================
// Run
// ============================================================

/**
 * MCP server — standalone bundle shipped inside the .vsix so the extension
 * can point Claude Code, Codex, Gemini, Cline at a local server without
 * requiring `npm publish` of @agent-skills/mcp-server.
 */
const mcpServerEntry = '../packages/mcp-server/src/index.ts';
/** @type {esbuild.BuildOptions} */
const mcpServerConfig = {
  entryPoints: [mcpServerEntry],
  bundle: true,
  outfile: 'dist/mcp-server.js',
  external: [...NATIVE_EXTERNALS],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: false,
  minify,
  treeShaking: true,
  logLevel: 'info',
};

const hasWebviews = Object.keys(webviewEntries).length > 0;

if (watch) {
  const extCtx = await esbuild.context(extensionConfig);
  await extCtx.watch();
  if (hasWebviews) {
    const webCtx = await esbuild.context(webviewConfig);
    await webCtx.watch();
  }
  console.log('[esbuild] watching for changes...');
} else {
  await esbuild.build(extensionConfig);
  if (hasWebviews) {
    await esbuild.build(webviewConfig);
  }
  // Bundle the MCP server as a standalone file
  try {
    await esbuild.build(mcpServerConfig);
  } catch (err) {
    console.warn('[esbuild] MCP server bundle skipped:', err.message);
  }
  console.log('[esbuild] build complete');
}
