# Agent Skills — Development Guide

This is the agent-skills monorepo. It contains:

- `packages/core/` — Install pipeline, security scanner, marketplace adapters, manifest management
- `packages/cli/` — TypeScript CLI (`npx agent-skills`)
- `packages/rag/` — RAG semantic search with LanceDB and 16 embedding backends
- `packages/mcp-server/` — MCP stdio server exposing `find_skill` to any MCP-capable agent
- `extension/` — VS Code extension with 6 React webviews

## Build

```bash
npm install
npm run build --workspaces
```

## Test CLI

```bash
AGENT_SKILLS_HOME="$(pwd)" node packages/cli/dist/index.js help
```

## MCP Server

The MCP server is configured globally at `~/.claude/settings.json`. It exposes a `find_skill(query)` tool that searches the installed skill library.

## Key files

- `skills.json` — Skill manifest (installed skills registry)
- `Skillfile` — Declarative skill dependencies (like package.json for skills)
- `marketplace.json` — Adapter config, scan rules, install defaults
- `scripts/official-vendors.json` — 520 vendor orgs for catalog crawling
- `scripts/filter-dimensions.json` — Tool/role/topic keyword rules
- `extension/data/catalog.json` — Pre-built catalog of 2,499 official vendor skills
