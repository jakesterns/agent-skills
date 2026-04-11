/**
 * githubAuth.ts — Seamless GitHub authentication via VS Code OAuth
 *
 * Uses VS Code's built-in `vscode.authentication` API to handle GitHub
 * sign-in. This is the same OAuth flow that GitHub Copilot, GitLens, and
 * GitHub Pull Requests extensions use — the user clicks "Sign in with
 * GitHub", a browser tab opens, they authorize, and the token flows back
 * automatically. No PAT generation, no developer settings, no copy-paste.
 *
 * The token is stored by VS Code's authentication session manager (OS
 * keychain backed) and is accessible to all extensions that request the
 * `github` auth provider. We also mirror it into our SecretStorage under
 * GITHUB_TOKEN so the adapter layer can read it uniformly.
 *
 * Scopes requested:
 *   - (empty) — public repo read access only. No write permissions.
 *
 * This raises the GitHub API rate limit from 60 req/hr to 5000 req/hr,
 * which makes marketplace search, catalog refresh, and provenance checks
 * significantly faster and more reliable.
 */

import * as vscode from 'vscode';
import { SECRET_KEYS } from '@agent-skills/core';
import type { ExtensionState } from './state.js';

const GITHUB_AUTH_PROVIDER = 'github';

/**
 * Check if the user is already signed into GitHub via VS Code.
 */
export async function isGitHubAuthenticated(): Promise<boolean> {
  const session = await vscode.authentication.getSession(
    GITHUB_AUTH_PROVIDER,
    [],
    { silent: true },
  );
  return session !== undefined;
}

/**
 * Get the current GitHub token from the VS Code auth session, or
 * undefined if not signed in.
 */
export async function getGitHubToken(): Promise<string | undefined> {
  const session = await vscode.authentication.getSession(
    GITHUB_AUTH_PROVIDER,
    [],
    { silent: true },
  );
  return session?.accessToken;
}

/**
 * Prompt the user to sign in with GitHub. Shows the native VS Code
 * OAuth flow (browser-based, one-click). Returns the token on success
 * or undefined if the user cancels.
 */
export async function signInWithGitHub(state: ExtensionState): Promise<string | undefined> {
  try {
    const session = await vscode.authentication.getSession(
      GITHUB_AUTH_PROVIDER,
      [],
      { createIfNone: true },
    );

    if (session) {
      // Mirror the OAuth token into our SecretStorage so the adapter
      // layer reads it via the standard SECRET_KEYS.GITHUB_TOKEN path
      await state.secrets.set(SECRET_KEYS.GITHUB_TOKEN, session.accessToken);
      state.rebuildOrchestrator();
      return session.accessToken;
    }
  } catch (err) {
    // User cancelled the OAuth flow — not an error
    if ((err as Error).message?.includes('cancelled')) {
      return undefined;
    }
    void vscode.window.showErrorMessage(
      `GitHub sign-in failed: ${(err as Error).message}`,
    );
  }
  return undefined;
}

/**
 * Sign out from GitHub. Removes the token from our SecretStorage.
 * Note: this doesn't revoke the VS Code auth session (that's managed
 * by VS Code itself via the Accounts menu in the bottom-left).
 */
export async function signOutGitHub(state: ExtensionState): Promise<void> {
  await state.secrets.delete(SECRET_KEYS.GITHUB_TOKEN);
  state.rebuildOrchestrator();
}

/**
 * On extension activation, check if the user has an existing GitHub
 * session and sync the token into our SecretStorage. This handles the
 * case where the user signed in via another extension (Copilot, GitLens)
 * and we want to piggyback on that session.
 */
export async function syncGitHubTokenFromSession(state: ExtensionState): Promise<void> {
  const existingToken = await state.secrets.get(SECRET_KEYS.GITHUB_TOKEN);
  if (existingToken && existingToken.length > 0) {
    // User already has a token set (manually or from a previous sign-in)
    return;
  }

  // Check if there's an existing GitHub session from another extension
  const token = await getGitHubToken();
  if (token) {
    await state.secrets.set(SECRET_KEYS.GITHUB_TOKEN, token);
    state.rebuildOrchestrator();
  }
}
