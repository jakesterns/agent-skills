# Provider Integration Guides

Setup and configuration guides for consuming agent-skills from each supported AI coding platform.

## Supported Providers

| Provider | Guide | Status |
|---|---|---|
| [Claude Code](claude-code.md) | Anthropic's CLI agent | Active |
| [Codex](codex.md) | OpenAI's coding agent | Active via MCP bridge |
| [GitHub Copilot](copilot.md) | GitHub's AI pair programmer | Active for VS Code LLM/search integration |
| [OpenClaw](openclaw.md) | OpenClaw agent framework | Planned guide |
| [Hermes Agent](hermes-agent.md) | Hermes agent framework | Planned guide |

## How Providers Consume This Repo

See each guide for platform-specific setup. General consumption patterns:

1. **Git submodule** — pin to a tagged release
2. **Sparse checkout** — pull only the categories you need
3. **Raw URL** — reference individual skill files directly
4. **Marketplace CLI** — install skills with automated security scanning and provider linking:

   ```bash
   ./scripts/install-skill.sh search "docker optimization"
   ./scripts/install-skill.sh install 3 --category=devops
   ```

   The installer auto-generates provider adaptation stubs for all configured vendors. See [CONTRIBUTING.md](../CONTRIBUTING.md#installing-skills-from-marketplaces) for the full guide.

## Provider Adaptations vs. Provider Guides

- **This directory** contains guides on how to *set up* a provider to use this repo.
- **`skills/<category>/<skill>/providers/`** contains *modified skill behavior* for a specific provider.
