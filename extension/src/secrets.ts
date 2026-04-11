/**
 * secrets.ts — VS Code SecretStorage backend
 *
 * Bridges @agent-skills/core's SecretBackend interface to VS Code's
 * native ExtensionContext.secrets API. The native API is backed by the OS
 * keychain (macOS Keychain, Windows Credential Manager, libsecret on Linux),
 * which is the secure storage option Anthropic recommends for VS Code
 * extensions.
 *
 * The CLI binary continues to use EnvSecretBackend so that CI environments
 * can supply credentials without VS Code installed.
 */

import * as vscode from 'vscode';
import type { SecretBackend } from '@agent-skills/core';

export class VSCodeSecretBackend implements SecretBackend {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async get(key: string): Promise<string | undefined> {
    return await this.secrets.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    await this.secrets.store(key, value);
  }

  async delete(key: string): Promise<void> {
    await this.secrets.delete(key);
  }
}
