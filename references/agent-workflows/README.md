# Agent Workflows

Reusable workflow patterns for coordinating multiple skills, planning agent work, and turning skill libraries into repeatable routines.

## Workflow Patterns

### Review Pull Request

Use when a user asks an agent to review a pull request or diff.

1. Run `code-review` for correctness, maintainability, and regressions.
2. Run `security-review` if the change touches auth, input handling, data access, dependencies, deployment, or secrets.
3. Run `test-strategy` to identify missing coverage.
4. Run `pr-description` if the PR summary needs to be created or improved.

### Ship Feature

Use when a user asks an agent to help complete a feature from implementation through release.

1. Run `repo-onboarding` if the repository is unfamiliar.
2. Run `test-strategy` before implementation to define validation.
3. Run `code-review` after implementation.
4. Run `test-failure-triage` or `ci-failure-triage` if verification fails.
5. Run `release-notes` when preparing the release.

### Infrastructure Change

Use when a user changes deployment, container, CI, cloud, or infrastructure files.

1. Run `terraform-plan-review` for Terraform/OpenTofu plans.
2. Run `docker-hardening` for container changes.
3. Run `ci-failure-triage` for workflow failures.
4. Run `security-review` for IAM, networking, secrets, public exposure, or data stores.

## Notes

- Workflows are suggestions, not rigid chains. Load only the skills relevant to the user request.
- Prefer starting with the smallest skill that addresses the immediate task.
- If a workflow reveals missing library coverage, create a new skill with `skill-authoring`.
