import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';

const mocks = vi.hoisted(() => {
  const state = {
    dispose: vi.fn(),
    paths: { libraryRoot: '/tmp/agent-skills' },
    rebuildOrchestrator: vi.fn(),
    isBackgroundRefreshEnabled: vi.fn(() => true),
  };

  return {
    state,
    ExtensionState: vi.fn(() => state),
    MarketplaceProvider: vi.fn(),
    InstalledProvider: vi.fn(),
    registerCommands: vi.fn(),
    runBackgroundRefresh: vi.fn(() => Promise.resolve()),
    syncGitHubTokenFromSession: vi.fn(() => Promise.resolve()),
    configureAgentBridges: vi.fn(),
    registerTreeDataProvider: vi.fn((id: string) => ({ dispose: vi.fn(), id })),
    onDidChangeConfiguration: vi.fn((listener: unknown) => ({ dispose: vi.fn(), listener })),
  };
});

vi.mock('vscode', () => ({
  window: {
    registerTreeDataProvider: mocks.registerTreeDataProvider,
    showInformationMessage: vi.fn(),
  },
  workspace: {
    onDidChangeConfiguration: mocks.onDidChangeConfiguration,
  },
  commands: {
    executeCommand: vi.fn(),
  },
}));

vi.mock('./state.js', () => ({ ExtensionState: mocks.ExtensionState }));
vi.mock('./views/MarketplaceProvider.js', () => ({
  MarketplaceProvider: mocks.MarketplaceProvider,
}));
vi.mock('./views/InstalledProvider.js', () => ({ InstalledProvider: mocks.InstalledProvider }));
vi.mock('./commands/index.js', () => ({ registerCommands: mocks.registerCommands }));
vi.mock('./backgroundRefresh.js', () => ({ runBackgroundRefresh: mocks.runBackgroundRefresh }));
vi.mock('./githubAuth.js', () => ({ syncGitHubTokenFromSession: mocks.syncGitHubTokenFromSession }));
vi.mock('./agentBridge.js', () => ({ configureAgentBridges: mocks.configureAgentBridges }));

import { activate, deactivate } from './extension.js';

describe('extension activation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.isBackgroundRefreshEnabled.mockReturnValue(true);
  });

  it('registers providers, commands, listeners, and startup work', async () => {
    const context = {
      subscriptions: [] as Array<{ dispose(): void }>,
      extensionUri: { fsPath: '/extension' },
    };

    await activate(context as unknown as vscode.ExtensionContext);

    expect(mocks.ExtensionState).toHaveBeenCalledWith(context);
    expect(mocks.MarketplaceProvider).toHaveBeenCalledWith(mocks.state);
    expect(mocks.InstalledProvider).toHaveBeenCalledWith(mocks.state);
    expect(mocks.registerTreeDataProvider).toHaveBeenCalledWith(
      'agentSkillsMarketplace',
      expect.any(Object),
    );
    expect(mocks.registerTreeDataProvider).toHaveBeenCalledWith(
      'agentSkillsInstalled',
      expect.any(Object),
    );
    expect(mocks.registerCommands).toHaveBeenCalledWith(context, mocks.state);
    expect(mocks.onDidChangeConfiguration).toHaveBeenCalledWith(expect.any(Function));
    expect(mocks.configureAgentBridges).toHaveBeenCalledWith(mocks.state.paths, '/extension');
    expect(mocks.syncGitHubTokenFromSession).toHaveBeenCalledWith(mocks.state);
    expect(mocks.runBackgroundRefresh).toHaveBeenCalledWith(mocks.state);
    expect(context.subscriptions).toHaveLength(4);
  });

  it('exposes a no-op deactivate hook', () => {
    expect(deactivate()).toBeUndefined();
  });
});
