/**
 * commands/index.ts — Register every Agent Skills command with VS Code
 *
 * The activation function calls registerCommands() once. Each command is
 * a thin wrapper that catches unexpected errors and reports them via the
 * Agent Skills output channel.
 */

import * as vscode from 'vscode';
import type { ExtensionState } from '../state.js';
import {
  commandInstallFromPlugin,
  commandInstallFromSearchResult,
  commandInstallFromUrl,
  commandOpenSkillDetail,
} from './install.js';
import { commandFind } from './find.js';
import { commandLock } from './lock.js';
import { commandOpenReferenceFile, commandOpenSkillFile } from './openFile.js';
import { commandRefreshInstalled, commandRefreshMarketplaces } from './refresh.js';
import { commandRestore } from './restore.js';
import { commandScanOnly } from './scan.js';
import { commandSearch } from './search.js';
import { commandOpenLibraryFolder, commandSetApiKeys } from './settings.js';
import { commandStatus } from './status.js';
import { commandUninstall } from './uninstall.js';
import { commandCheckForUpdates } from './update.js';
import {
  commandCreateFromTemplate,
  commandCreateFromDescription,
  commandCreateFromDocs,
} from './createSkill.js';
import { commandRefreshCatalog } from './refreshCatalog.js';
import { commandOpenSettings } from './openSettings.js';
import { commandOpenSkillfileEditor } from './openSkillfileEditor.js';
import { commandRepairMissing } from './repairMissing.js';
import { commandScanInstalledSkills } from './scanTree.js';
import { commandOpenWelcome } from './welcome.js';
import { commandOpenInsights } from './insights.js';
import { getOrCreateOutputChannel } from './outputChannel.js';
import { setCachedContext } from './contextHolder.js';

type CommandHandler = (...args: unknown[]) => Promise<void> | void;

interface CommandSpec {
  id: string;
  handler: CommandHandler;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  state: ExtensionState,
): void {
  // Cache the context so webview-owning commands can compute asWebviewUri
  // paths without threading the context through every signature.
  setCachedContext(context);

  const specs: CommandSpec[] = [
    { id: 'agentSkills.search', handler: () => commandSearch(state) },
    { id: 'agentSkills.openWelcome', handler: () => commandOpenWelcome(state) },
    { id: 'agentSkills.openInsights', handler: () => commandOpenInsights(state) },
    { id: 'agentSkills.find', handler: () => commandFind(state) },
    { id: 'agentSkills.scanOnly', handler: () => commandScanOnly(state) },
    { id: 'agentSkills.installFromUrl', handler: () => commandInstallFromUrl(state) },
    { id: 'agentSkills.installFromPlugin', handler: () => commandInstallFromPlugin(state) },
    {
      id: 'agentSkills.installFromSearchResult',
      handler: (...args) => commandInstallFromSearchResult(state, args[0] as never),
    },
    {
      id: 'agentSkills.openSkillDetail',
      handler: (...args) => commandOpenSkillDetail(state, args[0] as never),
    },
    { id: 'agentSkills.uninstall', handler: (...args) => commandUninstall(state, args[0] as never) },
    { id: 'agentSkills.restore', handler: () => commandRestore(state) },
    { id: 'agentSkills.lock', handler: () => commandLock(state) },
    { id: 'agentSkills.status', handler: () => commandStatus(state) },
    { id: 'agentSkills.openLibraryFolder', handler: () => commandOpenLibraryFolder(state) },
    { id: 'agentSkills.refreshMarketplaces', handler: () => commandRefreshMarketplaces(state) },
    { id: 'agentSkills.refreshInstalled', handler: () => commandRefreshInstalled(state) },
    { id: 'agentSkills.setApiKeys', handler: () => commandSetApiKeys(state) },
    { id: 'agentSkills.refreshCatalog', handler: () => commandRefreshCatalog(state) },
    { id: 'agentSkills.repairMissing', handler: () => commandRepairMissing(state) },
    { id: 'agentSkills.scanInstalledSkills', handler: () => commandScanInstalledSkills(state) },
    { id: 'agentSkills.checkForUpdates', handler: () => commandCheckForUpdates(state) },
    { id: 'agentSkills.createFromTemplate', handler: () => commandCreateFromTemplate(state) },
    { id: 'agentSkills.createFromDescription', handler: () => commandCreateFromDescription(state) },
    { id: 'agentSkills.createFromDocs', handler: () => commandCreateFromDocs(state) },
    { id: 'agentSkills.openSettings', handler: () => commandOpenSettings(state) },
    { id: 'agentSkills.openSkillfileEditor', handler: () => commandOpenSkillfileEditor(state) },
    {
      id: 'agentSkills.openSkillFile',
      handler: (...args) => commandOpenSkillFile(state, args[0] as never),
    },
    {
      id: 'agentSkills.openReferenceFile',
      handler: (...args) => commandOpenReferenceFile(state, args[0] as never),
    },
  ];

  for (const spec of specs) {
    context.subscriptions.push(
      vscode.commands.registerCommand(spec.id, async (...args: unknown[]) => {
        try {
          await spec.handler(...args);
        } catch (err) {
          const channel = getOrCreateOutputChannel();
          channel.appendLine(`[${new Date().toISOString()}] ${spec.id} failed:`);
          channel.appendLine((err as Error).stack ?? (err as Error).message);
          await vscode.window.showErrorMessage(
            `${spec.id} failed: ${(err as Error).message}`,
            'View details',
          ).then((choice) => {
            if (choice === 'View details') channel.show();
          });
        }
      }),
    );
  }
}
