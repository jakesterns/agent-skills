/**
 * WelcomeWebview.ts - first-run setup, bridge health, and workspace recommendations.
 */

import * as vscode from 'vscode';
import { readManifest, type MetaSearchResult } from '@agent-skills/core';
import { BasePanel } from '../BasePanel.js';
import type {
  ExtToWelcome,
  RecommendationGroup,
  WelcomeToExt,
  WorkspaceSignal,
} from '../shared/messages.js';
import type { ExtensionState } from '../../state.js';
import { configureAgentBridges, getAgentBridgeStatuses } from '../../agentBridge.js';
import { MarketplaceWebview } from '../marketplace/MarketplaceWebview.js';
import { SettingsWebview } from '../settings/SettingsWebview.js';
import { SkillfileEditorWebview } from '../skillfile-editor/SkillfileEditorWebview.js';
import { SkillDetailWebview } from '../skill-detail/SkillDetailWebview.js';
import { commandInstallFromSearchResult } from '../../commands/install.js';
import { queryMetadata, recordInsightEvent } from '../../insights.js';

const FIRST_RUN_KEY = 'agentSkills.welcome.seen';

const STARTER_SIGNALS: WorkspaceSignal[] = [
  {
    id: 'starter-code-review',
    label: 'Code Review Pack',
    reason: 'Good default skills for reviewing diffs, finding regressions, and checking implementation quality.',
    query: 'code review pull request typescript python security',
  },
  {
    id: 'starter-testing',
    label: 'Testing Pack',
    reason: 'Skills for generating tests, increasing coverage, and spotting brittle test behavior.',
    query: 'testing unit tests coverage vitest pytest jest',
  },
  {
    id: 'starter-devops',
    label: 'DevOps Pack',
    reason: 'Skills for CI, deployment, Docker, Kubernetes, Terraform, and infrastructure review.',
    query: 'devops docker kubernetes terraform ci deployment',
  },
];

const WORKSPACE_RULES: Array<WorkspaceSignal & { globs: string[] }> = [
  {
    id: 'node',
    label: 'Node / TypeScript',
    reason: 'Detected package metadata for a JavaScript or TypeScript project.',
    query: 'typescript node react testing lint code review',
    globs: ['**/package.json', '**/tsconfig.json'],
  },
  {
    id: 'python',
    label: 'Python',
    reason: 'Detected Python project files.',
    query: 'python pytest ruff mypy code review testing',
    globs: ['**/pyproject.toml', '**/requirements.txt', '**/setup.py'],
  },
  {
    id: 'docker',
    label: 'Docker',
    reason: 'Detected container configuration.',
    query: 'docker container security deployment optimization',
    globs: ['**/Dockerfile', '**/docker-compose.yml', '**/compose.yml'],
  },
  {
    id: 'terraform',
    label: 'Terraform',
    reason: 'Detected infrastructure-as-code files.',
    query: 'terraform infrastructure plan review security',
    globs: ['**/*.tf'],
  },
  {
    id: 'ci',
    label: 'CI / GitHub Actions',
    reason: 'Detected workflow automation files.',
    query: 'github actions ci cd deployment testing workflow',
    globs: ['**/.github/workflows/*.yml', '**/.github/workflows/*.yaml'],
  },
  {
    id: 'data',
    label: 'Data / Analytics',
    reason: 'Detected analytics project metadata.',
    query: 'dbt data analytics sql warehouse testing',
    globs: ['**/dbt_project.yml'],
  },
];

export class WelcomeWebview extends BasePanel<WelcomeToExt, ExtToWelcome> {
  private static current: WelcomeWebview | undefined;

  static show(context: vscode.ExtensionContext, state: ExtensionState): void {
    if (WelcomeWebview.current) {
      WelcomeWebview.current.reveal();
      return;
    }
    WelcomeWebview.current = new WelcomeWebview(context, state);
  }

  static async maybeShowFirstRun(context: vscode.ExtensionContext, state: ExtensionState): Promise<void> {
    if (context.globalState.get<boolean>(FIRST_RUN_KEY, false)) return;
    await context.globalState.update(FIRST_RUN_KEY, true);
    WelcomeWebview.show(context, state);
  }

