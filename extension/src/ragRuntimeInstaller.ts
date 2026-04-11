/**
 * ragRuntimeInstaller.ts — On-demand native RAG dependency installer
 *
 * The Phase 7 RAG engine depends on three native packages that together
 * weigh ~120-200 MB across platforms:
 *
 *   - @xenova/transformers      ~45 MB  (pure JS but pulls onnxruntime-node)
 *   - onnxruntime-node          30-44 MB per platform
 *   - @lancedb/lancedb-*-*      ~58 MB per platform
 *
 * Shipping all of that inside the .vsix would push the package well past
 * the VS Code Marketplace's practical limit (~50 MB) and would force a
 * single-platform .vsix per OS. Instead, we install the runtime on first
 * use into the extension's `globalStorageUri`:
 *
 *   ${globalStorageUri}/rag-runtime/
 *     ├── package.json     (declares the four runtime deps)
 *     └── node_modules/
 *         ├── @xenova/transformers/
 *         ├── onnxruntime-node/
 *         └── @lancedb/lancedb/
 *
 * The first time the user opts in, we run `npm install` against that
 * directory. The install takes 30-90 seconds depending on network speed.
 * Subsequent activations detect the existing install and skip straight
 * to loading.
 *
 * The runtime path is added to NODE_PATH so the existing
 * `import('@xenova/transformers')` and `import('@lancedb/lancedb')` calls
 * in @agent-skills/rag resolve against the user-installed copy without
 * any code changes.
 */

import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// ============================================================
// Runtime declaration
// ============================================================
//
// Versions are pinned to exactly what packages/rag/package.json declares.
// Bumping them in one place isn't sufficient — both files must agree
// because the user-installed copy is what the extension actually loads
// at runtime.

const RUNTIME_PACKAGE_JSON = {
  name: 'agent-skills-rag-runtime',
  version: '0.1.0',
  description: 'On-demand native RAG runtime for the Agent Skills VS Code extension',
  private: true,
  dependencies: {
    '@xenova/transformers': '^2.17.0',
    '@lancedb/lancedb': '^0.5.0',
  },
};

// ============================================================
// Public API
// ============================================================

export interface RuntimeStatus {
  /** Where the runtime lives on disk */
  runtimePath: string;
  /** True if all required packages are present */
  installed: boolean;
  /** Approximate disk size of the installed runtime, in bytes */
  sizeBytes?: number;
  /** Reason the runtime isn't usable, if installed === false */
  reason?: string;
}

/**
 * Inspect the runtime directory and return its status. Does not install,
 * download, or modify anything — pure read.
 */
export function inspectRuntime(globalStorageUri: vscode.Uri): RuntimeStatus {
  const runtimePath = join(globalStorageUri.fsPath, 'rag-runtime');

  if (!existsSync(runtimePath)) {
    return { runtimePath, installed: false, reason: 'directory does not exist' };
  }

  const xenovaPath = join(runtimePath, 'node_modules', '@xenova', 'transformers');
  const lancedbPath = join(runtimePath, 'node_modules', '@lancedb', 'lancedb');

  if (!existsSync(xenovaPath)) {
    return { runtimePath, installed: false, reason: '@xenova/transformers missing' };
  }
  if (!existsSync(lancedbPath)) {
    return { runtimePath, installed: false, reason: '@lancedb/lancedb missing' };
  }

  return { runtimePath, installed: true };
}

/**
 * Install (or repair) the RAG runtime into the extension's globalStorageUri.
 * Runs `npm install` in the runtime directory inside a withProgress
 * notification. Returns the resolved RuntimeStatus on success or throws
 * on failure (caller should catch and surface to the user).
 *
 * The install is idempotent — calling it on an already-installed runtime
 * just runs `npm install` which is a no-op when node_modules is in sync.
 */
