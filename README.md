# agent-skills

Universal skills, prompts, and markdown resources for AI coding agents — designed to work across providers and tools.

## Overview

A centralized, version-controlled collection of reusable agent skills and reference documents shared across AI coding agent platforms. Skills are provider-agnostic by default with optional platform-specific adaptations.

### Four ways to use this

| | Description | Best for |
| --- | --- | --- |
| 🧩 **[VS Code extension](extension/)** | Browse, scan, install, **semantically search**, get workspace recommendations, monitor bridge health, and inspect Skill Doctor insights inside VS Code | Day-to-day discovery, installation, and library management |
| ⚡ **[TypeScript CLI](packages/cli/)** | `npx agent-skills` binary that wraps the same install pipeline | CI, scripting, automation |
| 🔌 **[MCP server](packages/mcp-server/)** | Cross-vendor `find_skill` tool for Claude Code, Codex, Cursor, Cline, and any MCP host | Letting external agents discover skills semantically |
| 🐚 **[Bash CLI](scripts/install-skill.sh)** | Original `scripts/install-skill.sh` reference implementation | Minimal environments, audit/reference |

All four read and write the same `~/.agent-skills/skills.json` manifest. Mix and match freely. See the [migration guide](docs/migration-bash-to-typescript.md) for details on switching between them.

### Semantic skill discovery (Phase 7)

Once your library grows past a few dozen skills, finding the right one for a task becomes a problem. Phase 7 ships a RAG-powered retrieval system that solves this:

- **CLI**: `agent-skills find "review my typescript pull request"` returns ranked, semantically matching skills in milliseconds
- **VS Code extension**: open the **Find** panel from the Installed view's nav bar
- **MCP server**: any MCP-capable agent (Claude Code, Codex, Cursor, Cline) can call `find_skill` directly via stdio

Embeddings run **entirely on your machine** with `all-MiniLM-L6-v2` (22 MB local model) by default. Power users can drop an `OPENAI_API_KEY` or `VOYAGE_API_KEY` into the SecretStorage backend for higher-quality cloud embeddings (~$0.01 to index 500 skills).

The local index lives at `~/.agent-skills/index/` and is auto-updated on every install. See the [MCP server README](packages/mcp-server/README.md) for cross-vendor setup snippets.

### Supported Providers

| Provider | Integration Guide | Status |
| --- | --- | --- |
| [Claude Code](providers/claude-code.md) | Anthropic's CLI agent | Active |
| [Codex](providers/codex.md) | OpenAI's coding agent | Active via MCP bridge |
| [GitHub Copilot](providers/copilot.md) | GitHub's AI pair programmer | Active for VS Code LLM/search integration |
| [OpenClaw](providers/openclaw.md) | OpenClaw agent framework | Planned guide |
| [Hermes Agent](providers/hermes-agent.md) | Hermes agent framework | Planned guide |

## Repository Structure

```text
agent-skills/
├── skills/              # Executable agent skills (verb-oriented)
│   ├── code-quality/    # Review, linting, simplification
│   ├── git-workflow/    # Commits, PRs, changelogs
│   ├── testing/         # Unit tests, coverage, test generation
│   ├── documentation/   # Docstrings, API docs
│   └── devops/          # Docker, CI/CD, deployment
├── references/          # Non-executable context documents (noun-oriented)
│   ├── coding-standards/
│   ├── testing-patterns/
│   ├── architecture/
│   └── security/
├── providers/           # Integration guides per platform
├── scripts/             # Validation and index generation
├── skills.json          # Machine-readable skill registry
├── CONTRIBUTING.md      # How to add skills and contribute
└── CHANGELOG.md         # Release history
```

### Skills vs. References

- **Skills** (`skills/`) contain instructions that an agent *executes*. They are verb-oriented: `code-review`, `lint-fix`, `generate-tests`.
- **References** (`references/`) contain knowledge that an agent *reads* for context. They are noun-oriented: `typescript`, `rest-api-design`.

### Bundled starter library

The repository now includes fourteen first-party skills and three workflow/reference documents so users can install or expose useful markdown immediately, even before adding marketplace content. Highlights include security review, dependency audit, migration planning, test strategy, test failure triage, PR descriptions, release notes, Terraform plan review, CI failure triage, Docker hardening, API documentation, repo onboarding, and skill authoring.

## Quick Start

### 1. Add to Your Project

**Git submodule** (recommended):

```bash
git submodule add https://github.com/jakesterns/agent-skills.git .agent-skills
cd .agent-skills && git checkout v0.1.0 && cd ..
git add .agent-skills .gitmodules
git commit -m "Add agent-skills submodule at v0.1.0"
```

**Clone to a shared location**:

```bash
git clone https://github.com/jakesterns/agent-skills.git ~/.agent-skills
cd ~/.agent-skills && git checkout v0.1.0
```

**Raw URL** (single file):

```text
https://raw.githubusercontent.com/jakesterns/agent-skills/v0.1.0/skills/code-quality/code-review/skill.md
```

### 2. Use a Skill

Each skill lives at `skills/<category>/<skill-name>/skill.md`. Load the file and follow its instructions. If your provider has a specific adaptation, also load the corresponding file from `providers/` inside the skill directory.

Example — code review with Claude Code:

