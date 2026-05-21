import { beforeEach, describe, expect, it, vi } from 'vitest';

const subscriptions: Array<{ dispose(): void }> = [];
const registerTreeDataProvider = vi.fn((id: string, provider: unknown) => ({
  dispose: vi.fn(),
  id,
  provider,
}));
const onDidChangeConfiguration = vi.fn((listener: unknown) => ({
  dispose: vi.fn(),
  listener,
}));
const showInformationMessage = vi.fn();
const executeCommand = vi.fn();

vi.mock('vscode', () => ({
  window: {
    registerTreeDataProvider,
    showInformationMessage,
  },
  workspace: {
    onDidChangeConfiguration,
  },
  commands: {
    executeCommand,
  },
}));

const disposeState = vi.fn();
const rebuildOrchestrator = vi.fn();
const isBackgroundRefreshEnabled = vi.fn();

vi.mock('./state.js', () => ({
  ExtensionState: vi.fn().mockImplementation(() => ({
    dispose: disposeState,
    isBackgroundRefreshEnabled,
    paths: { libraryRoot: '/tmp/agent-skills' },
    rebuildOrchestrator,
  })),
}));

vi.mock('./views/MarketplaceProvider.js', () => ({
  MarketplaceProvider: vi.fn().mockImplementation((state) => ({ state })),
}));

vi.mock('./views/InstalledProvider.js', () => ({
  InstalledProvider: vi.fn().mockImplementation((state) => ({ state })),
}));

const registerCommands = vi.fn();
vi.mock('./commands/index.js', () => ({
  registerCommands,
}));

const runBackgroundRefresh = vi.fn().mockResolvedValue(undefined);
vi.mock('./backgroundRefresh.js', () => ({
  runBackgroundRefresh,
}));

const syncGitHubTokenFromSession = vi.fn().mockResolvedValue(undefined);
vi.mock('./githubAuth.js', () => ({
  syncGitHubTokenFromSession,
}));

const configureAgentBridges = vi.fn();
vi.mock('./agentBridge.js', () => ({
  configureAgentBridges,
}));

const maybeShowFirstRun = vi.fn().mockResolvedValue(undefined);
vi.mock('./webviews/welcome/WelcomeWebview.js', () => ({
  WelcomeWebview: {
    maybeShowFirstRun,
  },
}));

describe('extension activation', () => {
  beforeEach(() => {
    subscriptions.length = 0;
    vi.clearAllMocks();
    isBackgroundRefreshEnabled.mockReturnValue(false);
  });

  it('registers providers, commands, configuration listener, and disposes state through subscriptions', async () => {
    const { activate, deactivate } = await import('./extension.js');

    await activate({
      extensionUri: { fsPath: '/extension' },
      subscriptions,
    } as never);

    expect(registerTreeDataProvider).toHaveBeenCalledWith('agentSkillsMarketplace', expect.anything());
    expect(registerTreeDataProvider).toHaveBeenCalledWith('agentSkillsInstalled', expect.anything());
    expect(registerCommands).toHaveBeenCalledWith(expect.objectContaining({ subscriptions }), expect.anything());
    expect(onDidChangeConfiguration).toHaveBeenCalledTimes(1);
    expect(configureAgentBridges).toHaveBeenCalledWith({ libraryRoot: '/tmp/agent-skills' }, '/extension');
    expect(syncGitHubTokenFromSession).toHaveBeenCalledWith(expect.anything());
    expect(runBackgroundRefresh).not.toHaveBeenCalled();
    expect(maybeShowFirstRun).toHaveBeenCalledWith(expect.objectContaining({ subscriptions }), expect.anything());

    subscriptions[0].dispose();
    expect(disposeState).toHaveBeenCalledTimes(1);
    expect(deactivate()).toBeUndefined();
  });
});
