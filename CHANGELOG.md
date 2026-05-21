# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-05-21

### Added

- **Guided Get Started panel** with first-run onboarding, starter packs, library status, agent bridge health, repair action, and workspace-aware recommendations.
- **Workspace-aware recommendations** that detect Node/TypeScript, Python, Docker, Terraform, GitHub Actions, and dbt project signals and convert them into relevant catalog searches.
- **Agent bridge health reporting** for Claude Code, Codex CLI, Gemini CLI, Cursor, Windsurf, and library-level rule files.
- **Insights & Skill Doctor** local metadata dashboard that summarizes library health, usage patterns, top local queries, recent local events, and per-skill metadata quality.
- **Local-only insights store** in VS Code global storage for marketplace searches, semantic-find searches, recommendation opens, and installs.
- **Graphical update manager** for installed skills, including safe-update application from inside VS Code.
- **Expanded bundled skill library** from one skill to fourteen physical skill markdown files across code quality, testing, git workflow, devops, and documentation.
- **New bundled reference documents** for agent workflows, skill quality review, and team Skillfile usage.
- **Claude plugin wrappers** for every bundled skill so the repository marketplace exposes the expanded skill inventory.
- **Release content validation** via `npm run validate:content` to verify bundled skills, references, Claude plugin wrappers, and first-party catalog entries.
- **Release test plan** at `docs/release-test-plan.md` covering automated gates, Extension Development Host checks, plugin marketplace checks, semantic discovery, bridge health, and packaging review.
- **Release test results** at `docs/release-test-results.md` recording the 2026-05-21 Extension Development Host pass and console review.
- **Extension activation test coverage** for provider registration, command registration, bridge configuration, GitHub token sync, background refresh behavior, and dispose wiring.

### Changed

- Extension README now documents guided onboarding, workspace recommendations, Insights & Skill Doctor, and the graphical update manager.
- Extension command list now includes `Agent Skills: Get Started` and `Agent Skills: Insights & Skill Doctor`.
- Catalog count and pipeline-stage copy now consistently report **2,513+ official and first-party skills** and the **9-stage** install pipeline.
- Claude Code bridge documentation now points at `~/.claude.json`, matching the implementation.
- Skills and references index pages now list the expanded bundled inventory.
- Root `npm test` now runs content validation first and no longer fails solely because current Vitest workspaces have no test files.
- Extension workspace now exposes `npm test --workspace extension` for VS Code activation coverage.

### Fixed

- VSIX packaging now uses a cross-platform Node wrapper so Windows produces `agent-skills-vscode-<version>.vsix` instead of a literal `${npm_package_version}` filename.

## Earlier Development Notes

### Added — Phase 7: RAG-powered semantic skill discovery

#### `packages/rag` workspace

A new TypeScript library that owns the entire retrieval engine. Layered architecture so the rest of the codebase stays agnostic about embedding backends and vector stores.

