# References

Non-executable context documents that agents read for background knowledge. Unlike skills, references do not define actions — they inform decisions.

## Categories

| Category | Description |
|---|---|
| [coding-standards](coding-standards/) | Language-specific style guides and conventions |
| [testing-patterns](testing-patterns/) | Testing strategies, patterns, and best practices |
| [architecture](architecture/) | System design, API patterns, and structural conventions |
| [security](security/) | Security practices, secrets management, and compliance |
| [agent-workflows](agent-workflows/) | Suggested multi-skill routines for reviews, releases, infrastructure, and feature work |
| [skill-quality](skill-quality/) | Quality checklist for skill metadata, safety, discoverability, and maintenance |
| [team-skillfiles](team-skillfiles/) | Guidance for shared project and team skill sets |

## Usage

Agents load reference documents as context before executing skills. For example, an agent might read `references/coding-standards/typescript.md` before running the `code-review` skill on a TypeScript project.

## Adding References

Reference documents can be sourced from marketplace skill repositories alongside skills, or added manually:

- **From marketplace**: When installing a skill via `./scripts/install-skill.sh`, any `references/` directory bundled with the source skill is copied into the skill's local directory automatically.
- **Manually**: Add a markdown file to the appropriate subdirectory and update the category README. See [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-reference-document).
