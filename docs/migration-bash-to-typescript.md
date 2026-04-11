# Migrating from the bash CLI to the TypeScript stack

This guide is for existing users of the original `scripts/install-skill.sh` bash CLI (Phases 1-3) who want to switch to the TypeScript CLI binary or the VS Code extension introduced in Phase 4.

## TL;DR

The bash CLI is **not deleted**. It still works exactly as it did before. The TypeScript stack runs side-by-side and reads/writes the same on-disk files (`skills.json`, `Skillfile`, `Skillfile.lock`, the `skills/`, `references/`, and `providers/` directories). You can mix and match — install something with the extension, then use the bash CLI to inspect or modify it, or vice versa. There is **no migration required** to keep using your existing skill library.

The decision is purely about the user experience you prefer:

| You want… | Use… |
| --- | --- |
| A graphical card-based marketplace browser inside VS Code | The **VS Code extension** |
| A headless CLI for CI, automation, or scripting | The **TypeScript CLI** (`npx agent-skills`) |
| The original tool because you have it memorized or your environment has bash + jq + curl | The **bash CLI** (`./scripts/install-skill.sh`) |

All three call into the same install pipeline and produce identical results.

## What's the same

- **`skills.json`** is the source of truth for both stacks. The schema is unchanged.
- **`Skillfile`** format is unchanged. Both stacks read and write it.
- **`Skillfile.lock`** v2 format is identical between stacks; the TS stack also reads v1 lock files for backwards compatibility.
- **Categorization rules** in `scripts/categorization-rules.json` are shared.
- **Scan rules** in `scripts/scan-rules/patterns.txt` are shared.
- **Marketplace config** in `marketplace.json` is shared.
- **Provider stub templates** in `scripts/templates/` are shared.

If you've been using the bash CLI to install skills, your library will work with the new tools immediately — nothing to convert.

## What's different

### Storage location

The bash CLI installs into the **current workspace** by default (the directory where you cloned `agent-skills`). The TypeScript stack installs into a **global library at `~/.agent-skills/`** by default.

This is a deliberate behavior change because the extension is not tied to a specific workspace — it manages your personal skill collection across every project.

**To keep using your existing workspace as the library**, set the `AGENT_SKILLS_HOME` environment variable for the CLI binary, or set `agentSkills.libraryRoot` in VS Code settings for the extension:

```bash
# CLI
export AGENT_SKILLS_HOME="/path/to/your/agent-skills"
agent-skills list
```

```jsonc
// VS Code settings.json
{
  "agentSkills.libraryRoot": "/path/to/your/agent-skills"
}
```

**To migrate an existing workspace library to the global location:**

```bash
mkdir -p ~/.agent-skills
cp -r ./skills ./references ./providers ./scripts ./skills.json ./Skillfile ./Skillfile.lock ./marketplace.json ~/.agent-skills/
```

Or symlink:

```bash
ln -s /path/to/your/agent-skills ~/.agent-skills
```

### Dependencies

| | Bash CLI | TypeScript CLI | VS Code extension |
| --- | --- | --- | --- |
| **Requires** | `bash`, `jq`, `curl`, `git`, `grep`, `sed` | Node.js 18+ | VS Code 1.85+ |
| **Cross-platform** | Yes (Linux, macOS, WSL, Git Bash) | Yes | Yes (any OS VS Code supports) |
| **Runs in CI** | Yes | Yes | No (interactive only) |
| **Works without internet** | Yes (for local commands) | Yes (for local commands) | Yes |

If you previously had to install `jq` to use the bash CLI on Windows or in a minimal container, the TS CLI removes that requirement.

### Authentication

The bash CLI reads `SKILLSMP_API_KEY` and other secrets from environment variables only. The TS CLI does the same. The VS Code extension stores them in the **OS keychain** via VS Code's native SecretStorage API (macOS Keychain, Windows Credential Manager, libsecret on Linux), which is more secure than environment variables for personal machines.

To migrate your env var to the extension's keychain storage:

1. Open VS Code with the extension installed
2. Run **Agent Skills: Set API Keys** from the command palette
3. Pick the credential and enter the value

The extension will use the keychain value if present, falling back to env vars only if no keychain entry exists.

## Command equivalents

| Bash | TypeScript CLI | VS Code extension |
| --- | --- | --- |
| `./scripts/install-skill.sh search "docker"` | `agent-skills search "docker"` | Command palette → **Agent Skills: Search Marketplace** |
| `./scripts/install-skill.sh install --github URL --category=devops` | `agent-skills install --github URL --category=devops` | **Agent Skills: Install from GitHub URL** |
| `./scripts/install-skill.sh install name@anthropic --category=devops` | `agent-skills install --plugin name@anthropic --category=devops` | **Agent Skills: Install from Plugin Command** |
| `./scripts/install-skill.sh scan URL` | _(Phase 4f follow-up)_ | **Agent Skills: Scan Skill (Without Installing)** |
| `./scripts/install-skill.sh list` | `agent-skills list` | The **Installed** tree view in the sidebar |
| `./scripts/install-skill.sh status` | `agent-skills status` | **Agent Skills: Show Status** (writes to output channel) |
| `./scripts/install-skill.sh restore` | _(Phase 4f follow-up)_ | **Agent Skills: Restore from Skillfile** |
| `./scripts/install-skill.sh lock` | `agent-skills lock` | **Agent Skills: Lock Skillfile** |
| `./scripts/install-skill.sh uninstall NAME` | `agent-skills uninstall NAME` | Inline button on the Installed tree view |

