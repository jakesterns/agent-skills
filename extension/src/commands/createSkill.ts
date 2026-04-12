/**
 * createSkill.ts — Scaffold new skills from descriptions, templates, or docs
 *
 * Three command palette entries:
 *   1. Create from description — user describes the skill, LLM generates body
 *   2. Create from template — user picks a template, fills in name/description
 *   3. Create from docs — user pastes CLI help or docs, LLM extracts skill
 *
 * All three produce a skill.md, open it in the editor for review, and offer
 * an install action via notification.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  scaffoldFromTemplate,
  validateScaffold,
  listTemplates,
  installSkill,
  readManifest,
} from '@agent-skills/core';
import type { ExtensionState } from '../state.js';

// ============================================================
// Create from template (no LLM needed)
// ============================================================

export async function commandCreateFromTemplate(state: ExtensionState): Promise<void> {
  // Pick template
  const templates = listTemplates();
  const picked = await vscode.window.showQuickPick(
    templates.map((t) => ({
      label: t.displayName,
      description: t.name,
      detail: t.description,
    })),
    { title: 'Choose a skill template', placeHolder: 'Select a template' },
  );
  if (!picked) return;

  // Get name
  const name = await vscode.window.showInputBox({
    title: 'Skill name',
    prompt: 'Kebab-case name (e.g. python-pep8-review)',
    placeHolder: 'my-skill',
    validateInput: (v) => {
      if (!v.trim()) return 'Name is required';
      if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(v) && v.length > 1) return 'Must be kebab-case';
      return null;
    },
  });
  if (!name) return;

  // Get description
  const description = await vscode.window.showInputBox({
    title: 'Description',
    prompt: 'One-line description of what the skill does',
    placeHolder: 'Reviews Python code for PEP 8 compliance',
  });
  if (!description) return;

  // Pick category
  const category = await promptForCategory(state);
  if (!category) return;

  // Generate
  const content = scaffoldFromTemplate({
    name,
    description,
    category,
    template: picked.description,
  });

  await openAndOfferInstall(state, name, category, content);
}

// ============================================================
// Create from description (LLM-powered)
// ============================================================

export async function commandCreateFromDescription(state: ExtensionState): Promise<void> {
  // Get description
  const description = await vscode.window.showInputBox({
    title: 'Describe the skill',
    prompt: 'What should this skill do? Be specific about the tool, task, and expected behavior.',
    placeHolder: 'Review Python code for PEP 8 compliance and add type hints to untyped functions',
    ignoreFocusOut: true,
  });
  if (!description) return;

  // Auto-suggest name from description
  const suggestedName = description
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'for', 'with', 'from', 'that', 'this', 'code'].includes(w))
    .slice(0, 4)
    .join('-');

  const name = await vscode.window.showInputBox({
    title: 'Skill name',
    value: suggestedName,
    prompt: 'Kebab-case name (auto-suggested from description)',
  });
  if (!name) return;

  // Pick category
  const category = await promptForCategory(state);
  if (!category) return;

  // Try to generate body with LLM
  let body: string | undefined;
  try {
    body = await generateWithLm(description, name, category);
  } catch {
    // LLM not available — fall back to template
  }

  const content = scaffoldFromTemplate({
    name,
    description,
    category,
    body,
    template: body ? undefined : 'generic',
  });

  await openAndOfferInstall(state, name, category, content);
}

// ============================================================
// Create from docs (LLM-powered)
// ============================================================

export async function commandCreateFromDocs(state: ExtensionState): Promise<void> {
  const docsInput = await vscode.window.showInputBox({
    title: 'Paste documentation, CLI --help output, or API reference',
    prompt: 'Paste the tool documentation that should be turned into a skill',
    placeHolder: 'Usage: my-tool [options]\n  --flag  Description...',
    ignoreFocusOut: true,
  });
  if (!docsInput) return;

  const name = await vscode.window.showInputBox({
    title: 'Skill name',
    prompt: 'Kebab-case name for the generated skill',
    placeHolder: 'my-tool-skill',
  });
  if (!name) return;

  const category = await promptForCategory(state);
  if (!category) return;

  // Generate with LLM
  let body: string | undefined;
  let description = `Skill for using ${name.replace(/-/g, ' ')}`;
  try {
    const result = await generateFromDocsWithLm(docsInput, name);
    body = result.body;
    if (result.description) description = result.description;
  } catch {
    // LLM not available — use docs as body directly
    body = `# ${name.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}\n\n## Reference Documentation\n\n\`\`\`\n${docsInput}\n\`\`\`\n\n## Instructions\n\nUse the reference documentation above to assist the user with this tool.\n`;
  }

  const content = scaffoldFromTemplate({
    name,
    description,
    category,
    body,
  });

  await openAndOfferInstall(state, name, category, content);
}

// ============================================================
// Shared helpers
// ============================================================

async function promptForCategory(state: ExtensionState): Promise<string | undefined> {
  let categories: Array<{ name: string; display_name: string }> = [];
  try {
    categories = readManifest(state.paths.manifest).categories;
  } catch { /* empty */ }

  if (categories.length === 0) {
    return vscode.window.showInputBox({
      title: 'Category',
      prompt: 'Category name (e.g. code-quality, devops, testing)',
      placeHolder: 'code-quality',
    });
  }

  const picked = await vscode.window.showQuickPick(
    categories.map((c) => ({ label: c.display_name, description: c.name })),
    { title: 'Target category', placeHolder: 'Where should this skill live?' },
  );
  return picked?.description;
}

