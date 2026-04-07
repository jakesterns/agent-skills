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
- Skillfile declarative skill management
  - `Skillfile` at repo root tracks all external skills for version control
  - `Skillfile.lock` pins exact commit SHAs for reproducible environments
  - `restore` command installs all skills from Skillfile on new machines
  - `restore --locked` reproduces exact pinned versions
  - `lock` command generates/updates Skillfile.lock from current state
  - `status` command diffs Skillfile against installed skills
  - Auto-records to Skillfile on install; auto-removes on uninstall
- Skillfile v2 — mass install with auto-categorization
  - Skillfile now supports both skills AND reference markdown documents
    via the `reference:` line prefix
  - Auto-categorization engine scans skill content (tags, name, description,
    body) and places skills in nested subdirectories
    (e.g., `skills/code-quality/code-review/typescript/`)
  - `scripts/categorization-rules.json` — versioned, deterministic rules
    database with weighted keyword scoring
  - `scripts/lib/categorize.sh` — scoring algorithm with explainable decisions
  - `scripts/lib/references.sh` — full reference installation pipeline
    (fetch, scan, install, register) with sha256 provenance
  - New install flags: `--subcategory`, `--no-auto-subcategory`, `--explain-category`
  - New commands: `install-reference`, `uninstall-reference`
  - New restore flag: `--retry-failed`
  - Status renderer with `[OK]` / `[PEND]` / `[FAIL]` / `[DRIFT]` markers
  - `.skillfile-state.json` — per-machine failure cache (gitignored)
  - `Skillfile.lock` v2 format with type prefix and `subcategory` + `install_path` columns
  - Backwards compatible: v1 lockfiles and flat installs continue to work
  - `skills.json` schema gains `subcategory`, `install_path` per skill;
    new top-level `references[]` array
- `.gitignore` for state file and OS junk
