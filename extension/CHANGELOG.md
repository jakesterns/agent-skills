# Changelog

All notable changes to the Agent Skills VS Code extension are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
