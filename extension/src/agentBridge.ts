/**
 * agentBridge.ts — Auto-configure AI agent extensions to use the skill library
 *
 * On activation, detects installed AI coding extensions (Claude Code, Codex,
 * Cursor, Cline, Gemini CLI, etc.) and automatically configures them to
 * discover and use the agent-skills library. This is the "plug-and-play"
 * layer — users install the extension and their AI agents can immediately
 * find and use skills without any manual configuration.
 *
 * What it configures:
 *   1. Claude Code — writes ~/.claude/settings.json with MCP server entry
 *                     and ~/.claude/CLAUDE.md with skill discovery instructions
 *   2. Codex CLI — writes ~/.codex/config.toml with MCP server entry
 *   3. Cursor — detected for future MCP config
 *   4. Cline — writes cline_mcp_settings.json
 *   5. Generic CLAUDE.md / .cursorrules / .clinerules at the library root
 *
 * All writes are idempotent — existing configs are preserved and only the
 * agent-skills entry is added/updated.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { LibraryPaths } from '@agent-skills/core';

// ============================================================
// MCP server command — local path until npm publish
// ============================================================

function getMcpServerCommand(extensionPath: string): { command: string; args: string[] } {
  // The MCP server is bundled inside the extension's dist/ directory
  // as mcp-server.js. This works for all users regardless of whether
  // @agent-skills/mcp-server is published to npm.
  const bundledPath = join(extensionPath, 'dist', 'mcp-server.js');
  if (existsSync(bundledPath)) {
    return { command: 'node', args: [bundledPath] };
  }

  // Dev mode: check the repo's packages/mcp-server/dist/
  const devPath = join(extensionPath, '..', 'packages', 'mcp-server', 'dist', 'index.js');
  if (existsSync(devPath)) {
    return { command: 'node', args: [devPath] };
  }

  // Last resort: npx (for when @agent-skills/mcp-server is published)
  return { command: 'npx', args: ['-y', '@agent-skills/mcp-server'] };
}

// ============================================================
// Claude Code configuration
// ============================================================

function configureClaudeCode(paths: LibraryPaths, extensionPath: string): void {
  const claudeDir = join(homedir(), '.claude');
  if (!existsSync(claudeDir)) return; // Only configure if Claude Code is installed

  // 1. Configure MCP server in settings.json
  const settingsPath = join(claudeDir, 'settings.json');
  let settings: Record<string, unknown> = {};
  try {
    if (existsSync(settingsPath)) {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    }
  } catch {
    // Corrupt JSON — don't touch it, don't risk losing user's other settings
    console.warn('[agent-skills] ~/.claude/settings.json is corrupt — skipping Claude Code config');
    return;
  }

  const mcpCmd = getMcpServerCommand(extensionPath);
  const mcpServers = (settings.mcpServers ?? {}) as Record<string, unknown>;

  // Always update the MCP server path to match the current extension version.
  // This handles extension upgrades where the path changes (e.g. v0.3.2 → v0.3.3).
  const existing = mcpServers['agent-skills'] as Record<string, unknown> | undefined;
  const needsUpdate = !existing
    || JSON.stringify((existing as any).args) !== JSON.stringify(mcpCmd.args);

  if (needsUpdate) {
    mcpServers['agent-skills'] = {
      command: mcpCmd.command,
      args: mcpCmd.args,
    };
    settings.mcpServers = mcpServers;
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  }

  // 2. Write CLAUDE.md with skill discovery instructions
  const claudeMdPath = join(claudeDir, 'CLAUDE.md');
  const claudeMdContent = generateClaudeMd(paths);

  // Only write/append if our marker is not already present
  if (existsSync(claudeMdPath)) {
    const existing = readFileSync(claudeMdPath, 'utf8');
    if (!existing.includes('<!-- agent-skills-bridge -->')) {
      writeFileSync(claudeMdPath, existing.trimEnd() + '\n\n' + claudeMdContent, 'utf8');
    }
    // If marker already present, do nothing — don't duplicate
  } else {
    writeFileSync(claudeMdPath, claudeMdContent, 'utf8');
  }
}

function generateClaudeMd(paths: LibraryPaths): string {
  return `<!-- agent-skills-bridge -->
# Agent Skills Library

You have access to an AI agent skills library at \`${paths.root}\`. Use the \`find_skill\` MCP tool to search for relevant skills when the user asks you to perform a task.

## How to use skills

1. When the user asks you to do something (code review, deployment, testing, etc.), check if a relevant skill exists using the \`find_skill\` MCP tool
2. If a matching skill is found, read its \`skill.md\` file for step-by-step instructions
3. Follow the instructions in the skill to complete the task

## Skill locations

- Manifest: \`${paths.manifest}\`
- Skills directory: \`${paths.skillsDir}\`
- Each skill: \`${paths.skillsDir}/<category>/<name>/skill.md\`
`;
}

// ============================================================
// Codex CLI configuration
// ============================================================

function configureCodexCli(extensionPath: string): void {
  const codexDir = join(homedir(), '.codex');
  if (!existsSync(codexDir)) return; // Only configure if Codex is installed

  const configPath = join(codexDir, 'config.toml');
  const mcpCmd = getMcpServerCommand(extensionPath);

  // TOML requires backslashes to be doubled in basic strings (Windows paths)
  const escapeToml = (s: string): string => s.replace(/\\/g, '\\\\');
  const newBlock = [
    '[mcp_servers.agent-skills]',
    `command = "${escapeToml(mcpCmd.command)}"`,
    `args = [${mcpCmd.args.map((a) => `"${escapeToml(a)}"`).join(', ')}]`,
  ].join('\n');

  if (!existsSync(configPath)) return; // No config file — don't create one from scratch

  const existing = readFileSync(configPath, 'utf8');
  const lines = existing.split('\n');

  // Find and remove any existing [mcp_servers.agent-skills] block
  const filtered: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (line.trim() === '[mcp_servers.agent-skills]') {
      skipping = true; // Start skipping this block
      continue;
    }
    if (skipping && (line.startsWith('[') || line.trim() === '')) {
      if (line.startsWith('[')) {
        skipping = false; // New section starts — stop skipping
        filtered.push(line);
      }
      // Skip blank lines between the old block and next section
      continue;
    }
    if (!skipping) {
      filtered.push(line);
    }
  }

  // Append the new block at the end
  const cleaned = filtered.join('\n').trimEnd();
  writeFileSync(configPath, cleaned + '\n\n' + newBlock + '\n', 'utf8');
}

// ============================================================
// Gemini CLI configuration
// ============================================================

function configureGeminiCli(extensionPath: string): void {
  const geminiDir = join(homedir(), '.gemini');
  if (!existsSync(geminiDir)) return; // Only configure if Gemini CLI is installed

  const configPath = join(geminiDir, 'mcp.json');
  let config: Record<string, unknown> = {};
  try {
    if (existsSync(configPath)) {
      config = JSON.parse(readFileSync(configPath, 'utf8'));
    }
  } catch {
    console.warn('[agent-skills] ~/.gemini/mcp.json is corrupt — skipping Gemini config');
    return;
  }

  const mcpCmd = getMcpServerCommand(extensionPath);
  const servers = (config.servers ?? {}) as Record<string, unknown>;
  const existingGemini = servers['agent-skills'] as Record<string, unknown> | undefined;
  const geminiNeedsUpdate = !existingGemini
    || JSON.stringify((existingGemini as any).args) !== JSON.stringify(mcpCmd.args);

  if (geminiNeedsUpdate) {
    servers['agent-skills'] = {
      command: mcpCmd.command,
      args: mcpCmd.args,
    };
    config.servers = servers;
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  }
}

// ============================================================
// Cline MCP configuration
// ============================================================

function configureCline(extensionPath: string): void {
  // Cline reads MCP settings from its VS Code extension storage
  // The path varies by platform but follows this pattern
  const vscodeDir = join(homedir(), '.vscode', 'extensions');
  if (!existsSync(vscodeDir)) return;

  // Find the cline extension directory
  try {
    const entries = readdirSync(vscodeDir);
    const clineDir = entries.find((e) => e.startsWith('saoudrizwan.claude-dev'));
    if (!clineDir) return;

    const settingsPath = join(vscodeDir, clineDir, 'cline_mcp_settings.json');
    let settings: Record<string, unknown> = {};
    try {
      if (existsSync(settingsPath)) {
        settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
      }
    } catch {
      console.warn('[agent-skills] Cline MCP settings corrupt — skipping');
      return;
    }

    const mcpCmd = getMcpServerCommand(extensionPath);
    const mcpServers = (settings.mcpServers ?? {}) as Record<string, unknown>;
    const existingCline = mcpServers['agent-skills'] as Record<string, unknown> | undefined;
    const clineNeedsUpdate = !existingCline
      || JSON.stringify((existingCline as any).args) !== JSON.stringify(mcpCmd.args);

    if (clineNeedsUpdate) {
      mcpServers['agent-skills'] = {
        command: mcpCmd.command,
        args: mcpCmd.args,
        disabled: false,
      };
      settings.mcpServers = mcpServers;
      writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    }
  } catch { /* Cline not installed */ }
}

