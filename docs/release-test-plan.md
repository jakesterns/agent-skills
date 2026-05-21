# Release Test Plan

Use this checklist before publishing the VS Code extension or tagging a release.

## Automated Gates

Run from the repository root:

```bash
npm run validate:content
npm test
npm run lint
npm run build
npm run package --workspace extension
```

Expected results:

- Content validation reports all bundled skills, references, plugin wrappers, and catalog entries are consistent.
- Tests complete without "no test files" failures.
- TypeScript lint/build passes.
- VSIX output is named `agent-skills-vscode-<version>.vsix`.

## Extension Development Host

Launch the extension in a VS Code Extension Development Host and test with a clean temporary Agent Skills library root.

### First Run And Get Started

- Get Started opens on first activation.
- `Agent Skills: Get Started` opens the panel from the command palette.
- Library path is displayed.
- Starter pack buttons open the marketplace and run the expected query.
- Workspace recommendations appear in repositories with:
  - `package.json` or `tsconfig.json`
  - `pyproject.toml` or `requirements.txt`
  - `Dockerfile`
  - `.github/workflows/*.yml`
  - `*.tf`
  - `dbt_project.yml`

### Marketplace

- Marketplace loads prebuilt catalog results.
- Searches find the first-party skills:
  - `security review`
  - `terraform plan`
  - `pr description`
  - `ci failure`
  - `docker hardening`
  - `repo onboarding`
- Skill detail opens for a first-party skill.
- Scan-first and install flows still work.
- Installing a first-party catalog result writes to the configured library and updates `skills.json`.

### Installed And Semantic Find

- Installed tree refreshes after install.
- `Agent Skills: Find (Semantic Search)` opens.
- Reindex works when the RAG runtime is available.
- Searches find relevant bundled skills:
  - "review terraform plan" -> `terraform-plan-review`
  - "write pull request summary" -> `pr-description`
  - "triage failing CI" -> `ci-failure-triage`
  - "harden Dockerfile" -> `docker-hardening`
  - "create repo onboarding summary" -> `repo-onboarding`

### Insights And Skill Doctor

- `Agent Skills: Insights & Skill Doctor` opens.
- Summary cards show installed skill counts.
- Skill Doctor lists metadata/file/tag/provider issues when present.
- Usage tab records marketplace search, semantic find, recommendation open, and install events.
- Opening a skill from the Skills or Doctor tab opens the right `skill.md`.

### Update Manager

- `Agent Skills: Check for Updates` opens the graphical update manager.
- Empty/no-update library states render without errors.
- Local-only skills are shown as local-only.
- Safe updates can be applied from VS Code when a test skill has upstream changes.
- Locally modified skills are not updated by "Update Safe".

### Bridge Health

- Bridge health status renders without throwing when agent config directories are absent.
- On a machine with agent configs, verify:
  - Claude Code uses `~/.claude.json`
  - Codex uses `~/.codex/config.toml`
  - Gemini uses `~/.gemini/mcp.json`
  - Cursor global rule path is shown
  - Windsurf global rule path is shown
- Repair Bridges is idempotent and does not duplicate bridge blocks.

## Claude Plugin Marketplace

Verify the generated marketplace exposes every bundled skill:

- `.claude-plugin/marketplace.json` has 14 plugin entries.
- Every `plugins/<skill>/.claude-plugin/plugin.json` exists.
- Every `plugins/<skill>/skills/<skill>/SKILL.md` exists.
- Claude Code can add the marketplace and install at least one skill:

```text
/plugin marketplace add jakesterns/agent-skills
/plugin install security-review@agent-skills-hub
```

## Packaging Review

- Confirm VSIX includes:
  - `extension/data/catalog.json`
  - `dist/webviews/welcome.js`
  - `dist/webviews/insights.js`
  - `dist/webviews/updates.js`
  - `dist/mcp-server.js`
  - bundled RAG model files
- Confirm VSIX filename uses the real package version, not a literal environment variable placeholder.

## Known Limitations To Recheck

- Runtime/manual VS Code testing is still required after automated gates pass.
- The root `skills/` and `references/` directories are repository content, not files bundled into the VSIX. First-party skills are discoverable in the VS Code marketplace through `extension/data/catalog.json` and in Claude through generated plugin wrappers.
