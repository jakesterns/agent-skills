# Team Skillfiles

Guidance for using `Skillfile` and `Skillfile.lock` to share repeatable skill sets across a team or project.

## Recommended Packs

### General Engineering

- `code-review`
- `security-review`
- `test-strategy`
- `test-failure-triage`
- `pr-description`
- `release-notes`
- `repo-onboarding`

### DevOps And Infrastructure

- `terraform-plan-review`
- `docker-hardening`
- `ci-failure-triage`
- `security-review`
- `dependency-audit`

### Documentation And Enablement

- `api-documentation`
- `repo-onboarding`
- `skill-authoring`
- `release-notes`

## Workflow

1. Add skills to the project `Skillfile`.
2. Run restore to install the declared set.
3. Run lock to pin exact versions.
4. Commit both files for reproducible team setup.
5. Revisit the pack when project workflows or tools change.

## Policy Suggestions

- Prefer official vendor or team-approved skills for production workflows.
- Keep local-only experimental skills separate from required team skills.
- Use update checks before release periods.
- Review Skill Doctor output periodically to find stale or weak metadata.
