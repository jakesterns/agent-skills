/**
 * settings.ts — Library folder + API key management commands
 *
 * Provides two flows for credential management:
 *   1. GitHub sign-in via VS Code's built-in OAuth (one-click, no PAT needed)
 *   2. Manual API key entry for embedding providers and marketplace APIs
 */

import * as vscode from 'vscode';
import { SECRET_KEYS } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';
import {
  isGitHubAuthenticated,
  signInWithGitHub,
  signOutGitHub,
} from '../githubAuth.js';
import { showError, showInfo } from './helpers.js';

export async function commandOpenLibraryFolder(state: ExtensionState): Promise<void> {
  const uri = vscode.Uri.file(state.paths.root);
  await vscode.commands.executeCommand('revealInExplorer', uri);
}

export async function commandSetApiKeys(state: ExtensionState): Promise<void> {
  const isGhAuthed = await isGitHubAuthenticated();

  const choices: vscode.QuickPickItem[] = [
    // ── GitHub (one-click OAuth) ──
    {
      label: isGhAuthed ? '$(check) GitHub — Signed in' : '$(github) Sign in with GitHub',
      description: isGhAuthed ? 'Connected' : 'GITHUB_AUTH',
      detail: isGhAuthed
        ? 'Click to sign out or refresh your GitHub connection'
        : 'One-click sign-in — increases API rate limit from 60 to 5,000 requests/hour. No PAT needed.',
    },

    // ── Separator ──
    { label: '', kind: vscode.QuickPickItemKind.Separator },

    // ── Cloud embedding providers ──
    {
      label: '$(key) Voyage AI',
      description: SECRET_KEYS.VOYAGE_API_KEY,
      detail: 'Highest quality embeddings. Anthropic-recommended.',
    },
    {
      label: '$(key) OpenAI',
      description: SECRET_KEYS.OPENAI_API_KEY,
      detail: 'text-embedding-3-small. Widely used.',
    },
    {
      label: '$(key) Jina AI',
      description: SECRET_KEYS.JINA_API_KEY,
      detail: 'jina-embeddings-v3. 10M free tokens, no credit card.',
    },
    {
      label: '$(key) Cohere',
      description: SECRET_KEYS.COHERE_API_KEY,
      detail: 'embed-v3. Free tier available.',
    },
    {
      label: '$(key) Google AI',
      description: SECRET_KEYS.GOOGLE_AI_API_KEY,
      detail: 'text-embedding-004. Free tier available.',
    },
    {
      label: '$(key) Mistral',
      description: SECRET_KEYS.MISTRAL_API_KEY,
      detail: 'mistral-embed. Free tier available.',
    },
    {
      label: '$(key) Together AI',
      description: SECRET_KEYS.TOGETHER_API_KEY,
      detail: 'bge-large-en-v1.5. $25 free credits for new users.',
    },
    {
      label: '$(key) Fireworks AI',
      description: SECRET_KEYS.FIREWORKS_API_KEY,
      detail: 'Fast inference. Free at 10 RPM.',
    },
    {
      label: '$(key) OpenRouter',
      description: SECRET_KEYS.OPENROUTER_API_KEY,
      detail: 'Routes to multiple embedding providers. Use your existing key.',
    },
    {
      label: '$(key) Hugging Face',
      description: SECRET_KEYS.HF_TOKEN,
      detail: 'Inference API. Free monthly credits.',
    },

    // ── Separator ──
    { label: '', kind: vscode.QuickPickItemKind.Separator },

    // ── Enterprise / Cloud providers ──
    {
      label: '$(key) Azure OpenAI API key',
      description: SECRET_KEYS.AZURE_OPENAI_API_KEY,
      detail: 'Enterprise Azure OpenAI Service. Also set the endpoint URL.',
    },
    {
      label: '$(key) Azure OpenAI Endpoint',
      description: SECRET_KEYS.AZURE_OPENAI_ENDPOINT,
      detail: 'e.g. https://my-resource.openai.azure.com',
    },
    {
      label: '$(key) Cloudflare API Token',
      description: SECRET_KEYS.CLOUDFLARE_API_TOKEN,
      detail: 'Workers AI embeddings. 10K free neurons/day.',
    },
    {
      label: '$(key) Cloudflare Account ID',
      description: SECRET_KEYS.CLOUDFLARE_ACCOUNT_ID,
      detail: 'Required with Cloudflare API token.',
    },

    // ── Separator ──
    { label: '', kind: vscode.QuickPickItemKind.Separator },

    // ── Local inference ──
    {
      label: '$(server) Ollama URL',
      description: SECRET_KEYS.OLLAMA_BASE_URL,
      detail: 'Local Ollama for free, private embeddings (default: http://localhost:11434)',
    },
    {
      label: '$(server) LM Studio URL',
      description: SECRET_KEYS.LM_STUDIO_BASE_URL,
      detail: 'Local LM Studio for free embeddings (default: http://localhost:1234)',
    },

    // ── Separator ──
    { label: '', kind: vscode.QuickPickItemKind.Separator },

    // ── Marketplace API keys ──
    {
      label: '$(key) SkillsMP API key',
      description: SECRET_KEYS.SKILLSMP_API_KEY,
      detail: 'Required for SkillsMP marketplace search',
    },
  ];

  const picked = await vscode.window.showQuickPick(choices, {
    title: 'Agent Skills — Accounts & API Keys',
    placeHolder: 'Sign in or set an API key',
    ignoreFocusOut: true,
  });
  if (!picked || !picked.description) return;

  // Handle GitHub sign-in/out separately
  if (picked.label.includes('GitHub')) {
    if (isGhAuthed) {
      const action = await vscode.window.showQuickPick(
        [
          { label: '$(refresh) Refresh connection', value: 'refresh' },
          { label: '$(sign-out) Sign out', value: 'signout' },
        ],
        { title: 'GitHub Account', placeHolder: 'What would you like to do?' },
      );
      if (action?.value === 'signout') {
        await signOutGitHub(state);
        await showInfo('Signed out from GitHub');
      } else if (action?.value === 'refresh') {
        const token = await signInWithGitHub(state);
        if (token) await showInfo('GitHub connection refreshed');
      }
    } else {
      const token = await signInWithGitHub(state);
      if (token) {
        await showInfo('Signed in with GitHub — API rate limit increased to 5,000 requests/hour');
      }
    }
    return;
  }

  // Handle manual API key entry
  const key = picked.description;
  const action = await vscode.window.showQuickPick(
    [
      { label: '$(edit) Set or update', value: 'set' },
      { label: '$(trash) Clear', value: 'clear' },
    ],
    {
      title: `Manage ${key}`,
      placeHolder: 'What do you want to do?',
      ignoreFocusOut: true,
    },
  );
  if (!action) return;

  try {
    if (action.value === 'clear') {
      await state.secrets.delete(key);
      state.rebuildOrchestrator();
      await showInfo(`Cleared ${key}`);
      return;
    }

    const isUrl = key === SECRET_KEYS.OLLAMA_BASE_URL;
    const value = await vscode.window.showInputBox({
      title: `Enter ${key}`,
      password: !isUrl,
      prompt: isUrl ? 'e.g. http://localhost:11434' : undefined,
      ignoreFocusOut: true,
      validateInput: (v) => (v ? null : 'Value is required'),
    });
    if (!value) return;

    await state.secrets.set(key, value);
    state.rebuildOrchestrator();
    await showInfo(`Saved ${key}`);
  } catch (err) {
    await showError(`Failed to update secret: ${(err as Error).message}`);
  }
}