The bash CLI has a few commands that the TS CLI doesn't yet wrap (notably `restore` and `scan`); the extension covers all of them. The TS CLI gaps will be closed in a follow-up release.

## Both stacks at the same time

Nothing prevents you from using all three. A typical workflow might be:

1. **Discover** new skills via the VS Code extension (the marketplace search webview is the best UX)
2. **Install** them via the extension's skill detail panel (you get the visual scan report)
3. **Inspect** the installed library via the sidebar tree view
4. **Run CI checks** via `npx agent-skills status` and `npx agent-skills lock`
5. **Edit `marketplace.json` or `categorization-rules.json`** by hand when you want to tune behavior

All five operations read and write the same files. There's no daemon, no background sync, no cache invalidation worry — the on-disk state is always the source of truth.

## Phase 7: semantic search and the MCP server

Phase 7 (post-v0.1) added a RAG retrieval engine that nothing in the bash CLI knows about. Here's what's different and how to opt in.

### What changed

The TypeScript stack now ships a vector index at `~/.agent-skills/index/` (a LanceDB directory) and three new ways to query it:

| Surface | Where | Best for |
| --- | --- | --- |
| `agent-skills find <query>` | TS CLI | terminal users, CI |
| **Find** webview | VS Code extension sidebar | day-to-day discovery |
| `find_skill` MCP tool | `@agent-skills/mcp-server` | letting Claude Code, Codex, Cursor, Cline call into your library directly |

The bash CLI **does not** populate or query the index. If you continue to use the bash CLI for installs, the resulting skills will not be searchable until you run `agent-skills find --reindex` once to rebuild from `skills.json`. This isn't a blocker — semantic search is purely additive — but it's worth knowing.

### One-time runtime install

Phase 7 needs three native packages that together weigh ~120 MB across platforms (`@xenova/transformers`, `onnxruntime-node`, `@lancedb/lancedb`). Shipping them in the extension `.vsix` would push it past the VS Code Marketplace's practical limit, so they're installed lazily on first use:

- **VS Code extension**: the activation hook prompts you on first run with a clear _"~120 MB one-time download"_ dialog. Decline persists; you can re-trigger from the find webview's RuntimePanel.
- **TS CLI**: the first `agent-skills find` invocation downloads the same packages into the global npm cache. No prompt — the cost is a one-time ~30 second wait.
- **MCP server**: same as the CLI. The `@agent-skills/mcp-server` package depends on `@agent-skills/rag` directly, which pulls the native deps when the host agent first spawns the server via `npx -y @agent-skills/mcp-server`.

### Embedding tier upgrades

The default embedding model is `all-MiniLM-L6-v2` (22 MB, 384-dim, runs offline). If you want better quality, drop one of these env vars (CLI/MCP) or set them via **Agent Skills: Set API Keys** in the extension:

| Variable | Effect | Cost |
| --- | --- | --- |
| `OPENAI_API_KEY` | upgrades to `text-embedding-3-small` (1536-dim) | ~$0.01 to index 500 skills |
| `VOYAGE_API_KEY` | upgrades to `voyage-3` (1024-dim, Anthropic's recommended partner) | similar |

Switching tiers requires a manual reindex (`agent-skills find --reindex` or the **Rebuild index** button in the find webview) because the existing vectors are in the old model's coordinate space and can't be mixed.

### Setting up the MCP server

If you want **Claude Code**, **Codex**, **Cursor**, **Cline**, **Gemini CLI**, or any other MCP-capable agent to discover skills semantically, add the MCP server to that agent's config. The full per-agent setup instructions live in [packages/mcp-server/README.md](../packages/mcp-server/README.md). Quick example for Claude Code:

```jsonc
// .claude/config.json
{
  "mcpServers": {
    "agent-skills": {
      "command": "npx",
      "args": ["-y", "@agent-skills/mcp-server"]
    }
  }
}
```

After reload, Claude Code sees `find_skill` in its tool list and calls it automatically when relevant. The same JSON shape works for Cline (`cline_mcp_settings.json`) and most other stdio MCP hosts. Codex CLI uses TOML and Cursor exposes a settings UI — see the MCP README for the exact syntax per agent.

## When the bash CLI will be removed

There are no plans to remove the bash CLI in the foreseeable future. It serves as a:

- **Reference implementation** that's easy to read end-to-end
- **Fallback** for environments where Node.js isn't installed
- **Audit target** for the security pipeline (the bash version is the canonical specification of what each stage does)

It will continue to receive bug fixes for parity with the TypeScript stack but won't get new features after v0.1.0 of the extension. The TypeScript stack is where active development will land going forward.

## Questions?

Open an issue at [github.com/jakesterns/agent-skills/issues](https://github.com/jakesterns/agent-skills/issues) and tag it with `migration`.
