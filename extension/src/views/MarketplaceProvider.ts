/**
 * MarketplaceProvider.ts — Sidebar tree view of marketplace search results
 *
 * Three-level tree:
 *
 *   📦 SkillsMP                         (group)
 *   │  ├─ skill-name-1                  (skill)
 *   │  ├─ skill-name-2
 *   │  └─ ...
 *   ⭐ Anthropic Official               (group)
 *   │  ├─ ...
 *   ⚡ Vercel skills.sh                  (group)
 *   │  └─ ...
 *   🐙 GitHub Topics                    (group)
 *      └─ ...
 *
 * Reads from ExtensionState.marketplaceCache. The cache is primed by the
 * background refresh on activation and refreshed on demand via the
 * "agentSkills.refreshMarketplaces" command.
 *
 * Selecting a skill triggers the install flow: prompts for category, then
 * runs the install pipeline through the orchestrator.
 */

import * as vscode from 'vscode';
import type {
  MarketplaceAdapter,
  MetaSearchResult,
  SearchResult,
} from '@agent-skills/core';
import type { ExtensionState } from '../state.js';

// ============================================================
// Tree node types
// ============================================================

type MarketplaceTreeNode = MarketplaceGroupNode | MarketplaceSubGroupNode | MarketplaceSkillNode | MessageNode;

interface MarketplaceGroupNode {
  kind: 'group';
  marketplaceId: string;
  displayName: string;
  icon: string;
  resultCount: number;
  errorMessage?: string;
}

interface MarketplaceSubGroupNode {
  kind: 'subgroup';
  marketplaceId: string;
  subGroupId: string;
  displayName: string;
  icon: string;
  resultCount: number;
}

interface MarketplaceSkillNode {
  kind: 'skill';
  result: MetaSearchResult;
}

interface MessageNode {
  kind: 'message';
  text: string;
  icon?: string;
}

// ============================================================
// Provider implementation
// ============================================================