  constructor(
    private readonly hostContext: vscode.ExtensionContext,
    private readonly state: ExtensionState,
  ) {
    super(hostContext, {
      viewType: 'agentSkills.welcome',
      title: 'Agent Skills: Get Started',
      bundleName: 'welcome',
    });

    this.panel.onDidDispose(() => {
      if (WelcomeWebview.current === this) {
        WelcomeWebview.current = undefined;
      }
    });
  }

  protected async handleMessage(msg: WelcomeToExt): Promise<void> {
    switch (msg.type) {
      case 'ready':
      case 'refresh':
        await this.sendInit();
        break;
      case 'repairBridges':
        configureAgentBridges(this.state.paths, this.hostContext.extensionUri.fsPath);
        await this.sendInit();
        break;
      case 'openMarketplace':
        if (msg.query) {
          await recordInsightEvent(this.state, {
            type: 'recommendation-open',
            ...queryMetadata(msg.query),
          });
        }
        MarketplaceWebview.show(this.hostContext, this.state, msg.query);
        break;
      case 'openSettings':
        SettingsWebview.show(this.hostContext, this.state);
        break;
      case 'openSkillfile':
        SkillfileEditorWebview.show(this.hostContext, this.state);
        break;
      case 'openDetail':
        SkillDetailWebview.show(this.hostContext, this.state, msg.result);
        break;
      case 'install': {
        const category = msg.category || this.defaultCategory(msg.result);
        await commandInstallFromSearchResult(this.state, msg.result, category);
        break;
      }
    }
  }

  private async sendInit(): Promise<void> {
    this.post({ type: 'loading', message: 'Scanning workspace and catalog...' });
    try {
      const workspaceSignals = await detectWorkspaceSignals();
      const recommendations = await this.buildRecommendations(workspaceSignals);
      this.post({
        type: 'init',
        libraryRoot: this.state.paths.root,
        isFirstRun: !this.hostContext.globalState.get<boolean>(FIRST_RUN_KEY, false),
        bridgeStatuses: getAgentBridgeStatuses(this.state.paths, this.hostContext.extensionUri.fsPath),
        workspaceSignals,
        recommendations,
      });
    } catch (err) {
      this.post({ type: 'error', message: (err as Error).message });
    }
  }

  private async buildRecommendations(signals: WorkspaceSignal[]): Promise<RecommendationGroup[]> {
    const adapter = this.state.orchestrator.getAdapter('github-catalog');
    if (!adapter) return [];

    const candidates = [...signals, ...STARTER_SIGNALS].slice(0, 6);
    const groups: RecommendationGroup[] = [];
    for (const signal of candidates) {
      try {
        const results = await adapter.search({
          query: signal.query,
          limit: 5,
          vendorOnly: signal.id.startsWith('starter-') ? undefined : true,
        });
        groups.push({
          id: signal.id,
          title: signal.label,
          reason: signal.reason,
          query: signal.query,
          results: results.map((result) => ({ ...result, alsoFoundIn: [] } as MetaSearchResult)),
        });
      } catch {
        // Catalog search should not make the welcome screen fail.
      }
    }
    return groups.filter((group) => group.results.length > 0);
  }

  private defaultCategory(result: MetaSearchResult): string {
    if (result.category) return result.category;
    try {
      return readManifest(this.state.paths.manifest).categories[0]?.name ?? 'code-quality';
    } catch {
      return 'code-quality';
    }
  }
}

async function detectWorkspaceSignals(): Promise<WorkspaceSignal[]> {
  if (!vscode.workspace.workspaceFolders?.length) return [];

  const signals: WorkspaceSignal[] = [];
  for (const rule of WORKSPACE_RULES) {
    for (const glob of rule.globs) {
      const matches = await vscode.workspace.findFiles(glob, '**/node_modules/**', 1);
      if (matches.length > 0) {
        const { globs: _globs, ...signal } = rule;
        signals.push(signal);
        break;
      }
    }
  }
  return signals;
}
