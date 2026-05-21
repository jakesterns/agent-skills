# Changelog

All notable changes to the Agent Skills VS Code extension are documented here.

## [0.4.0] - 2026-05-21

### Added

- **Guided Get Started panel** - first-run onboarding with starter packs, library status, bridge health, repair action, and workspace-aware recommendations.
- **Workspace recommendations** - detects common project signals such as Node/TypeScript, Python, Docker, Terraform, GitHub Actions, and dbt, then suggests relevant catalog searches and trusted starter skills.
- **Agent bridge health dashboard** - shows Claude Code, Codex CLI, Gemini CLI, Cursor, Windsurf, and library-rule bridge status, with a repair action for stale or missing bridge entries.
- **Insights & Skill Doctor** - local-only dashboard for usage metadata and library health. Tracks marketplace searches, semantic-find searches, recommendation opens, and installs on this machine, and flags missing files, short descriptions, sparse tags, missing provider metadata, duplicates, local-only skills, large files, and older installs.
- **Graphical update manager** - `Agent Skills: Check for Updates` now opens a webview that summarizes update status and applies all safe updates inside VS Code.
- **Expanded bundled skill library** - ships fourteen physical skills across code quality, testing, git workflow, devops, and documentation, plus new reference documents for agent workflows, skill quality, and team Skillfiles.
- **Release content validation** - `npm run validate:content` verifies bundled skill files, manifest entries, references, Claude plugin wrappers, and first-party catalog entries.
- **Release test plan** - `docs/release-test-plan.md` documents the automated and manual checks required before publishing.
- **Extension activation test coverage** - verifies provider registration, command registration, bridge configuration, GitHub token sync, background refresh behavior, and dispose wiring.

### Changed

- Marketplace starter-pack links can now open the marketplace with an initial query already running.
- Extension marketplace copy now advertises guided onboarding, workspace recommendations, bridge health, Skill Doctor insights, and the graphical update manager.
- Documentation now consistently reports the bundled catalog as **2,513+ official and first-party skills** and the install pipeline as **9 stages**.
- Skill and reference index pages now list the expanded physical markdown inventory.
- `npm test` now passes in workspaces without test files by using Vitest's `--passWithNoTests` flag.
- Extension workspace now exposes `npm test --workspace extension` for VS Code activation coverage.

### Fixed

- Claude Code documentation now points to the implemented MCP config location, `~/.claude.json`, instead of `~/.claude/settings.json`.
- VSIX packaging now produces `agent-skills-vscode-<version>.vsix` on Windows instead of a literal `${npm_package_version}` filename.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.9] — 2026-04-12

### Fixed

- **"Skill path not found in repository" error** — the Vercel/skills.sh adapter used flat skill identifiers (e.g. `owner/repo/electron`) as repo-relative paths, but these don't match the actual directory layout (e.g. `skills/electron/`). The adapter now probes the GitHub Contents API to resolve the real path before install. As a defense-in-depth, the fetch pipeline also tries common path conventions (`skills/<name>`, `plugins/<name>`) when the initial path doesn't exist, instead of immediately failing.
- **SkillsMP bare-name path guard** — if the SkillsMP API returns a bare skill name as the path field, it is now normalized to `'.'` to prevent the same class of fetch error.

## [0.3.8] — 2026-04-12

### Fixed

- **Marketplace install no longer re-prompts for category** — selecting a category on a result card and clicking Install now passes the selection straight through instead of opening a redundant quick-pick menu at the top of the editor.
- **Skill detail "uncategorized" install error** — installing from the skill detail panel threw `Category 'uncategorized' does not exist` because `createCategory` was never passed to the pipeline. Now always set, matching every other install path.
- **Scan WARN blocks install with no recourse** — when the security scan returned WARN, the extension showed a generic failure with no way to override. Both the skill detail panel and the marketplace/command-palette flow now offer a **Force install** action that re-runs the pipeline with `force: true`.

### Added

- **"Create new category" in all install UIs** — the marketplace result card dropdown and the skill detail category dropdown both include a "+ New category…" option with an inline text input, so users can create categories without leaving the install flow.
- **Provider selection memory** — the provider quick-pick now remembers the last selection for the session. Marketplace installs skip the provider prompt entirely and reuse the saved selection (or defaults on first install).