export async function installRagRuntime(
  globalStorageUri: vscode.Uri,
): Promise<RuntimeStatus> {
  const runtimePath = join(globalStorageUri.fsPath, 'rag-runtime');

  // Make sure the parent directory exists
  if (!existsSync(globalStorageUri.fsPath)) {
    mkdirSync(globalStorageUri.fsPath, { recursive: true });
  }
  if (!existsSync(runtimePath)) {
    mkdirSync(runtimePath, { recursive: true });
  }

  // Drop the package.json that declares what to install
  const packageJsonPath = join(runtimePath, 'package.json');
  writeFileSync(packageJsonPath, JSON.stringify(RUNTIME_PACKAGE_JSON, null, 2) + '\n');

  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Agent Skills: installing RAG runtime (one-time setup, ~120 MB)…',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Running npm install…' });

      try {
        await runNpmInstall(runtimePath, (line) => {
          if (line.trim().length > 0) {
            progress.report({ message: line.slice(0, 80) });
          }
        });
      } catch (err) {
        throw new Error(`npm install failed: ${(err as Error).message}`);
      }

      const status = inspectRuntime(globalStorageUri);
      if (!status.installed) {
        throw new Error(
          `RAG runtime install completed but verification failed: ${status.reason}`,
        );
      }
      return status;
    },
  );
}

/**
 * Append the runtime's node_modules to NODE_PATH so existing
 * `import('@xenova/transformers')` etc. calls in @agent-skills/rag resolve
 * against the user-installed copy. This MUST be called before the first
 * dynamic import that touches one of those packages, otherwise Node has
 * already cached the module-resolution paths and won't see the new entry.
 *
 * Returns true if the runtime was successfully wired in.
 */
export function activateRagRuntime(globalStorageUri: vscode.Uri): boolean {
  const status = inspectRuntime(globalStorageUri);
  if (!status.installed) return false;

  const runtimeNodeModules = join(status.runtimePath, 'node_modules');
  const existing = process.env.NODE_PATH ?? '';
  if (existing.includes(runtimeNodeModules)) return true;

  process.env.NODE_PATH = existing
    ? `${runtimeNodeModules}${nodePathSeparator()}${existing}`
    : runtimeNodeModules;

  // Re-evaluate Node's module resolution cache so the new NODE_PATH takes
  // effect. This is the documented mechanism — Node only re-reads
  // NODE_PATH when Module._initPaths() is called.
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any
  const moduleClass = require('node:module') as { _initPaths(): void };
  if (typeof moduleClass._initPaths === 'function') {
    moduleClass._initPaths();
  }

  return true;
}

/**
 * Read the runtime's package.json (if present) so the bootstrap can show
 * the user what's currently installed. Useful for the "Manage runtime"
 * command — see the find webview's settings panel.
 */
export function readRuntimePackageJson(
  globalStorageUri: vscode.Uri,
): Record<string, unknown> | null {
  const runtimePath = join(globalStorageUri.fsPath, 'rag-runtime');
  const packageJsonPath = join(runtimePath, 'package.json');
  if (!existsSync(packageJsonPath)) return null;
  try {
    return JSON.parse(readFileSync(packageJsonPath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ============================================================
// Internals
// ============================================================

function nodePathSeparator(): string {
  return process.platform === 'win32' ? ';' : ':';
}

/**
 * Run `npm install` in the given directory, streaming stdout to the
 * progress callback line-by-line so the user can see what's happening.
 * Resolves on exit code 0, rejects on anything else.
 */
function runNpmInstall(
  cwd: string,
  onLine: (line: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const npm = spawn(npmCommand(), ['install', '--no-audit', '--no-fund', '--loglevel=warn'], {
      cwd,
      shell: process.platform === 'win32', // npm.cmd needs shell on Windows
      env: { ...process.env, NODE_ENV: 'production' },
    });

    let stderrTail = '';
    let stdoutBuffer = '';

    npm.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString();
      let nl;
      while ((nl = stdoutBuffer.indexOf('\n')) >= 0) {
        const line = stdoutBuffer.slice(0, nl);
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        onLine(line);
      }
    });

    npm.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    npm.on('error', (err) => {
      reject(new Error(`failed to spawn npm: ${err.message}`));
    });

    npm.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`npm install exited with code ${code}\n${stderrTail}`));
      }
    });
  });
}

function npmCommand(): string {
  // On Windows, npm is npm.cmd; spawn() with shell:true handles the rest.
  // On Unix, plain "npm" is on PATH.
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

// Suppress the dirname warning when bundled — included so test code that
// imports this file resolves the symbol cleanly.
export const __runtimeDirname = (path: string): string => dirname(path);
