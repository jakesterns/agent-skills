/**
 * BasePanel.ts — Shared webview panel base class
 *
 * Each concrete webview controller (MarketplaceWebview, SkillDetailWebview,
 * ScanReportWebview) extends this base. It handles:
 *
 *   - Creating the vscode.WebviewPanel with correct options + CSP
 *   - Loading the bundled JS via webview.asWebviewUri
 *   - Generating a random nonce for the script tag (CSP requirement)
 *   - Wiring postMessage / onDidReceiveMessage with type safety
 *   - Disposing the panel and its subscriptions
 *
 * The HTML template intentionally has no styling — all theme variables are
 * imported from src/webviews/shared/theme.css which esbuild bundles into
 * each webview's JS file via the css loader.
 */

import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';

export interface BasePanelOptions {
  /** Webview ID used for the panel type (must be unique) */
  viewType: string;
  /** Window title */
  title: string;
  /** Bundle name under dist/webviews/ (without .js extension) */
  bundleName: string;
  /** Where to show the panel */
  viewColumn?: vscode.ViewColumn;
}

export abstract class BasePanel<TIn, TOut> {
  protected readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly nonce: string;
  private disposed = false;

  constructor(
    protected readonly context: vscode.ExtensionContext,
    options: BasePanelOptions,
  ) {
    this.nonce = generateNonce();
    this.panel = vscode.window.createWebviewPanel(
      options.viewType,
      options.title,
      options.viewColumn ?? vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, 'dist'),
          vscode.Uri.joinPath(context.extensionUri, 'media'),
        ],
      },
    );

    this.panel.webview.html = this.buildHtml(options.bundleName);

    this.panel.webview.onDidReceiveMessage(
      (message: TIn) => this.handleMessage(message),
      undefined,
      this.disposables,
    );

    this.panel.onDidDispose(() => this.dispose(), undefined, this.disposables);
  }

  /** Concrete subclass handles inbound messages from the React UI */
  protected abstract handleMessage(message: TIn): void | Promise<void>;

  /** Send a message from the extension host to the React UI */
  protected post(message: TOut): void {
    if (this.disposed) return;
    try {
      void this.panel.webview.postMessage(message);
    } catch (err) {
      if ((err as Error).message.includes('disposed')) return;
      throw err;
    }
  }

  /** Track subscriptions owned by a concrete panel. */
  protected track(disposable: vscode.Disposable): void {
    if (this.disposed) {
      disposable.dispose();
      return;
    }
    this.disposables.push(disposable);
  }

  /** Bring the panel to the foreground */
  reveal(): void {
    this.panel.reveal(this.panel.viewColumn ?? vscode.ViewColumn.Active);
  }

  /** Dispose the panel and any subscriptions */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    while (this.disposables.length > 0) {
      const item = this.disposables.pop();
      item?.dispose();
    }
    this.panel.dispose();
  }

  // ============================================================
  // HTML scaffolding
  // ============================================================

  private buildHtml(bundleName: string): string {
    const scriptUri = this.panel.webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.context.extensionUri,
        'dist',
        'webviews',
        `${bundleName}.js`,
      ),
    );

    // The matching CSS file is emitted alongside the JS by esbuild's css loader
    const cssUri = this.panel.webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.context.extensionUri,
        'dist',
        'webviews',
        `${bundleName}.css`,
      ),
    );

    const csp = [
      `default-src 'none'`,
      `style-src ${this.panel.webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${this.nonce}'`,
      `img-src ${this.panel.webview.cspSource} https: data:`,
      `font-src ${this.panel.webview.cspSource}`,
      `connect-src ${this.panel.webview.cspSource}`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${cssUri}" />
    <title>Agent Skills</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${this.nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}

function generateNonce(): string {
  return randomBytes(16).toString('base64');
}
