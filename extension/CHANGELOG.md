# Changelog

All notable changes to the Agent Skills VS Code extension are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] — Phase 7: RAG-powered semantic discovery

### Phase 7 additions

#### Semantic search

- New `Agent Skills: Find (Semantic Search)` command opens a React webview for natural-language skill discovery
- Find webview shows ranked results with cosine similarity scores, matched chunk excerpts, "open skill.md" and "copy path" actions
- Results refresh automatically when new skills are installed via the install pipeline (Stage 8b indexing hook)
- The "Find" button appears in the Installed tree view's nav bar so users can launch search directly from the sidebar

#### Native runtime installer

- On-demand installation of `@xenova/transformers` and `@lancedb/lancedb` into the extension's `globalStorageUri/rag-runtime/` directory (~120 MB, one-time)
- Prompt-based opt-in flow: users see a clear disclaimer about the download size and can decline (persisted via globalState)
- The bundled extension `.vsix` stays at ~350 KB because the native runtime isn't shipped — it's installed lazily on first use
- `Module._initPaths()` patching adds the runtime to NODE_PATH so existing dynamic imports in `@agent-skills/rag` resolve transparently

#### Activation bootstrap

- Idempotent activation hook detects an empty index and prompts the user to authorize a bulk reindex
- Two separate decline flags so users can opt out of either the runtime install or the bootstrap independently
- Reindex runs inside a `withProgress` notification with the current item count visible

#### Layered embedding tiers

- Default tier: `all-MiniLM-L6-v2` (22 MB local model, 384-dim, runs offline via `@xenova/transformers`)
- Optional cloud upgrades via VS Code SecretStorage: `OPENAI_API_KEY` → `text-embedding-3-small` (1536-dim) or `VOYAGE_API_KEY` → `voyage-3` (1024-dim)
- Tier resolution happens automatically — drop a key in the existing **Set API Keys** flow to upgrade

#### Index lifecycle integration

- Skills get indexed automatically on install via the new Stage 8b hook in `@agent-skills/core`'s `runInstallPipeline`
- Indexing failures are non-fatal — they log a warning via `onProgress` but never block the install
- Uninstalls remove the skill's chunks from the index in the same atomic operation that removes them from `skills.json`

#### Phase 7 configuration

- `LibraryPaths` gains an `indexDir` slot, always derived as `<libraryRoot>/index/`
- New optional `rag` block in `marketplace.json` for tuning chunk size, overlap, min score, and default model

### Phase 7 known limitations

- The MCP server is a separate package (`@agent-skills/mcp-server`) that needs to be added to each agent's MCP config manually. See [the MCP server README](https://github.com/jakesterns/agent-skills/tree/main/packages/mcp-server) for setup snippets.
- Switching embedding tiers (e.g. adding `OPENAI_API_KEY` after the index already has local-model vectors) requires a manual reindex via the find webview's "Rebuild index" button. The dimensionality mismatch is detected on the next search and the user is prompted to fix it.

## [0.1.0] — Initial release (Phase 4)

### Phase 4 additions

#### Marketplace integration

- Multi-marketplace search across SkillsMP, Vercel skills.sh, Anthropic Official, and GitHub topic search
- Parallel adapter execution with per-adapter status reporting
- Deduplication by source repo URL with trust-tier ranking (vendor-official → verified → aggregator → community)
- Background refresh on activation, cached for 60 minutes by default

#### User interface

- Activity bar entry with two sidebar tree views: **Marketplace** (browse) and **Installed** (manage)
- Marketplace search webview (React) with adapter status pills, result cards, click-to-filter
- Skill detail webview (React) with embedded scan report, install form, real-time progress bar
- Scan report webview (React) for read-only inspection of unfamiliar skills
- All webviews respect VS Code theme tokens (light/dark/high-contrast)

#### Security pipeline

- 6-stage install pipeline: fetch → scan → provenance → transform → categorize → install → link
- Frontmatter validation against the Agent Skills spec
- 50+ pattern security scans across exfiltration, prompt injection, encoded payloads, privilege escalation, config tampering, secret access, and unauthorized package installation
- GitHub provenance check: stars, last push, license
- Block / warn / pass verdicts with overrideable warnings

#### Auto-categorization

- Deterministic keyword scoring engine places skills into nested subcategories
- Editable rules in `scripts/categorization-rules.json`
- "Explain categorization" mode shows the full score table

#### Skillfile manifest

- Declarative `Skillfile` at the library root, auto-updated on every install
- `Skillfile.lock` v2 format pins commit SHAs for reproducibility
- `restore` command installs every entry from the Skillfile in sequence
- Status report with `[OK]` / `[PEND]` / `[FAIL]` / `[DRIFT]` markers

#### Provider linking

- Auto-generated provider adaptation stubs for Claude Code, Codex, GitHub Copilot, OpenClaw, and Hermes Agent
- Customizable per-provider via `providers/<provider>.md` files inside each skill directory

#### Credentials

- Native VS Code SecretStorage integration (OS keychain) for `SKILLSMP_API_KEY` and `GITHUB_TOKEN`
- Quick-pick UI to set, update, or clear secrets

#### Commands

14 total command palette entries: Search Marketplace, Install from URL, Install from Plugin Command, Scan Skill (Without Installing), Restore from Skillfile, Lock Skillfile, Show Status, Uninstall Skill, Open Library Folder, Refresh Marketplaces, Set API Keys, plus tree-view-only refresh and detail commands.

#### Phase 4 configuration

- `agentSkills.libraryRoot` — override library location
- `agentSkills.enabledMarketplaces` — which adapters to query
- `agentSkills.backgroundRefresh` / `agentSkills.backgroundRefreshTtlMinutes` — startup refresh behavior

### Phase 4 known limitations

- Skillfile editor webview is not included in this release (visual drag-and-drop reordering of Skillfile entries). Use the CLI companion or edit `Skillfile` directly. Planned for v0.2.
- Settings webview not included; use VS Code's native settings UI.
