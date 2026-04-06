# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial repository architecture and scaffolding
- `skills.json` manifest for programmatic skill discovery
- First skill: `code-review` (code-quality category)
- Provider integration guides for Claude Code, Codex, Copilot, OpenClaw, and Hermes Agent
- Reference document templates for coding standards
- Contributing guidelines with frontmatter schema and naming conventions
- Validation and index generation scripts
- Marketplace skill installer CLI (`scripts/install-skill.sh`)
  - SkillsMP API integration with keyword and AI semantic search
  - 6-stage pipeline: search → fetch → scan → transform → install → link
  - Security scanner with pattern-based content analysis and provenance checks
  - SKILL.md → skill.md format translation with automatic frontmatter mapping
  - Auto-generated provider adaptation stubs for all configured vendors
  - Source provenance tracking in `skills.json` for marketplace-installed skills
  - Update, uninstall, and list commands for skill lifecycle management
- `marketplace.json` configuration for marketplace API and scan settings
- Scan rules pattern database (`scripts/scan-rules/patterns.txt`)
- Claude Code plugin marketplace registration (`.claude-plugin/marketplace.json`)
  - Repo serves as a native Claude Code plugin marketplace (`agent-skills-hub`)
  - Plugin wrappers auto-generated from `skills.json` via `scripts/sync-plugins.sh`
  - Users can add via `/plugin marketplace add jakesterns/agent-skills`
- Plugin command bridge (`--plugin` flag)
  - Paste SkillsMP plugin commands directly into `install-skill.sh`
  - Auto-detects `name@marketplace` format
  - Resolves plugin sources via SkillsMP API, then routes through the full security pipeline
  - Extracts skills from Claude Code plugin directory structures
