# Contributing to agent-skills

Thank you for your interest in contributing to agent-skills. This document outlines the conventions, processes, and standards that keep this repository consistent and professional.

## Table of Contents

- [Getting Started](#getting-started)
- [Repository Structure](#repository-structure)
- [Adding a New Skill](#adding-a-new-skill)
- [Adding a New Category](#adding-a-new-category)
- [Adding a Provider Adaptation](#adding-a-provider-adaptation)
- [Adding a Reference Document](#adding-a-reference-document)
- [Frontmatter Schema](#frontmatter-schema)
- [Naming Conventions](#naming-conventions)
- [Pull Request Process](#pull-request-process)
- [Versioning](#versioning)

## Getting Started

1. Fork the repository
2. Create a feature branch from `main`: `git checkout -b feat-your-feature`
3. Make your changes following the conventions below
4. Run `scripts/validate-manifest.sh` to verify consistency
5. Submit a pull request

## Repository Structure

```
agent-skills/
├── skills/          # Executable agent skills (verb-oriented)
├── references/      # Non-executable context documents (noun-oriented)
├── providers/       # Integration guides per platform
├── scripts/         # Repo maintenance tooling
└── skills.json      # Machine-readable skill registry
```

## Adding a New Skill

1. Identify the appropriate category under `skills/`. If none fits, see [Adding a New Category](#adding-a-new-category).
2. Create a directory using the skill's kebab-case name:
   ```
   skills/<category>/<skill-name>/skill.md
   ```
3. Every skill directory **must** contain exactly one `skill.md` file.
4. Include the full [frontmatter schema](#frontmatter-schema) at the top of `skill.md`.
5. Add the skill entry to `skills.json`.
6. Update the category's `README.md` to include the new skill.

### Skill Content Guidelines

- Write clear, imperative instructions that any compliant agent can execute.
- Keep the skill focused on a single, well-defined action.
- Use markdown headers to organize sections (e.g., `## Inputs`, `## Steps`, `## Output`).
- Avoid provider-specific syntax in the base `skill.md` — use [provider adaptations](#adding-a-provider-adaptation) for that.

## Adding a New Category

A new category requires **at least two skills** to justify its existence. Single skills should go in the closest existing category.

1. Create a directory under `skills/` using a kebab-case name.
2. Add a `README.md` that describes the category's purpose and lists its skills.
3. Update `skills/README.md` to include the new category.

### Existing Categories

| Category | Purpose |
|---|---|
| `code-quality` | Review, linting, simplification, refactoring |
| `git-workflow` | Commits, pull requests, changelogs, branching |
| `testing` | Unit tests, coverage, test generation |
| `documentation` | Docstrings, API docs, README generation |
| `devops` | Docker, CI/CD, deployment, infrastructure |

## Adding a Provider Adaptation

Provider adaptations modify a skill's behavior for a specific platform. They are **optional** — only create one when the base `skill.md` cannot work as-is for a given provider.

1. Create a `providers/` subdirectory inside the skill directory (if it doesn't exist).
2. Add a file named `<provider-name>.md` (e.g., `claude-code.md`, `copilot.md`).
3. Update the `provider_adaptations` array in the skill's `skills.json` entry.

### Supported Provider Names

| Provider | File Name |
|---|---|
| Claude Code | `claude-code.md` |
| Codex | `codex.md` |
| GitHub Copilot | `copilot.md` |
| OpenClaw | `openclaw.md` |
| Hermes Agent | `hermes-agent.md` |

## Adding a Reference Document

Reference documents provide context (coding standards, patterns, guides) but are not executed as skills.

1. Place the document under the appropriate subdirectory in `references/`.
2. Use a descriptive, kebab-case filename (e.g., `typescript.md`, `rest-api-design.md`).
3. Update the relevant `references/` `README.md`.

## Frontmatter Schema

Every `skill.md` must begin with this YAML frontmatter:

```yaml
---
name: skill-name               # kebab-case, matches directory name
display_name: Skill Name        # human-readable title
description: >-                 # one-line description of what the skill does
  Brief description of the skill's purpose and behavior.
category: category-name         # must match parent directory name
version: 1.0.0                  # semver, tracks individual skill evolution
tags:                           # searchable keywords
  - tag1
  - tag2
providers:                      # platforms this skill supports out of the box
  - claude-code
  - codex
  - copilot
  - openclaw
  - hermes-agent
author: agent-skills contributors
---
```

### Field Requirements

| Field | Required | Description |
|---|---|---|
| `name` | Yes | Kebab-case identifier, must match directory name |
| `display_name` | Yes | Human-readable title |
| `description` | Yes | One-line summary of the skill |
| `category` | Yes | Parent category directory name |
| `version` | Yes | Semver version of this specific skill |
| `tags` | Yes | At least one searchable keyword |
| `providers` | Yes | At least one supported provider |
| `author` | No | Defaults to "agent-skills contributors" |

## Naming Conventions

- **Directories and files**: `kebab-case` (e.g., `code-review`, `rest-api-design.md`)
- **Skill names**: Verb-oriented (e.g., `code-review`, `lint-fix`, `generate-tests`)
- **Reference names**: Noun-oriented (e.g., `typescript`, `rest-api-design`)
- **Category names**: Hyphenated compound nouns (e.g., `code-quality`, `git-workflow`)
- **Branch names**: `feat-*`, `fix-*`, `docs-*` prefixes

## Installing Skills from Marketplaces

The `scripts/install-skill.sh` CLI automates skill installation from external sources like [SkillsMP](https://skillsmp.com). The full pipeline handles search, security scanning, format translation, installation, and provider linking.

### Prerequisites

- `bash` (4.0+), `jq`, `curl`, `git`, `grep`
- A `SKILLSMP_API_KEY` environment variable for marketplace search

### Quick Start

```bash
# Search for a skill
./scripts/install-skill.sh search "docker optimization"

# Install from search results
./scripts/install-skill.sh install 3 --category=devops

# Paste a plugin command from SkillsMP
./scripts/install-skill.sh install \
  --plugin "my-skill@some-marketplace" --category=devops

# Or paste the full Claude Code command directly
./scripts/install-skill.sh install \
  --plugin "claude plugin install my-skill@some-marketplace" \
  --category=devops

# Auto-detect plugin format (name@marketplace)
./scripts/install-skill.sh install my-skill@some-marketplace --category=devops

# Install from a GitHub URL
./scripts/install-skill.sh install \
  --github https://github.com/user/repo/tree/main/skills/my-skill \
  --category=devops --ref=v1.0.0
```

### Security Scanning

Every installation is gated behind a security scan that checks:

- **Frontmatter validation** — YAML structure, allowed keys, field constraints
- **Content patterns** — data exfiltration, prompt injection, encoded payloads, privilege escalation
- **Script inspection** — any `scripts/` directory requires mandatory manual review
- **Provenance** — GitHub repo existence, star count, maintenance status

Scan results are: **PASS** (auto-proceeds), **WARN** (requires `--force`), or **FAIL** (blocked).

### Installed Skill Provenance

Marketplace-installed skills include a `source` block in `skills.json` for tracking:

```json
{
  "source": {
    "marketplace": "skillsmp",
    "repo": "https://github.com/user/repo",
    "ref": "v1.2.0",
    "original_path": "skills/my-skill/SKILL.md",
    "installed_at": "2026-04-05",
    "scan_result": "pass"
  }
}
```

### Managing Marketplace Skills

```bash
# List marketplace skills
./scripts/install-skill.sh list --marketplace

# Update a skill to latest
./scripts/install-skill.sh update my-skill

# Update all marketplace skills
./scripts/install-skill.sh update --all

# Remove a marketplace skill
./scripts/install-skill.sh uninstall my-skill
```

See `./scripts/install-skill.sh help` for the full CLI reference.

### Skillfile — Declarative Skill Management

The `Skillfile` at the repo root is a version-controlled manifest of all external skills **and** references. It works like a `package.json` for an agent skill set — anyone who clones the repo can reproduce the exact environment with one command.

**How it works:**

1. When you install a skill or reference, it's automatically recorded in the Skillfile
2. Commit the Skillfile to track your skill set in version control
3. On a new machine or for a teammate, run `restore` to install everything
4. Already-installed entries are detected and skipped on re-runs
5. Failed entries are tracked in `.skillfile-state.json` and shown as `[FAIL]` in status

```bash
# Show all entries with status markers
./scripts/install-skill.sh status

# Install everything pending
./scripts/install-skill.sh restore

# Retry previously failed entries
./scripts/install-skill.sh restore --retry-failed

# Preview without installing
./scripts/install-skill.sh restore --dry-run

# Pin exact versions (commit SHAs) to Skillfile.lock
./scripts/install-skill.sh lock

# Reproduce exact versions on another machine
./scripts/install-skill.sh restore --locked
```

**Skillfile format** — one entry per line:

```bash
# Skills (default — type prefix optional)
# source | --category=<cat> [--subcategory=<sub>] [--providers=<list>] [--ref=<tag>]
docker-optimize@skillsmp | --category=devops --ref=v1.2.0
https://github.com/user/py-review | --category=code-quality
react-component@skillsmp | --category=frontend --subcategory=react

# References (require "reference:" prefix)
# reference: source | --topic=<topic> [--subtopic=<sub>] [--name=<file>]
reference: https://raw.githubusercontent.com/acme/styles/main/ts.md | --topic=coding-standards --subtopic=typescript
```

### Status Markers

Running `status` shows each entry with a marker:

- **`[OK]`** — Registered in `skills.json` AND files exist on disk
- **`[PEND]`** — Listed in Skillfile but not yet installed
- **`[FAIL]`** — Previous restore attempt failed (see `.skillfile-state.json`)
- **`[DRIFT]`** — Registered but install path is missing from disk

### Auto-Categorization

Skills are automatically placed in nested subdirectories based on keyword scoring:

```bash
# Default behavior — scans content and picks the best subcategory
./scripts/install-skill.sh install <url> --category=code-quality

# See the score table for any source
./scripts/install-skill.sh install <url> --category=code-quality --explain-category

# Override with explicit subcategory
./scripts/install-skill.sh install <url> --category=code-quality --subcategory=rust

# Opt out — install flat at the category root
./scripts/install-skill.sh install <url> --category=code-quality --no-auto-subcategory
```

The scoring algorithm is **deterministic and explainable** — no LLM calls. It scores each subcategory by counting keyword matches in the skill's frontmatter tags (weight 5), name (weight 3), description (weight 2), and body (weight 1). The top-scoring subcategory wins if it beats the second by at least 2 points; otherwise the install is flat.

Edit [scripts/categorization-rules.json](../scripts/categorization-rules.json) to add new subcategories or refine keywords. The rules file is versioned and diffable.

### Skillfile.lock

`Skillfile.lock` pins exact commit SHAs for reproducibility:

```text
# LOCK_VERSION: 2
# FORMAT (skill):     skill     | name | source_repo | ref | sha | scan | date | category | subcategory | install_path
# FORMAT (reference): reference | name | source_url  | ref | sha | -    | date | topic    | subtopic    | install_path

skill | code-review | local | - | - | - | - | code-quality | - | skills/code-quality/code-review/
```

Always regenerate the lock file (`lock`) before tagging a release.

### Claude Code Plugin Marketplace

This repo is also a native Claude Code plugin marketplace. After adding or modifying skills, run:

```bash
./scripts/sync-plugins.sh
```

This regenerates the `plugins/` directory and `.claude-plugin/marketplace.json` so Claude Code users can discover and install skills via:

```bash
/plugin marketplace add jakesterns/agent-skills
/plugin install code-review@agent-skills-hub
```

Always run `sync-plugins.sh` before tagging a release to ensure the plugin marketplace is current.

## Pull Request Process

1. Ensure your changes follow all conventions in this document.
2. Run `scripts/validate-manifest.sh` — it must pass with no errors.
3. Update `CHANGELOG.md` under the `[Unreleased]` section.
4. Keep PRs focused: one skill or one category per PR when possible.
5. Provide a clear description of what was added or changed.

## Versioning

This project uses two layers of versioning:

### Repository Versioning (Git Tags)

- Follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
- **Major**: Breaking changes to existing skill behavior or frontmatter schema
- **Minor**: New skills, categories, or provider adaptations
- **Patch**: Typo fixes, documentation improvements, non-behavioral changes

### Skill Versioning (Frontmatter)

- Each skill tracks its own version independently in frontmatter
- Skill versions follow semver relative to that skill's behavior
- The `CHANGELOG.md` documents which skills changed in each release
