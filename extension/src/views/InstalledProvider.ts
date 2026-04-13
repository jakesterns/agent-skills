/**
 * InstalledProvider.ts — Sidebar tree view of locally installed skills
 *
 * Three-level tree:
 *
 *   ✅ Skills
 *   │  ├─ code-quality
 *   │  │  ├─ code-review (local)
 *   │  │  └─ code-review/typescript (anthropic)
 *   │  └─ devops
 *   │     └─ docker-optimize (skillsmp)
 *   📚 References
 *   │  └─ coding-standards
 *   │     └─ typescript.md
 *
 * Reads `skills.json` directly via `readManifest`. Refreshes whenever
 * `state.fireInstalledChange()` is called (after install, uninstall,
 * restore). The tree view container has a "Refresh" button bound to the
 * `agentSkills.refreshInstalled` command.
 */

import * as vscode from 'vscode';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ReferenceEntry, SkillEntry, SkillsManifest } from '@agent-skills/core';
import { readManifest } from '@agent-skills/core';
import type { ExtensionState } from '../state.js';

// ============================================================
// Tree node types
// ============================================================

type InstalledTreeNode =
  | RootNode
  | CategoryNode
  | SkillNode
  | TopicNode
  | ReferenceNode
  | MessageNode;

interface RootNode {
  kind: 'root';
  label: string;
  icon: string;
  childKind: 'skills' | 'references';
}

interface CategoryNode {
  kind: 'category';
  category: string;
}

interface SkillNode {
  kind: 'skill';
  skill: SkillEntry;
}

interface TopicNode {
  kind: 'topic';
  topic: string;
}

interface ReferenceNode {
  kind: 'reference';
  reference: ReferenceEntry;
}

interface MessageNode {
  kind: 'message';
  text: string;
  icon?: string;
}

// ============================================================
// Provider implementation
// ============================================================

export class InstalledProvider implements vscode.TreeDataProvider<InstalledTreeNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<
    InstalledTreeNode | undefined | void
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly state: ExtensionState) {
    state.onInstalledChange(() => {
      this._onDidChangeTreeData.fire();
    });
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(node: InstalledTreeNode): vscode.TreeItem {
    switch (node.kind) {
      case 'root': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.contextValue = 'installedRoot';
        return item;
      }

      case 'category': {
        const item = new vscode.TreeItem(node.category, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon('folder');
        item.contextValue = 'installedCategory';
        return item;
      }

      case 'topic': {
        const item = new vscode.TreeItem(node.topic, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon('book');
        item.contextValue = 'installedTopic';
        return item;
      }

      case 'skill': {
        const skill = node.skill;
        const label = skill.subcategory ? `${skill.name}/${skill.subcategory}` : skill.name;
        const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
        const accessible = existsSync(join(this.state.paths.root, skill.path));
        item.description = skill.source ? skill.source.marketplace : 'local';
        item.iconPath = accessible
          ? new vscode.ThemeIcon('check', new vscode.ThemeColor('testing.iconPassed'))
          : new vscode.ThemeIcon('warning', new vscode.ThemeColor('testing.iconFailed'));
        item.tooltip = buildSkillTooltip(skill, accessible);
        item.contextValue = 'installedSkill';
        item.command = {
          command: 'agentSkills.openSkillFile',
          title: 'Open skill.md',
          arguments: [skill],
        };
        // ID is required so the inline uninstall button can target a specific row
        item.id = `skill:${skill.category}/${skill.subcategory ?? '-'}/${skill.name}`;
        return item;
      }

      case 'reference': {
        const ref = node.reference;
        const label = ref.subtopic ? `${ref.name} (${ref.subtopic})` : ref.name;
        const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon('file-text');
        item.tooltip = `${ref.install_path}\nSource: ${ref.source.url}`;
        item.contextValue = 'installedReference';
        item.command = {
          command: 'agentSkills.openReferenceFile',
          title: 'Open reference',
          arguments: [ref],
        };
        return item;
      }

      case 'message': {
        const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
        if (node.icon) item.iconPath = new vscode.ThemeIcon(node.icon);
        return item;
      }
    }
  }

  getChildren(node?: InstalledTreeNode): InstalledTreeNode[] {
    const manifest = this.safeReadManifest();
    if (!manifest) {
      return [{ kind: 'message', text: 'skills.json not found.', icon: 'warning' }];
    }

    if (!node) {
      // Root level — show "Skills" and "References" sections
      const nodes: InstalledTreeNode[] = [];
      if (manifest.skills.length > 0) {
        nodes.push({ kind: 'root', label: 'Skills', icon: 'rocket', childKind: 'skills' });
      }
      if (manifest.references.length > 0) {
        nodes.push({
          kind: 'root',
          label: 'References',
          icon: 'book',
          childKind: 'references',
        });
      }
      if (nodes.length === 0) {
        return [
          {
            kind: 'message',
            text: 'No skills or references installed yet.',
            icon: 'info',
          },
        ];
      }
      return nodes;
    }

    if (node.kind === 'root' && node.childKind === 'skills') {
      // Group skills by category
      const categories = new Set(manifest.skills.map((s) => s.category));
      return [...categories].sort().map((category): CategoryNode => ({
        kind: 'category',
        category,
      }));
    }

    if (node.kind === 'root' && node.childKind === 'references') {
      // Group references by topic
      const topics = new Set(manifest.references.map((r) => r.topic));
      return [...topics].sort().map((topic): TopicNode => ({ kind: 'topic', topic }));
    }

    if (node.kind === 'category') {
      return manifest.skills
        .filter((s) => s.category === node.category)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((skill): SkillNode => ({ kind: 'skill', skill }));
    }

    if (node.kind === 'topic') {
      return manifest.references
        .filter((r) => r.topic === node.topic)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((reference): ReferenceNode => ({ kind: 'reference', reference }));
    }

    return [];
  }

  // ============================================================
  // Helpers
  // ============================================================

  private safeReadManifest(): SkillsManifest | null {
    try {
      return readManifest(this.state.paths.manifest);
    } catch {
      return null;
    }
  }
}

function buildSkillTooltip(skill: SkillEntry, accessible?: boolean): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${skill.display_name || skill.name}**\n\n`);
  if (skill.description) {
    md.appendMarkdown(`${skill.description}\n\n`);
  }
  md.appendMarkdown(`\`${skill.install_path}\`\n\n`);
  if (skill.source) {
    md.appendMarkdown(
      `_Installed from ${skill.source.marketplace} on ${skill.source.installed_at}_\n\n`,
    );
  } else {
    md.appendMarkdown('_Local skill_\n\n');
  }
  if (accessible === false) {
    md.appendMarkdown('$(warning) **skill.md not found on disk** — reinstall to fix\n');
  } else if (accessible === true) {
    md.appendMarkdown('$(check) Accessible to LLM extensions\n');
  }
  return md;
}

/** Helper that commands import to compute the absolute path of an installed skill.md */
export function absoluteSkillPath(state: ExtensionState, skill: SkillEntry): string {
  return join(state.paths.root, skill.path);
}