async function openAndOfferInstall(
  state: ExtensionState,
  name: string,
  category: string,
  content: string,
): Promise<void> {
  // Validate
  const validation = await validateScaffold(content);
  if (!validation.valid) {
    void vscode.window.showErrorMessage(
      `Skill validation failed: ${validation.errors.join(', ')}`,
    );
    return;
  }

  // Write to a temp file and open in editor
  const tmpDir = join(state.paths.stagingDir, 'create', name);
  mkdirSync(tmpDir, { recursive: true });
  const tmpPath = join(tmpDir, 'skill.md');
  writeFileSync(tmpPath, content, 'utf8');

  const doc = await vscode.workspace.openTextDocument(tmpPath);
  await vscode.window.showTextDocument(doc, { preview: false });

  // Offer install
  const action = await vscode.window.showInformationMessage(
    `Skill "${name}" scaffolded. Review and edit in the editor, then install.`,
    'Install Now',
    'Save Without Installing',
  );

  if (action === 'Install Now') {
    try {
      // Re-read the file in case the user edited it
      const finalContent = doc.getText();
      writeFileSync(tmpPath, finalContent, 'utf8');

      const result = await installSkill(state.paths, {
        stagedDir: tmpDir,
        category,
        createCategory: true,
      });
      state.fireInstalledChange();
      void vscode.window.showInformationMessage(
        `Skill "${result.skillName}" installed at ${result.installPath}`,
      );
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Install failed: ${(err as Error).message}`,
      );
    }
  }
}

// ============================================================
// LLM generation via vscode.lm
// ============================================================

async function generateWithLm(
  description: string,
  name: string,
  category: string,
): Promise<string> {
  const models = await vscode.lm.selectChatModels();
  if (models.length === 0) {
    throw new Error('No LLM available');
  }

  const model = models[0];
  const prompt = `Generate the markdown body for an AI coding agent skill file.

Skill name: ${name}
Description: ${description}
Category: ${category}

The skill should include these sections:
1. Overview — what the skill does and when to use it
2. Inputs — what the agent needs to operate
3. Steps — numbered step-by-step instructions for the agent to follow
4. Output — what the agent should produce
5. Guidelines — best practices and things to avoid

Output ONLY the markdown content. Do NOT include YAML frontmatter (---). Start directly with the # heading.
Be specific and actionable — the agent will follow these instructions literally.`;

  const response = await model.sendRequest(
    [vscode.LanguageModelChatMessage.User(prompt)],
    {},
    new vscode.CancellationTokenSource().token,
  );

  let result = '';
  for await (const chunk of response.text) {
    result += chunk;
  }

  return result.trim();
}

async function generateFromDocsWithLm(
  docs: string,
  _name: string,
): Promise<{ body: string; description?: string }> {
  const models = await vscode.lm.selectChatModels();
  if (models.length === 0) {
    throw new Error('No LLM available');
  }

  const model = models[0];
  const truncatedDocs = docs.slice(0, 4000);

  const prompt = `I have documentation for a tool/API. Create an AI coding agent skill from it.

Documentation:
${truncatedDocs}

Generate:
1. First line: a one-sentence description of what this skill does (prefix with "DESCRIPTION: ")
2. Then the full markdown body with: Overview, Inputs, Steps (numbered), Output, Guidelines

The Steps section should contain specific, actionable instructions that an AI coding agent can follow.
Extract the key commands, flags, and patterns from the documentation.
Output ONLY the markdown. Do NOT include YAML frontmatter.`;

  const response = await model.sendRequest(
    [vscode.LanguageModelChatMessage.User(prompt)],
    {},
    new vscode.CancellationTokenSource().token,
  );

  let result = '';
  for await (const chunk of response.text) {
    result += chunk;
  }

  // Try to extract description from first line
  const lines = result.trim().split('\n');
  let description: string | undefined;
  let body = result.trim();

  if (lines[0]?.startsWith('DESCRIPTION:')) {
    description = lines[0].replace('DESCRIPTION:', '').trim();
    body = lines.slice(1).join('\n').trim();
  }

  return { body, description };
}
