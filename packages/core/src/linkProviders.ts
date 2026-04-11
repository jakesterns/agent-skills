/**
 * linkProviders.ts — Auto-generate provider adaptation stubs
 *
 * Ports scripts/lib/link-providers.sh. Creates a `providers/` subdirectory
 * inside an installed skill and writes one stub markdown file per configured
 * vendor (claude-code, codex, copilot, openclaw, hermes-agent). Each stub is
 * a starting point that the user can later customize with vendor-specific
 * tool usage and integration notes.
 *
 * Existing provider files are NEVER overwritten — if a customized
 * `providers/claude-code.md` already exists, it's left alone and the
 * provider name is still added to the manifest's provider_adaptations array.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryPaths } from './config.js';
import { kebabToTitle } from './config.js';
import { findSkill, readManifest, writeManifest } from './manifest.js';

// ============================================================
// Provider display name map
// ============================================================

const PROVIDER_DISPLAY: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  openclaw: 'OpenClaw',
  'hermes-agent': 'Hermes Agent',
};

function providerDisplayName(provider: string): string {
  return PROVIDER_DISPLAY[provider] ?? kebabToTitle(provider);
}

// ============================================================
// Default stub template
// ============================================================

const DEFAULT_TEMPLATE = `---
provider: {{PROVIDER}}
skill: {{SKILL_NAME}}
description: >-
  {{PROVIDER_DISPLAY}} adaptation for the {{SKILL_DISPLAY}} skill.
  Auto-generated stub — customize with provider-specific behavior.
---

# {{SKILL_DISPLAY}} — {{PROVIDER_DISPLAY}} Adaptation

> This file was auto-generated during marketplace installation.
> Customize it with {{PROVIDER_DISPLAY}}-specific tool usage, workflows, and integration details.

This adaptation extends the base [{{SKILL_DISPLAY}} skill](../skill.md) for use with {{PROVIDER_DISPLAY}}.

## Tool Usage

*Add {{PROVIDER_DISPLAY}}-specific tool usage patterns here.*

## Workflow

*Add {{PROVIDER_DISPLAY}}-specific workflow steps here.*

## Integration Notes

*Add notes on how this skill integrates with {{PROVIDER_DISPLAY}}'s features and capabilities.*
`;

function loadTemplate(paths: LibraryPaths): string {
  const templatePath = join(paths.templatesDir, 'provider-stub.md');
  if (existsSync(templatePath)) {
    return readFileSync(templatePath, 'utf8');
  }
  return DEFAULT_TEMPLATE;
}

// ============================================================
// Public API
// ============================================================

export interface LinkProvidersOptions {
  /** Skill name (must already be installed and registered in manifest) */
  skillName: string;
  /** Optional explicit provider list. Defaults to all configured providers. */
  providers?: string[];
}

export interface LinkProvidersResult {
  linked: string[];
  skipped: string[];
  providersDir: string;
}

/**
 * Generate provider stubs for an installed skill.
 * Looks up the skill in the manifest to find its install_path,
 * then writes/updates `<install_path>/providers/<provider>.md` for each
 * provider in the list.
 */
export function linkProviders(
  paths: LibraryPaths,
  options: LinkProvidersOptions,
  configuredProviders: string[],
): LinkProvidersResult {
  const manifest = readManifest(paths.manifest);
  const skill = findSkill(manifest, options.skillName);
  if (!skill) {
    throw new Error(`Skill '${options.skillName}' not found in manifest`);
  }

  // Determine the install directory
  const installDir = skill.install_path.replace(/\/$/, '');
  const skillAbsoluteDir = join(paths.root, installDir);
  const providersDir = join(skillAbsoluteDir, 'providers');

  // Decide which providers to link
  const providersToLink =
    options.providers && options.providers.length > 0
      ? options.providers
      : configuredProviders;

  if (providersToLink.length === 0) {
    return { linked: [], skipped: [], providersDir };
  }

  // Make sure the directory exists
  if (!existsSync(providersDir)) {
    mkdirSync(providersDir, { recursive: true });
  }

  const template = loadTemplate(paths);
  const skillDisplay = skill.display_name || kebabToTitle(skill.name);

  const linked: string[] = [];
  const skipped: string[] = [];

  for (const provider of providersToLink) {
    const providerFile = join(providersDir, `${provider}.md`);
    if (existsSync(providerFile)) {
      // Don't overwrite a custom adaptation, but still record the provider
      linked.push(provider);
      skipped.push(provider);
      continue;
    }

    const content = template
      .replace(/\{\{PROVIDER\}\}/g, provider)
      .replace(/\{\{PROVIDER_DISPLAY\}\}/g, providerDisplayName(provider))
      .replace(/\{\{SKILL_NAME\}\}/g, skill.name)
      .replace(/\{\{SKILL_DISPLAY\}\}/g, skillDisplay);

    writeFileSync(providerFile, content, 'utf8');
    linked.push(provider);
  }

  // Update the manifest's provider_adaptations array
  if (linked.length > 0) {
    skill.provider_adaptations = Array.from(new Set([...skill.provider_adaptations, ...linked]));
    writeManifest(paths.manifest, manifest);
  }

  return { linked, skipped, providersDir };
}