## [0.3.5] — 2026-04-12

### Fixed

- **Codex TOML corruption on Windows** — backslashes in Windows file paths (e.g. `C:\Users\...`) were not escaped in TOML config, causing Codex to fail with "too few unicode value digits" error. Now properly doubles backslashes (`C:\\Users\\...`) as required by the TOML specification.
- **Safer TOML config writer** — the Codex config bridge now uses line-by-line parsing to remove/replace the `[mcp_servers.agent-skills]` block instead of regex, preventing accidental corruption of other config sections.
- **MCP server path auto-update** — agent bridge configs now update the MCP server path on every activation to match the current extension version, fixing stale paths after extension upgrades.
- **MCP server bundled in .vsix** — the `dist/mcp-server.js` (860 KB) ships inside the extension package so all agents can use it immediately without `npm publish` of `@agent-skills/mcp-server`.

### Important notes for users

- **Windows users**: if your `~/.codex/config.toml` was corrupted by a previous version, the extension will automatically fix it on next activation after updating to v0.3.5.
- **All users**: after updating, reload VS Code once (`Ctrl+Shift+P` → "Reload Window") so the agent bridges refresh their MCP server paths.
- **No manual configuration required** — Claude Code, Codex, Gemini CLI, Cline, Cursor, and Windsurf are all auto-configured on activation.

## [0.3.3] — 2026-04-12

### Added

- MCP server bundled as `dist/mcp-server.js` inside the .vsix — eliminates dependency on npm-published `@agent-skills/mcp-server` package

### Fixed

- Agent bridge now resolves MCP server from bundled extension path instead of `npx` (which returned 404 because package was not published to npm)

## [0.3.4] — 2026-04-12

### Fixed

- Agent bridge now auto-updates MCP server path on every activation instead of skipping when entry exists — fixes stale paths after extension upgrades

## [0.3.2] — 2026-04-12

### Added

- **Gemini CLI** auto-configuration — MCP server entry written to `~/.gemini/mcp.json`
- **Cline** auto-configuration — MCP server entry written to Cline's `cline_mcp_settings.json`
- **Cursor** global rules — skill discovery instructions at `~/.cursor/rules/agent-skills.mdc`
- **Windsurf** global rules — skill discovery instructions at `~/.windsurf/rules/agent-skills.md`

### Fixed

- **Codex CLI** config format — changed from `[[mcp_servers]]` (array-of-tables) to `[mcp_servers.agent-skills]` (map) which is what Codex expects
- **CLAUDE.md** duplication — marker check now prevents duplicate bridge blocks on re-activation

### Summary of auto-configured agents (zero user setup)

| Agent | Config method | Config location |
|---|---|---|
| Claude Code | MCP server + CLAUDE.md | `~/.claude/settings.json` |
| Codex CLI | MCP server | `~/.codex/config.toml` |
| Gemini CLI | MCP server | `~/.gemini/mcp.json` |
| Cline | MCP server | Extension storage `cline_mcp_settings.json` |
| Cursor | Global rules | `~/.cursor/rules/agent-skills.mdc` |
| Windsurf | Global rules | `~/.windsurf/rules/agent-skills.md` |
| Copilot | vscode.lm fallback | Built into extension |

## [0.3.1] — 2026-04-12

### Added

#### Plug-and-Play AI Agent Integration

- **Zero-config agent bridges** — the extension automatically configures all detected AI coding extensions on activation:
  - **Claude Code**: MCP server entry added to `~/.claude/settings.json` + skill discovery instructions in `~/.claude/CLAUDE.md`
  - **Codex CLI**: MCP server entry appended to `~/.codex/config.toml` (if installed)
  - **Cursor**: `.cursorrules` written at the library root with skill discovery instructions
  - **Cline**: `.clinerules` written at the library root with skill discovery instructions
- All bridge configurations are idempotent, non-destructive, and non-fatal
- Project-level `CLAUDE.md` added with development guide and key file references
- After updating to v0.3.1, **reload VS Code once** (`Ctrl+Shift+P` → "Reload Window") — the agent bridges are configured on the next activation and persist permanently

### Notes

