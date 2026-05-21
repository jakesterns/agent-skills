# Skills

Executable agent skills organized by category. Each skill contains a `skill.md` file with YAML frontmatter metadata and provider-agnostic instructions that any compliant AI coding agent can execute.

## Categories

| Category | Description |
|---|---|
| [code-quality](code-quality/) | Code review, linting, simplification, and refactoring |
| [git-workflow](git-workflow/) | Commits, pull requests, changelogs, and branching |
| [testing](testing/) | Unit tests, coverage analysis, and test generation |
| [documentation](documentation/) | Docstrings, API docs, and README generation |
| [devops](devops/) | Docker, CI/CD, deployment, and infrastructure |

## Bundled Skills

This repository now ships a practical starter library of bundled skills:

- Code Quality: `code-review`, `security-review`, `dependency-audit`, `migration-planner`
- Testing: `test-strategy`, `test-failure-triage`
- Git Workflow: `pr-description`, `release-notes`
- DevOps: `terraform-plan-review`, `ci-failure-triage`, `docker-hardening`
- Documentation: `api-documentation`, `repo-onboarding`, `skill-authoring`

## Installing Skills from Marketplaces

You can install skills from [SkillsMP](https://skillsmp.com) and other GitHub-hosted repositories using the automated CLI:

```bash
# Search for skills
./scripts/install-skill.sh search "docker optimization"

# Install into a category with security scanning and provider linking
./scripts/install-skill.sh install 3 --category=devops
```

The installer handles fetching, security scanning, format translation, directory creation, manifest registration, and auto-generation of provider adaptation stubs. See [CONTRIBUTING.md](../CONTRIBUTING.md#installing-skills-from-marketplaces) for the full guide.

## Conventions

- Every skill lives in its own directory: `skills/<category>/<skill-name>/`
- Every skill directory contains exactly one `skill.md`
- Provider-specific adaptations go in an optional `providers/` subdirectory
- Skill names are verb-oriented and kebab-case
- See [CONTRIBUTING.md](../CONTRIBUTING.md) for the full frontmatter schema and naming rules
