---
provider: claude-code
skill: code-review
description: >-
  Claude Code-specific adaptation for the code-review skill.
  Leverages Claude Code's tool access and IDE integration capabilities.
---

# Code Review — Claude Code Adaptation

This adaptation extends the base [code-review skill](../skill.md) with Claude Code-specific capabilities and tool usage patterns.

## Tool Usage

When executing this skill in Claude Code, use the following tools:

1. **Read** — Read changed files to understand the full context of modifications
2. **Grep** — Search for related usages of modified functions, types, or variables across the codebase
3. **Glob** — Find related test files, configuration files, or sibling modules
4. **Bash** — Run `git diff` to identify the exact changes under review; run linters or type checkers if available

## Workflow

### Gathering Context

```
# Get the diff for review
git diff main...HEAD

# Or for a specific PR
gh pr diff <pr-number>
```

Use the Read tool to examine each changed file in full, not just the diff hunks. Understanding the surrounding code is critical for a quality review.

### Searching for Impact

Use Grep to find all callers of modified functions or consumers of changed interfaces:

- Search for function/method names that were modified
- Search for type names if signatures changed
- Check for related test files using Glob patterns like `**/*.test.*` or `**/*.spec.*`

### Providing Feedback

When referencing code locations, use the format `file_path:line_number` so the user can navigate directly to the source.

Structure your review output as described in the base skill, ensuring all file references are clickable in the IDE.

## Integration Notes

- Claude Code has direct filesystem access — always read the actual file rather than relying solely on diff output
- Use the IDE selection context if the user has highlighted specific code for review
- When the user invokes this as a slash command or skill, check for a `.claude/settings.json` or `CLAUDE.md` for project-specific review standards to incorporate