- No user action required for basic functionality — browse, search, filter, install, and create skills all work immediately
- AI agents (Claude Code, Codex, Cursor, Cline) gain `find_skill` MCP tool access automatically after the first activation + reload
- For enhanced semantic search: optionally set an embedding API key via `Agent Skills: Settings` (free tiers available from Jina, Cohere, Google, Mistral)
- GitHub sign-in (one-click OAuth) raises the API rate limit from 60 to 5,000 req/hr — auto-synced from Copilot if already signed in

## [0.3.0] — 2026-04-12

### Added

#### Skill Builder (Phase 8)

- **Create Skill (from template)** — pick from 9 built-in templates (code review, test generator, deployment, integration, documentation, security audit, migration, linter, generic), enter name and description, review and install
- **Create Skill (from description)** — describe what the skill should do in natural language, LLM generates the full skill body via vscode.lm (Copilot, BYOK models)
- **Create Skill (from docs)** — paste CLI `--help` output, README sections, or API docs, LLM extracts actionable instructions into a skill
- All three flows open the generated `skill.md` in the editor for review before installing
- CLI: `agent-skills create --name=X --category=Y --template=Z` with `--list-templates` option

#### Settings Webview (Phase 6.3)

- Graphical settings panel replacing the QuickPick menu
- GitHub Account section with one-click OAuth sign-in/sign-out and rate limit display
- Embedding Providers section (10 cloud providers) with inline Set/Update/Clear and status badges
- Enterprise / Cloud section (Azure OpenAI, Cloudflare Workers AI)
- Local Inference section (Ollama, LM Studio)
- Marketplace APIs section (SkillsMP)

#### Skillfile Editor Webview (Phase 6.4)

- Visual table of all Skillfile entries with status icons (OK, PEND, FAIL, DRIFT)
- Status summary pills showing installed/pending/failed/drifted counts
- Add entries via source + flags form
- Remove entries with one-click button
- "Restore Pending" button to install all pending entries at once
- Per-entry Install button for selective restoration
- "Open Raw Skillfile" to edit the text file directly

#### CLI Parity (Phase 6.2)

- `agent-skills update` — check all installed skills for upstream changes
- `agent-skills update --all` — apply all safe updates (skips locally modified skills)
- `agent-skills update --force` — update even locally modified skills
- `agent-skills restore` — install all entries from the Skillfile
- `agent-skills scan` — security scan all installed skills
- `agent-skills create` — scaffold new skills from templates

#### Extension Commands

- `Agent Skills: Check for Updates` — shows update status in output channel
- `Agent Skills: Settings` — opens graphical settings panel
- `Agent Skills: Edit Skillfile` — opens visual Skillfile editor
- `Agent Skills: Create Skill (from template / description / docs)` — three skill creation flows

## [0.2.2] — 2026-04-11

### Changed

- Extension description updated to reflect current feature set
- CHANGELOG rewritten with proper entries for all versions

## [0.2.1] — 2026-04-11

### Security

- Path traversal guard in `uninstallSkill` — blocks `../` escape from skills root
- SSRF blocklist in `fetchSkillFromUrl` — blocks localhost, private IPs, cloud metadata endpoints
- Manifest write locking — prevents concurrent write corruption of `skills.json`
- File size limit (10 MB) on security scans — prevents OOM on malicious large files
- 16 new FAIL-level scan patterns: Node.js `child_process`, Python `subprocess`/`os.system`, PowerShell execution vectors
- `eval` bumped from WARN to FAIL severity
- Invalid scan regex patterns now log warnings instead of failing silently

### Fixed

- SHA capture during install now reads from correct staging directory (`repo/` not `clone/`)
- MCP server retries RAG index creation instead of permanently caching first failure
- Update checker uses `HEAD` ref fallback (consistent with fetch pipeline, was `main`)
- `embedBatch` empty result handled explicitly with warning log
- Git clone timeout (60s) prevents indefinite hangs on network issues

## [0.2.0] — 2026-04-11

### Added