1. Load `skills/code-quality/code-review/skill.md` (base skill)
2. Load `skills/code-quality/code-review/providers/claude-code.md` (Claude Code adaptation)
3. Apply to your target diff or files

### 3. Discover Skills Programmatically

The `skills.json` manifest provides a machine-readable registry:

```bash
# List all skills
cat .agent-skills/skills.json | jq '.skills[].name'

# Find skills by tag
cat .agent-skills/skills.json | jq '.skills[] | select(.tags[] == "review")'

# Find skills supporting a specific provider
cat .agent-skills/skills.json | jq '.skills[] | select(.providers[] == "claude-code")'
```

## Skill Format

Every `skill.md` includes YAML frontmatter for metadata and structured markdown for instructions:

```yaml
---
name: skill-name
display_name: Skill Name
description: What the skill does.
category: category-name
version: 1.0.0
tags: [tag1, tag2]
providers: [claude-code, codex, copilot, openclaw, hermes-agent]
author: agent-skills contributors
---
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full schema and conventions.

## Marketplace Integration

Install skills from [SkillsMP](https://skillsmp.com) and other sources using the built-in CLI:

```bash
# Search the marketplace
./scripts/install-skill.sh search "docker optimization"

# Install from search results
./scripts/install-skill.sh install 3 --category=devops

# Paste a plugin command directly from SkillsMP
./scripts/install-skill.sh install --plugin "my-skill@some-marketplace" --category=devops

# Install from a GitHub URL
./scripts/install-skill.sh install \
  --github https://github.com/user/repo/tree/main/skills/my-skill \
  --category=devops --ref=v1.0.0

# Manage installed skills
./scripts/install-skill.sh list --marketplace
./scripts/install-skill.sh update --all
./scripts/install-skill.sh uninstall my-skill
```

Every installation passes through a **9-stage pipeline**: resolve → fetch → security scan → provenance → transform → categorize → install → link providers → record. The security scanner validates frontmatter, checks for data exfiltration patterns, inspects scripts, and verifies GitHub provenance before any files enter the repo.

### This Repo as a Claude Code Plugin Marketplace

This repository is also a native **Claude Code plugin marketplace**. Claude Code users can browse and install skills directly:

```bash
# Add this repo as a marketplace in Claude Code
/plugin marketplace add jakesterns/agent-skills

# Install a skill as a Claude Code plugin
/plugin install code-review@agent-skills-hub
```

To keep the plugin marketplace in sync after adding new skills, run:

```bash
./scripts/sync-plugins.sh
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for full marketplace CLI documentation.

## Skillfile — Reproducible Skill Sets

The `Skillfile` tracks all external skills **and** reference documents declaratively. Commit it to version control so anyone cloning the repo can reproduce the same environment with one command.

### What it does

- **Mass install**: One file lists every skill and reference your project depends on
- **Smart status**: `[OK]` / `[PEND]` / `[FAIL]` / `[DRIFT]` markers show installation state at a glance
- **Auto-categorization**: Skills are scanned and placed in nested subdirectories based on their content (e.g., `code-quality/code-review/typescript/` vs `.../python/`)
- **Path mapping**: Every entry tracks exactly where it was installed
- **Idempotent restore**: Re-running `restore` skips already-installed entries

```bash
# Check what's declared vs installed
./scripts/install-skill.sh status

# Install everything from Skillfile
./scripts/install-skill.sh restore

# Retry previously failed entries
./scripts/install-skill.sh restore --retry-failed

# Pin exact versions to Skillfile.lock
./scripts/install-skill.sh lock

# Reproduce exact versions on another machine
./scripts/install-skill.sh restore --locked
```

### Auto-categorization

Skills are automatically placed in subcategories based on keyword matching against their tags, name, description, and content:

```bash
# Auto-categorize (default behavior)
./scripts/install-skill.sh install <url> --category=code-quality
# → installs to skills/code-quality/<name>/typescript/  (if it scores high on typescript)

# See the score table without installing
./scripts/install-skill.sh install <url> --category=code-quality --explain-category

# Override with explicit subcategory
./scripts/install-skill.sh install <url> --category=code-quality --subcategory=rust

# Disable auto-categorization (install flat)
./scripts/install-skill.sh install <url> --category=code-quality --no-auto-subcategory
```

The categorization rules live in [scripts/categorization-rules.json](scripts/categorization-rules.json) — fully versioned and editable.

### References

Reference markdown documents (style guides, standards, specs) install through a parallel pipeline:

```bash
# Install a reference
./scripts/install-skill.sh install-reference \
  https://raw.githubusercontent.com/acme/styleguide/main/ts.md \
  --topic=coding-standards --subtopic=typescript

# In the Skillfile, references use the "reference:" prefix
# reference: https://... | --topic=coding-standards --subtopic=typescript
```

Skills and references are auto-recorded in the Skillfile on install. See [CONTRIBUTING.md](CONTRIBUTING.md#skillfile--declarative-skill-management) for the full format spec.

## Versioning

This project uses **two layers of versioning**:

1. **Git tags** for repo-level releases (`v0.1.0`, `v1.0.0`) following [Semantic Versioning](https://semver.org/)
2. **Per-skill versions** in frontmatter for individual skill evolution

Pin your projects to a tagged release to ensure stability. See [CHANGELOG.md](CHANGELOG.md) for release history.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on adding skills, categories, provider adaptations, and reference documents.

## License

[MIT](LICENSE)