- **`types.ts`** — `EmbeddingProvider`, `ChunkInput`, `ChunkRecord`, `RagIndex`, `SearchOptions`, `SearchResult`, `ResolvedTier` interfaces
- **`chunker.ts`** — header-based markdown splitting with sentence-boundary fallback. Configurable chunk size (default 512 tokens) and overlap (default 50). Frontmatter is parsed and flattened into the first chunk so YAML metadata gets embedded alongside the body
- **`embeddings/local.ts`** — `LocalEmbeddingProvider` wrapping `@xenova/transformers` + `all-MiniLM-L6-v2` (22 MB model, 384-dim, runs in pure Node, lazy load on first use)
- **`embeddings/openai.ts`** — `OpenAiEmbeddingProvider` for `text-embedding-3-small` (1536-dim) with batched API calls and clean error mapping
- **`embeddings/voyage.ts`** — `VoyageEmbeddingProvider` for `voyage-3` (1024-dim, Anthropic's recommended embedding partner)
- **`embeddings/provider.ts`** — `resolveTier()` and `createEmbeddingProvider()` factory implementing the layered fallback (voyage → openai → local)
- **`store.ts`** — LanceDB wrapper with `openStore()`, `addRecords()` (upsert via `mergeInsert`), `removeBy()`, `search()` (cosine similarity), `dropAll()`, `count()`, dimensionality drift detection
- **`indexer.ts`** — `RagIndexImpl` orchestrator implementing the public `RagIndex` interface (`indexSkill`, `indexReference`, `removeSkill`, `removeReference`, `findSkills`, `reindexAll`, `chunkCount`, `close`)

#### `packages/core` integration (no breaking changes)

- `RagConfig` interface added to `types.ts` with optional `rag?: RagConfig` field on `MarketplacesConfigFile`
- `LibraryPaths` gains an `indexDir` field, always derived as `<libraryRoot>/index/`
- `loadMarketplaceConfig()` hydrates `DEFAULT_RAG_CONFIG` so existing config files keep working
- `OPENAI_API_KEY` and `VOYAGE_API_KEY` added to `SECRET_KEYS`
- `runInstallPipeline` accepts an optional `ragIndex?: InstallTimeIndexer` (deliberately wide interface so core never imports rag) and runs Stage 8b indexing after `linkProviders`
- Indexing failures are caught and reported via `onProgress` — they never block installs

#### `packages/cli` find command

- New `agent-skills find <query>` command with `--limit`, `--type`, `--min-score`, `--reindex` flags
- Color-coded score badges (green ≥70%, yellow ≥50%, dim otherwise)
- Lazy `getRagIndex()` factory in `ragHelper.ts` so commands that don't need retrieval (`list`, `status`, `lock`) don't pay the cold-start cost
- Install command constructs the index and passes it to the pipeline; uninstall removes the skill's chunks after success

#### `extension` Phase 7 wiring

- New `Agent Skills: Find (Semantic Search)` command opens a React webview for natural-language skill discovery
- Find webview shows ranked results with score bars, matched chunk excerpts, and one-click "open skill.md" / "copy path" actions
- New `RuntimePanel` component handles the three states: runtime not installed, index empty, ready to search
- New `ragRuntimeInstaller.ts` installs `@xenova/transformers` and `@lancedb/lancedb` into `globalStorageUri/rag-runtime/` (~120 MB, one-time, prompt-based opt-in)
- New `ragBootstrap.ts` runs at activation to detect empty index + offer bulk reindex inside a withProgress notification
- `ExtensionState` gains lazy `getRagIndex()`, `getRagIndexError()`, `resetRagIndex()`, and `onRagIndexReady` event emitter
- esbuild config marks `@xenova/transformers`, `onnxruntime-node`, `@lancedb/lancedb`, and `sharp` as externals so the bundle stays at ~600 KB
- Two independent `globalState` decline flags (`agentSkills.ragRuntime.declined`, `agentSkills.ragBootstrap.declined`) so users can opt out cleanly
- Find button added to the Installed tree view's nav bar

#### `packages/mcp-server` (NEW workspace)

- MCP stdio server published as `@agent-skills/mcp-server` with a `bin` field so any agent can spawn it via `npx -y @agent-skills/mcp-server`
- Single tool: **`find_skill(query, limit?, type?)`** — semantic search over the local library, returns markdown-formatted ranked results
- Lazy `RagIndex` initialization so server cold-start is fast and the model only loads on the first tool call
- Per-agent setup snippets in `packages/mcp-server/README.md` for Claude Code, Codex CLI, Cursor, Cline, Gemini CLI, and generic stdio hosts
- Reads the same `~/.agent-skills/` library that all the other tools share — agents can semantically search what was installed via the extension or CLI

#### Phase 7 documentation

- Extension README expanded with the "Semantic search over installed skills" feature section
- Extension CHANGELOG split into `[Unreleased]` Phase 7 entries and `[0.1.0]` Phase 4 release notes
- Root README upgraded from "Three ways to use this" to "Four ways to use this" with the new MCP server row
- Root CHANGELOG (this file) expanded with full Phase 7 inventory
- Migration guide updated with the on-demand runtime install path and per-agent MCP setup pointers

### Added — Phase 4: TypeScript stack and VS Code extension

#### npm workspaces monorepo

- Root `package.json` with workspaces: `packages/core`, `packages/cli`, `extension`
- Shared `tsconfig.base.json` and per-package configs

#### `@agent-skills/core` library

TypeScript port of all bash logic.

- `types.ts`, `config.ts`, `manifest.ts` foundation modules
- `secrets.ts` with `SecretBackend` interface, `EnvSecretBackend`, `MemorySecretBackend`, `CompositeSecretBackend`
- `fetch.ts` (sparse git checkout via `simple-git`), `scan.ts` (frontmatter + content patterns + GitHub provenance), `transform.ts` (`SKILL.md` → `skill.md` with proper YAML round-tripping), `categorize.ts` (deterministic scoring engine), `install.ts`, `linkProviders.ts`, `references.ts`, `skillfile.ts`, `pipeline.ts`
- Four marketplace adapters: `skillsmp.ts`, `vercel.ts`, `anthropic.ts`, `github.ts`
- `meta.ts` orchestrator runs adapters in parallel, dedupes by repo, ranks by trust tier

#### `@agent-skills/cli` package

`npx agent-skills` binary.

- Commands: `search`, `list`, `status`, `lock`, `install` (--github / --plugin), `install-reference`, `uninstall`, `uninstall-reference`, `help`
- Uses `EnvSecretBackend` for CI/headless contexts

#### `agent-skills-vscode` extension

- Activity bar entry with Marketplace and Installed tree views
- Three React webviews bundled by esbuild: marketplace search, skill detail, scan report
- 14 commands wired through the command palette
- Background marketplace refresh on activation, cached for 60 minutes
- Native OS keychain credentials via VS Code SecretStorage
- Theme-aware styling using `--vscode-*` CSS variables (light/dark/high-contrast)

#### CI

- GitHub Actions workflow building all three packages, type-checking the extension, smoke-testing the CLI, packaging a `.vsix` artifact

#### Documentation

- Extension README and CHANGELOG (marketplace listing copy)
- [Migration guide](docs/migration-bash-to-typescript.md) for bash CLI users
- Updated root README to advertise all three usage paths

### Phase 1-3 (still tracked here)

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
