/**
 * SettingsWebview.ts — Graphical settings panel
 *
 * Replaces the QuickPick-based "Set API Keys" flow with a proper
 * form-based UI showing all credentials, their status, and
 * one-click GitHub OAuth.
 */

import * as vscode from 'vscode';
import { SECRET_KEYS } from '@agent-skills/core';
import { BasePanel } from '../BasePanel.js';
import type { ExtToSettings, SecretStatus, SettingsToExt } from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { isGitHubAuthenticated, signInWithGitHub, signOutGitHub } from '../../githubAuth.js';

const SECRET_METADATA: Array<Omit<SecretStatus, 'isSet'>> = [
  { key: SECRET_KEYS.VOYAGE_API_KEY, label: 'Voyage AI', description: 'Highest quality embeddings (voyage-3)', group: 'embedding' },
  { key: SECRET_KEYS.OPENAI_API_KEY, label: 'OpenAI', description: 'text-embedding-3-small', group: 'embedding' },
  { key: SECRET_KEYS.JINA_API_KEY, label: 'Jina AI', description: 'jina-embeddings-v3 — 10M free tokens', group: 'embedding' },
  { key: SECRET_KEYS.COHERE_API_KEY, label: 'Cohere', description: 'embed-v3 — free tier available', group: 'embedding' },
  { key: SECRET_KEYS.GOOGLE_AI_API_KEY, label: 'Google AI', description: 'text-embedding-004 — free tier', group: 'embedding' },
  { key: SECRET_KEYS.MISTRAL_API_KEY, label: 'Mistral', description: 'mistral-embed — free tier', group: 'embedding' },
  { key: SECRET_KEYS.TOGETHER_API_KEY, label: 'Together AI', description: 'bge-large-en-v1.5 — $25 free credits', group: 'embedding' },
  { key: SECRET_KEYS.FIREWORKS_API_KEY, label: 'Fireworks AI', description: 'Fast inference — free at 10 RPM', group: 'embedding' },
  { key: SECRET_KEYS.OPENROUTER_API_KEY, label: 'OpenRouter', description: 'Routes to multiple providers', group: 'embedding' },
  { key: SECRET_KEYS.HF_TOKEN, label: 'Hugging Face', description: 'Inference API — free monthly credits', group: 'embedding' },
  { key: SECRET_KEYS.AZURE_OPENAI_API_KEY, label: 'Azure OpenAI Key', description: 'Enterprise Azure OpenAI Service', group: 'enterprise' },
  { key: SECRET_KEYS.AZURE_OPENAI_ENDPOINT, label: 'Azure OpenAI Endpoint', description: 'e.g. https://my-resource.openai.azure.com', group: 'enterprise', isUrl: true },
  { key: SECRET_KEYS.CLOUDFLARE_API_TOKEN, label: 'Cloudflare API Token', description: 'Workers AI — 10K free neurons/day', group: 'enterprise' },
  { key: SECRET_KEYS.CLOUDFLARE_ACCOUNT_ID, label: 'Cloudflare Account ID', description: 'Required with Cloudflare token', group: 'enterprise' },
  { key: SECRET_KEYS.OLLAMA_BASE_URL, label: 'Ollama URL', description: 'Local embeddings (default: localhost:11434)', group: 'local', isUrl: true },
  { key: SECRET_KEYS.LM_STUDIO_BASE_URL, label: 'LM Studio URL', description: 'Local embeddings (default: localhost:1234)', group: 'local', isUrl: true },
  { key: SECRET_KEYS.SKILLSMP_API_KEY, label: 'SkillsMP', description: 'Marketplace search API key', group: 'marketplace' },
];

export class SettingsWebview extends BasePanel<SettingsToExt, ExtToSettings> {
  private static current: SettingsWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (SettingsWebview.current) {
      SettingsWebview.current.reveal();
      return;
    }
    SettingsWebview.current = new SettingsWebview(context, state);
  }

  constructor(
    context: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(context, {
      viewType: 'agentSkills.settings',
      title: 'Agent Skills Settings',
      bundleName: 'settings',
    });

    this.panel.onDidDispose(() => {
      if (SettingsWebview.current === this) {
        SettingsWebview.current = undefined;
      }
    });
  }

  protected async handleMessage(msg: SettingsToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.sendInit();
        break;

      case 'setSecret':
        await this.state.secrets.set(msg.key, msg.value);
        this.state.rebuildOrchestrator();
        await this.sendUpdated();
        break;

      case 'clearSecret':
        await this.state.secrets.delete(msg.key);
        this.state.rebuildOrchestrator();
        await this.sendUpdated();
        break;

      case 'signInGitHub':
        await signInWithGitHub(this.state);
        await this.sendUpdated();
        break;

      case 'signOutGitHub':
        await signOutGitHub(this.state);
        await this.sendUpdated();
        break;

      case 'refreshStatus':
        await this.sendUpdated();
        break;
    }
  }

  private async sendInit(): Promise<void> {
    const secrets = await this.loadSecretStatuses();
    const githubSignedIn = await isGitHubAuthenticated();
    this.post({
      type: 'init',
      secrets,
      githubSignedIn,
      libraryRoot: this.state.paths.root,
    });
  }

  private async sendUpdated(): Promise<void> {
    const secrets = await this.loadSecretStatuses();
    const githubSignedIn = await isGitHubAuthenticated();
    this.post({ type: 'updated', secrets, githubSignedIn });
  }

  private async loadSecretStatuses(): Promise<SecretStatus[]> {
    const statuses: SecretStatus[] = [];
    for (const meta of SECRET_METADATA) {
      const value = await this.state.secrets.get(meta.key);
      statuses.push({
        ...meta,
        isSet: !!value && value.length > 0,
      });
    }
    return statuses;
  }
}