- **2,499 official vendor skills** from **80 companies** pre-loaded in the catalog — browsable on first launch without any configuration
- **520 vendor orgs** tracked across dev tools, databases, AI/ML, crypto/web3, gaming, finance, IoT, healthcare, education, ecommerce, automotive, social media, and more
- **Topics & Interests filter** — 16 categories: web3/crypto, gaming, finance/trading, IoT/hardware, audio/music, sports analytics, healthcare, education, ecommerce, automotive, social media, maps/geo, data science, devtools, CMS, communication
- **GitHub Code Search** — searches inside SKILL.md file contents (requires GitHub sign-in)
- **GitHub broad search** — finds skill repos by name/description match alongside topic-filtered search (3 parallel searches per query)
- **14 role filters** — added ai-engineer, platform-engineer, database-admin, designer
- **69 tool filters** — added Next.js, Prisma, NestJS, FastAPI, Django, Flask, Angular, Svelte, Astro, Remix, Vite, Cypress, Vitest, Storybook, tRPC, Drizzle, Turborepo, Helm, Ansible, GitHub Actions, Datadog, Grafana, Prometheus, OpenTelemetry, LangChain, Hugging Face, OpenAI SDK, Anthropic SDK, Notion, Slack, Discord, Shopify, WordPress, Sanity, auth, payments, email, websocket, and more
- Browse mode limit increased to 500 for full catalog scrolling

### Changed

- RAG error notification suppressed on startup — only shown when user explicitly opens the Find panel
- Catalog adapter default result limit increased from 25 to 50
- Background refresh limit increased from 50 to 500

## [0.1.2] — 2026-04-11

### Added

- GitHub adapter now runs broad repo search alongside topic-filtered search — finds skill repos by name/description match even without topic tags

## [0.1.1] — 2026-04-11

### Fixed

- Screenshot URLs in README updated to absolute GitHub raw URLs for Marketplace rendering
- GitHub OAuth "Sign in with GitHub" button now works (was silently blocked by empty description field)
- Skill detail webview opens on "Details..." click instead of opening browser to GitHub

## [0.1.0] — 2026-04-10

### Added

#### Marketplace & Catalog

- Pre-built catalog of 1,625 official vendor skills from 28 companies (Anthropic, Microsoft, OpenAI, Vercel, Firebase, Stripe, Cloudflare, Supabase, and more)
- 5 marketplace adapters: Anthropic Official, Vercel skills.sh (91K+ skills), SkillsMP, GitHub Topics, GitHub Catalog
- Multi-marketplace parallel search with deduplication by repo URL and trust-tier ranking
- Quality badges: Official Company, Popular, Open Source, Recently Updated, High Stars, Low Stars, Stale, No License, Archived
- Rich filter panel: tools, roles, functionality, methodology, vendor, badges, sort order
- Skill detail webview with metadata, description, provider checkboxes, Install/Scan buttons

#### Security Pipeline

- 9-stage install pipeline: Resolve, Fetch, Scan, Provenance, Transform, Categorize, Install, Link Providers, Skillfile Record
- 50+ pattern security scan rules covering exfiltration, injection, privilege escalation, encoded payloads, config tampering
- GitHub provenance verification: stars, license, push date
- Post-install tree scanner: `Agent Skills: Scan All Installed Skills`

#### Semantic Search (RAG)

- Phase 7 RAG-powered find panel with LanceDB vector store
- 16 embedding backends: Voyage, OpenAI, Cohere, Jina, Google, Mistral, Together, Fireworks, OpenRouter, Hugging Face, Azure OpenAI, Cloudflare Workers AI, Ollama, LM Studio, bundled MiniLM-L6-v2, VS Code LLM fallback
- LLM-as-ranker fallback via vscode.lm (Copilot, BYOK models) when RAG runtime not installed
- MCP server (`@agent-skills/mcp-server`) exposing `find_skill` tool for cross-vendor agent integration

#### Authentication & Credentials

- One-click GitHub OAuth sign-in via `vscode.authentication` — auto-syncs from existing Copilot sessions
- 16 API key options in Set API Keys menu (embedding providers, marketplace APIs, local inference)
- Update checker with content hashing to detect local customizations

#### User Interface

- Activity bar with Marketplace and Installed tree views
- Skills Catalog sidebar with Official Vendor Skills / Community sub-groups
- 4 React webviews: Marketplace, Skill Detail, Scan Report, Find
- 17+ command palette entries
- Auto-categorization with keyword scoring engine
- Skillfile manifest with lockfile for reproducible skill sets
- Provider adaptation stubs for Claude Code, Codex, Copilot, OpenClaw, Hermes Agent
