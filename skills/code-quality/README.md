# Code Quality

Skills for reviewing, analyzing, and improving code quality.

## Skills

| Skill | Description |
|---|---|
| [code-review](code-review/) | Reviews code changes for quality, correctness, and style issues |
| [dependency-audit](dependency-audit/) | Audits dependency changes for supply-chain, license, maintenance, and security risk |
| [migration-planner](migration-planner/) | Plans safe framework, library, API, database, or architecture migrations |
| [security-review](security-review/) | Reviews code for vulnerabilities, unsafe data handling, secret exposure, and risky defaults |

## Add More Skills

Install additional code quality skills from the marketplace:

```bash
./scripts/install-skill.sh search "linting"
./scripts/install-skill.sh install <result> --category=code-quality
```

Or create one manually — see [CONTRIBUTING.md](../../CONTRIBUTING.md#adding-a-new-skill).

## Purpose

These skills help agents perform code quality tasks including:

- Reviewing pull requests and diffs for issues
- Identifying code smells and anti-patterns
- Suggesting simplifications and improvements
- Enforcing coding standards and best practices
