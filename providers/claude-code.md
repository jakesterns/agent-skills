# Claude Code Integration Guide

How to consume agent-skills from [Claude Code](https://claude.ai/claude-code), Anthropic's CLI agent.

## Setup

### Option 1: Git Submodule (Recommended)

Add agent-skills as a submodule pinned to a release tag:

```bash
git submodule add https://github.com/jakesterns/agent-skills.git .agent-skills
cd .agent-skills
git checkout v0.1.0
cd ..
git add .agent-skills .gitmodules
git commit -m "Add agent-skills submodule at v0.1.0"
```

### Option 2: Clone to a Shared Location

Clone once on your machine and reference it across projects:

```bash
git clone https://github.com/jakesterns/agent-skills.git ~/.agent-skills
cd ~/.agent-skills
git checkout v0.1.0
```

### Option 3: Raw URL Reference

Reference individual skill files directly in your Claude Code configuration:

```
https://raw.githubusercontent.com/jakesterns/agent-skills/v0.1.0/skills/code-quality/code-review/skill.md
```

## Configuration

### CLAUDE.md Integration

Reference agent-skills in your project's `CLAUDE.md` to make skills available as context:

```markdown
## Skills

This project uses shared agent skills from `.agent-skills/`.
When performing code reviews, follow the instructions in `.agent-skills/skills/code-quality/code-review/skill.md`.
For Claude Code-specific behavior, also load `.agent-skills/skills/code-quality/code-review/providers/claude-code.md`.
```

### Custom Slash Commands

You can wire agent-skills into Claude Code's custom slash commands via `.claude/commands/`:

```markdown
<!-- .claude/commands/review.md -->
Review the current changes using the code review skill.

Load and follow the instructions in:
1. .agent-skills/skills/code-quality/code-review/skill.md (base skill)
2. .agent-skills/skills/code-quality/code-review/providers/claude-code.md (provider adaptation)

Apply these instructions to: `git diff main...HEAD`
```

## Marketplace Installation

Install skills from [SkillsMP](https://skillsmp.com) or any GitHub-hosted skill repo with automated security scanning, format translation, and Claude Code provider adaptation generation:

```bash
# Search and install
./scripts/install-skill.sh search "code refactoring"
./scripts/install-skill.sh install 3 --category=code-quality

# Install for Claude Code only
./scripts/install-skill.sh install 3 --category=code-quality --providers=claude-code

# Install from a direct GitHub URL
./scripts/install-skill.sh install \
  --github https://github.com/user/repo/tree/main/skills/my-skill \
  --category=code-quality --ref=v1.0.0
```

You can also paste a plugin command directly from SkillsMP:

```bash
./scripts/install-skill.sh install \
  --plugin "my-skill@some-marketplace" --category=code-quality
```

The installer creates the skill directory, transforms SKILL.md to the repo format, registers it in `skills.json`, and generates a Claude Code provider adaptation stub at `providers/claude-code.md` ready for customization.

### Native Plugin Marketplace

This repo is registered as a Claude Code plugin marketplace. You can browse and install skills directly in Claude Code without the CLI:

```bash
# Add this repo as a marketplace (one-time setup)
/plugin marketplace add jakesterns/agent-skills

# Browse and install skills
/plugin install code-review@agent-skills-hub
```

See [CONTRIBUTING.md](../CONTRIBUTING.md#installing-skills-from-marketplaces) for the full CLI reference.

## Updating

To update to a new release:

```bash
cd .agent-skills
git fetch --tags
git checkout v0.2.0
cd ..
git add .agent-skills
git commit -m "Update agent-skills to v0.2.0"
```

## Provider Adaptations

When a skill has a Claude Code-specific adaptation at `providers/claude-code.md`, load it alongside the base `skill.md`. The adaptation extends the base skill with Claude Code tool usage patterns and IDE integration details.

## Discovering Skills

Use the `skills.json` manifest to programmatically discover available skills:

```bash
# List all skill names
cat .agent-skills/skills.json | jq '.skills[].name'

# Find skills by tag
cat .agent-skills/skills.json | jq '.skills[] | select(.tags[] == "review")'

# Find skills with Claude Code adaptations
cat .agent-skills/skills.json | jq '.skills[] | select(.provider_adaptations[] == "claude-code")'
```
