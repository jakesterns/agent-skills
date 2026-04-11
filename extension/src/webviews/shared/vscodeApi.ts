/**
 * vscodeApi.ts — Type-safe wrapper around acquireVsCodeApi()
 *
 * VS Code injects a global `acquireVsCodeApi()` into the webview window.
 * It returns an object with three methods:
 *
 *   - postMessage(msg)         → sends a message to the extension host
 *   - getState()               → gets persisted webview state
 *   - setState(state)          → persists webview state across reloads
 *
 * The function can only be called ONCE per webview, so we cache the result.
 *
 * This file is imported by every webview UI bundle.
 */

interface VsCodeApi<T = unknown> {
  postMessage(message: T): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare global {
  function acquireVsCodeApi<T = unknown>(): VsCodeApi<T>;
}

let cached: VsCodeApi<unknown> | null = null;

export function getVsCodeApi<TOut = unknown>(): VsCodeApi<TOut> {
  if (!cached) {
    cached = acquireVsCodeApi<unknown>();
  }
  return cached as VsCodeApi<TOut>;
}

/**
 * Subscribe to messages from the extension host. Returns a cleanup function.
 */
export function subscribeToMessages<TIn>(handler: (message: TIn) => void): () => void {
  const listener = (event: MessageEvent): void => {
    handler(event.data as TIn);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