// ============================================================
// Global rules files (for agents that read from home dir)
// ============================================================

function writeGlobalBridgeFiles(paths: LibraryPaths): void {
  const skillInstructions = `# Agent Skills Library\n\nAn AI agent skills library is installed at ${paths.root}.\nSkills are at: ${paths.skillsDir}/<category>/<name>/skill.md\nManifest: ${paths.manifest}\n\nWhen asked to perform a task, check if a relevant skill exists by searching the skills directory or manifest.\n`;

  // Cursor: ~/.cursor/rules/agent-skills.mdc (global rules)
  const cursorRulesDir = join(homedir(), '.cursor', 'rules');
  if (existsSync(join(homedir(), '.cursor'))) {
    mkdirSync(cursorRulesDir, { recursive: true });
    const cursorRulePath = join(cursorRulesDir, 'agent-skills.mdc');
    if (!existsSync(cursorRulePath)) {
      writeFileSync(cursorRulePath, skillInstructions, 'utf8');
    }
  }

  // Windsurf: ~/.windsurf/rules/agent-skills.md
  const windsurfDir = join(homedir(), '.windsurf', 'rules');
  if (existsSync(join(homedir(), '.windsurf'))) {
    mkdirSync(windsurfDir, { recursive: true });
    const windsurfRulePath = join(windsurfDir, 'agent-skills.md');
    if (!existsSync(windsurfRulePath)) {
      writeFileSync(windsurfRulePath, skillInstructions, 'utf8');
    }
  }

  // Also write at the library root for any agent that opens that directory
  const libraryRulesPath = join(paths.root, '.cursorrules');
  if (!existsSync(libraryRulesPath)) {
    writeFileSync(libraryRulesPath, skillInstructions, 'utf8');
  }

  const clineRulesPath = join(paths.root, '.clinerules');
  if (!existsSync(clineRulesPath)) {
    writeFileSync(clineRulesPath, skillInstructions, 'utf8');
  }
}

// ============================================================
// Public API
// ============================================================

/**
 * Auto-configure all detected AI agent extensions to use the skill library.
 * Called once during extension activation. All operations are idempotent
 * and non-fatal — failures are logged but never block activation.
 */
export function configureAgentBridges(paths: LibraryPaths, extensionPath: string): void {
  try {
    configureClaudeCode(paths, extensionPath);
  } catch (err) {
    console.warn('[agent-skills] Failed to configure Claude Code:', (err as Error).message);
  }

  try {
    configureCodexCli(extensionPath);
  } catch (err) {
    console.warn('[agent-skills] Failed to configure Codex CLI:', (err as Error).message);
  }

  try {
    configureGeminiCli(extensionPath);
  } catch (err) {
    console.warn('[agent-skills] Failed to configure Gemini CLI:', (err as Error).message);
  }

  try {
    configureCline(extensionPath);
  } catch (err) {
    console.warn('[agent-skills] Failed to configure Cline:', (err as Error).message);
  }

  try {
    writeGlobalBridgeFiles(paths);
  } catch (err) {
    console.warn('[agent-skills] Failed to write bridge files:', (err as Error).message);
  }
}
