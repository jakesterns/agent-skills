# @agent-skills/mcp-server

MCP stdio server that exposes your local Agent Skills library to **any MCP-capable agent**: Claude Code, Codex CLI, Cursor, Cline, Gemini CLI, Antigravity, and any future entrant.

The server wraps the Phase 7 RAG retrieval engine and exposes one tool — **`find_skill`** — that lets the host agent semantically search your installed skills and references by embedding the user's task description.

## Why this matters

The `find_skill` tool turns the global library into something every agent can actually use:

- **Without this server**, your skills are searchable only via the VS Code extension or the `agent-skills` CLI binary. Other agents (Cursor, Cline, etc.) can't reach into the library.
- **With this server**, any MCP-capable agent gets cross-vendor skill discovery for free. The agent embeds the user's task, the server returns the top-k semantically matching skills, and the agent decides which one to apply.
- **No per-vendor integration code.** One MCP server, every agent.

## Prerequisites

1. **Node.js 18+** on your PATH.
2. **Agent Skills library** at `~/.agent-skills/` (or wherever `AGENT_SKILLS_HOME` points). This is the same library managed by the `agent-skills` CLI and the VS Code extension — they all share state.
3. **RAG runtime initialized.** If you've never used Phase 7 features before, run this once to install the native runtime and build the index:

   ```bash
   npx agent-skills find --reindex "warmup"
   ```

   The first run downloads `~120 MB` of embedding model + LanceDB native binary into `~/.agent-skills/index/`. Subsequent invocations (and the MCP server itself) reuse the same index.

## Installation

The MCP server is published to npm. There's no need to clone, install globally, or build anything — agents spawn it via `npx -y @agent-skills/mcp-server` and npm handles the rest.

If you prefer to install it globally (faster cold-start because npm doesn't need to fetch on each spawn):

```bash
npm install -g @agent-skills/mcp-server
```

## Setup per agent

### Claude Code

Add to `.claude/config.json` in your project (or `~/.claude/config.json` for global):

```jsonc
{
  "mcpServers": {
    "agent-skills": {
      "command": "npx",
      "args": ["-y", "@agent-skills/mcp-server"]
    }
  }
}
```

Reload Claude Code. The next time you ask Claude to do something, it will see `find_skill` in its tool list and call it automatically when relevant.

### Codex CLI / OpenAI Codex

Add to `~/.codex/config.toml`:

```toml
[[mcp_servers]]
name = "agent-skills"
command = "npx"
args = ["-y", "@agent-skills/mcp-server"]
```

### Cursor

Cursor's MCP support lives under **Settings → MCP**. Add a new server with:

- **Name:** `agent-skills`
- **Command:** `npx`
- **Args:** `-y @agent-skills/mcp-server`

### Cline

Cline reads `cline_mcp_settings.json` from its extension storage. Add an entry:

```jsonc
{
  "mcpServers": {
    "agent-skills": {
      "command": "npx",
      "args": ["-y", "@agent-skills/mcp-server"],
      "disabled": false
    }
  }
}
```

### Gemini CLI

Gemini CLI's MCP config lives at `~/.gemini/mcp.json`:

```jsonc
{
  "servers": {
    "agent-skills": {
      "command": "npx",
      "args": ["-y", "@agent-skills/mcp-server"]
    }
  }
}
```

### Generic stdio MCP host

Any MCP host that supports stdio transport can spawn the server with:

```bash
npx -y @agent-skills/mcp-server
```

Then send JSON-RPC over stdin/stdout per the MCP spec.

## Tool reference

### `find_skill(query, limit?, type?)`

Semantic search over the local skill library.

**Parameters:**

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `query` | string | yes | Natural-language description of the task |
| `limit` | int 1-50 | no | Max results to return (default 10) |
| `type` | `"skill"` \| `"reference"` \| `"any"` | no | Filter by record type (default `"any"`) |

**Returns:** A markdown-formatted list of ranked results with name, score, install path, category, and an excerpt of the matched chunk.

**Example call** (the host agent constructs this automatically):

```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "find_skill",
    "arguments": {
      "query": "review my typescript pull request for security issues",
      "limit": 5,
      "type": "skill"
    }
  }
}
```

**Example response:**

```text
Found 3 matching skill(s):

## 1. code-review (skill) — 87% match
- **Path:** `skills/code-quality/code-review/typescript/`
- **Category:** `code-quality/typescript`

> Reviews code changes for quality, correctness, style, and potential issues. Provides actionable feedback with specific file and line references...

## 2. security-audit (skill) — 71% match
- **Path:** `skills/security/owasp/security-audit/`
- **Category:** `security/owasp`

> Audits code against OWASP Top 10 vulnerabilities. Checks for injection risks, broken authentication...
```

## Environment variables

The MCP server reads the same env vars as the rest of the Agent Skills toolchain. None are required, but each one upgrades the experience:

| Variable | Effect |
| --- | --- |
| `AGENT_SKILLS_HOME` | Override the library root (default: `~/.agent-skills/`) |
| `OPENAI_API_KEY` | Upgrade embeddings to `text-embedding-3-small` (1536-dim) |
| `VOYAGE_API_KEY` | Upgrade embeddings to `voyage-3` (1024-dim, Anthropic's recommended embedding partner) |

If you set one of the cloud keys, **regenerate the index** with `agent-skills find --reindex` so the existing embeddings get rebuilt in the new model's vector space. Mixing dimensions in the same index is not supported.

## Troubleshooting

**`find_skill failed: vector store dimensionality mismatch`**

You changed embedding tiers (e.g. added `OPENAI_API_KEY`) but the existing index is in the old model's vector space. Run `agent-skills find --reindex` once to rebuild.

**`find_skill failed: ENOENT: no such file or directory`**

The library at `~/.agent-skills/` doesn't exist or is missing the index. Run `agent-skills find --reindex` to bootstrap, or `agent-skills install ...` to add your first skill.

**`No skills matched the query "..."`**

Either your library is small and the query is far from any installed skill, or the index is empty. Check `agent-skills list` to confirm what's installed, then try a more general query.

**The host agent isn't calling `find_skill`**

The agent decides which tools to call based on its system prompt and the tool descriptions. If it's not picking up `find_skill`, you can prompt it explicitly: *"Use the agent-skills MCP server to find a skill for X."*

## Source

The full retrieval engine, install pipeline, and CLI live at [github.com/jakesterns/agent-skills](https://github.com/jakesterns/agent-skills).

## License

MIT