export class MarketplaceProvider implements vscode.TreeDataProvider<MarketplaceTreeNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<
    MarketplaceTreeNode | undefined | void
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly state: ExtensionState) {
    state.onMarketplaceRefresh(() => {
      this._onDidChangeTreeData.fire();
    });
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(node: MarketplaceTreeNode): vscode.TreeItem {
    if (node.kind === 'message') {
      const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
      if (node.icon) {
        item.iconPath = new vscode.ThemeIcon(node.icon);
      }
      return item;
    }

    if (node.kind === 'group') {
      const label = node.errorMessage
        ? `${node.displayName} (error)`
        : `${node.displayName} (${node.resultCount})`;
      const collapse = node.marketplaceId === 'github-catalog'
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed;
      const item = new vscode.TreeItem(label, collapse);
      item.iconPath = new vscode.ThemeIcon(node.icon);
      item.contextValue = 'marketplaceGroup';
      if (node.errorMessage) {
        item.tooltip = node.errorMessage;
      }
      return item;
    }

    if (node.kind === 'subgroup') {
      const label = `${node.displayName} (${node.resultCount})`;
      const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Collapsed);
      item.iconPath = new vscode.ThemeIcon(node.icon);
      item.contextValue = 'marketplaceSubGroup';
      return item;
    }

    // Skill node
    const result = node.result;
    const item = new vscode.TreeItem(result.name, vscode.TreeItemCollapsibleState.None);
    item.description = formatSkillDescription(result);
    item.tooltip = buildSkillTooltip(result);
    item.iconPath = new vscode.ThemeIcon(trustIcon(result.trustScore ?? 0));
    item.contextValue = 'marketplaceSkill';
    // Phase 4d: tree view click opens the rich skill detail panel instead
    // of jumping straight into the install flow. The detail panel embeds
    // the install button so users can scan first if they want.
    item.command = {
      command: 'agentSkills.openSkillDetail',
      title: 'Open detail',
      arguments: [result],
    };
    return item;
  }

  getChildren(node?: MarketplaceTreeNode): MarketplaceTreeNode[] {
    if (!node) {
      // Root level — show one group per configured marketplace
      const adapters = this.state.orchestrator.listAdapters();
      const cache = this.state.marketplaceCache;

      if (!cache) {
        return [
          {
            kind: 'message',
            text: 'No data yet. Run "Refresh Marketplaces" to load.',
            icon: 'info',
          },
        ];
      }

      return adapters.map((adapter) => this.buildGroupNode(adapter, cache));
    }

    if (node.kind === 'group') {
      const cache = this.state.marketplaceCache;
      if (!cache) return [];

      const results = cache.results.filter((r) => r.marketplace === node.marketplaceId);
      if (results.length === 0) {
        if (node.errorMessage) {
          return [{ kind: 'message', text: node.errorMessage, icon: 'error' }];
        }
        return [{ kind: 'message', text: '(no results)', icon: 'info' }];
      }

      // For the catalog adapter, split into vendor/community sub-groups
      if (node.marketplaceId === 'github-catalog') {
        const vendor = results.filter((r) => r.isVendorOfficial);
        const community = results.filter((r) => !r.isVendorOfficial);
        const children: MarketplaceTreeNode[] = [];
        if (vendor.length > 0) {
          children.push({
            kind: 'subgroup',
            marketplaceId: node.marketplaceId,
            subGroupId: 'vendor',
            displayName: 'Official Vendor Skills',
            icon: 'verified-filled',
            resultCount: vendor.length,
          });
        }
        if (community.length > 0) {
          children.push({
            kind: 'subgroup',
            marketplaceId: node.marketplaceId,
            subGroupId: 'community',
            displayName: 'Community Skills',
            icon: 'circle-outline',
            resultCount: community.length,
          });
        }
        return children.length > 0
          ? children
          : [{ kind: 'message', text: '(no results)', icon: 'info' }];
      }

      return results.map((result): MarketplaceSkillNode => ({ kind: 'skill', result }));
    }

    if (node.kind === 'subgroup') {
      const cache = this.state.marketplaceCache;
      if (!cache) return [];

      const results = cache.results.filter((r) => r.marketplace === node.marketplaceId);
      const filtered = node.subGroupId === 'vendor'
        ? results.filter((r) => r.isVendorOfficial)
        : results.filter((r) => !r.isVendorOfficial);

      return filtered.map((result): MarketplaceSkillNode => ({ kind: 'skill', result }));
    }

    return [];
  }

  // ============================================================
  // Internals
  // ============================================================

  private buildGroupNode(
    adapter: MarketplaceAdapter,
    cache: NonNullable<ExtensionState['marketplaceCache']>,
  ): MarketplaceGroupNode {
    const adapterStatus = cache.perAdapter[adapter.id];
    const count = cache.results.filter((r) => r.marketplace === adapter.id).length;

    return {
      kind: 'group',
      marketplaceId: adapter.id,
      displayName: adapter.displayName,
      icon: adapter.icon ?? 'extensions',
      resultCount: count,
      errorMessage: adapterStatus?.error,
    };
  }
}

// ============================================================
// Helpers
// ============================================================

function formatSkillDescription(result: SearchResult): string {
  const parts: string[] = [];
  if (result.stars !== undefined) parts.push(`★${result.stars}`);
  if (result.category) parts.push(result.category);
  return parts.join(' · ');
}

function buildSkillTooltip(result: MetaSearchResult): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${result.name}**\n\n`);
  if (result.description) {
    md.appendMarkdown(`${result.description}\n\n`);
  }
  if (result.repo) {
    md.appendMarkdown(`Repo: \`${result.repo}\`\n\n`);
  }
  if (result.tags && result.tags.length > 0) {
    md.appendMarkdown(`Tags: ${result.tags.map((t) => `\`${t}\``).join(', ')}\n\n`);
  }
  if (result.alsoFoundIn.length > 0) {
    md.appendMarkdown(`_Also in: ${result.alsoFoundIn.join(', ')}_\n`);
  }
  return md;
}

function trustIcon(score: number): string {
  if (score >= 100) return 'verified-filled';
  if (score >= 80) return 'verified';
  if (score >= 50) return 'package';
  return 'circle-outline';
}
