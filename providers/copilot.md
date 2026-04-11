# GitHub Copilot Integration Guide

How to consume agent-skills from [GitHub Copilot](https://github.com/features/copilot).

> **Status**: Planned — this guide will be expanded as Copilot integration patterns are established.

## Setup

### Option 1: Git Submodule

```bash
git submodule add https://github.com/jakesterns/agent-skills.git .agent-skills
cd .agent-skills && git checkout v0.1.0 && cd ..
```

### Option 2: Raw URL Reference

Reference individual skill files directly:

```
https://raw.githubusercontent.com/jakesterns/agent-skills/v0.1.0/skills/code-quality/code-review/skill.md
```

## Marketplace Installation

Install skills from [SkillsMP](https://skillsmp.com) or GitHub with automated security scanning and Copilot provider linking:

```bash
./scripts/install-skill.sh search "code refactoring"
./scripts/install-skill.sh install 3 --category=code-quality --providers=copilot
```

The installer auto-generates a GitHub Copilot provider adaptation stub ready for customization. See [CONTRIBUTING.md](../CONTRIBUTING.md#installing-skills-from-marketplaces) for the full CLI reference.

## Configuration

*Configuration details will be added as Copilot custom instructions and extensibility patterns are finalized.*

## Provider Adaptations

When a skill has a Copilot-specific adaptation at `providers/copilot.md`, load it alongside the base `skill.md` for platform-optimized behavior.
