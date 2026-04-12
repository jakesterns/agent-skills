/**
 * scaffold.ts — Skill template engine and validator
 *
 * Generates valid skill.md files from templates and user inputs.
 * No LLM dependency — pure template interpolation. The LLM-powered
 * generation lives in the extension layer (uses vscode.lm).
 *
 * Used by:
 *   - CLI `create` command (template-based only)
 *   - Extension `Create Skill` commands (template + LLM-powered)
 */

import { dump as yamlDump } from 'js-yaml';
import { kebabToTitle, isValidKebab } from './config.js';

// ============================================================
// Types
// ============================================================

export interface ScaffoldOptions {
  /** Kebab-case skill name */
  name: string;
  /** Human-readable display name (derived from name if omitted) */
  displayName?: string;
  /** One-line description */
  description: string;
  /** Target category (must exist in skills.json) */
  category: string;
  /** Template name (e.g. "code-review", "deployment", "generic") */
  template?: string;
  /** Related tools (e.g. ["docker", "kubernetes"]) */
  tools?: string[];
  /** Target providers (default: all) */
  providers?: string[];
  /** Author name */
  author?: string;
  /** Version string */
  version?: string;
  /** Pre-filled markdown body (from LLM or user) */
  body?: string;
}

export interface ScaffoldValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface TemplateInfo {
  name: string;
  displayName: string;
  description: string;
  category: string;
}

// ============================================================
// Default providers
// ============================================================

const DEFAULT_PROVIDERS = [
  'claude-code',
  'codex',
  'copilot',
  'openclaw',
  'hermes-agent',
];

// ============================================================
// Template registry
// ============================================================

/** Built-in templates with their metadata */
const BUILT_IN_TEMPLATES: TemplateInfo[] = [
  { name: 'generic', displayName: 'Generic Skill', description: 'Blank template with all sections', category: '' },
  { name: 'code-review', displayName: 'Code Review', description: 'Review code for quality, style, and correctness', category: 'code-quality' },
  { name: 'test-generator', displayName: 'Test Generator', description: 'Generate unit tests for code', category: 'testing' },
  { name: 'deployment', displayName: 'Deployment', description: 'Deploy to a target environment', category: 'devops' },
  { name: 'integration', displayName: 'API Integration', description: 'Integrate with an external service or API', category: 'devops' },
  { name: 'documentation', displayName: 'Documentation', description: 'Generate docs from code', category: 'documentation' },
  { name: 'security-audit', displayName: 'Security Audit', description: 'Check code for security issues', category: 'code-quality' },
  { name: 'migration', displayName: 'Migration', description: 'Migrate between versions or frameworks', category: 'devops' },
  { name: 'linter', displayName: 'Linter / Formatter', description: 'Run a linter and fix issues', category: 'code-quality' },
];

/**
 * Get available template names and metadata.
 */
export function listTemplates(): TemplateInfo[] {
  return [...BUILT_IN_TEMPLATES];
}

// ============================================================
// Scaffold generation
// ============================================================

/**
 * Generate a complete skill.md from options and an optional template.
 * Returns the full file content (YAML frontmatter + markdown body).
 */
export function scaffoldFromTemplate(options: ScaffoldOptions): string {
  const name = options.name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const displayName = options.displayName ?? kebabToTitle(name);
  const description = options.description.replace(/\s+/g, ' ').trim();
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  const version = options.version ?? '1.0.0';
  const author = options.author ?? 'local';
  const tags = generateTags(name, description, options.tools);

  // Build frontmatter
  const frontmatter: Record<string, unknown> = {
    name,
    display_name: displayName,
    description,
    category: options.category,
    version,
    tags,
    providers,
    author,
  };

  const yamlStr = yamlDump(frontmatter, {
    lineWidth: 100,
    quotingType: '"',
    forceQuotes: false,
  }).trim();

  // Get body content
  let body: string;
  if (options.body) {
    body = options.body;
  } else if (options.template) {
    body = getTemplateBody(options.template, { name, displayName, description });
  } else {
    body = getTemplateBody('generic', { name, displayName, description });
  }

  return `---\n${yamlStr}\n---\n\n${body}\n`;
}

/**
 * Validate a skill.md string for required frontmatter fields.
 */
export async function validateScaffold(content: string): Promise<ScaffoldValidation> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Check frontmatter delimiters
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!match) {
    errors.push('Missing YAML frontmatter (must start with --- and end with ---)');
    return { valid: false, errors, warnings };
  }

  // Parse YAML
  let fm: Record<string, unknown>;
  try {
    const { load } = await import('js-yaml');
    fm = load(match[1]) as Record<string, unknown>;
  } catch (err) {
    errors.push(`Invalid YAML: ${(err as Error).message}`);
    return { valid: false, errors, warnings };
  }

  // Required fields
  if (!fm.name || typeof fm.name !== 'string') errors.push('Missing required field: name');
  if (!fm.description || typeof fm.description !== 'string') errors.push('Missing required field: description');
  if (!fm.category || typeof fm.category !== 'string') errors.push('Missing required field: category');
  if (!fm.version || typeof fm.version !== 'string') errors.push('Missing required field: version');

  if (fm.name && typeof fm.name === 'string' && !isValidKebab(fm.name)) {
    errors.push(`Invalid name "${fm.name}": must be kebab-case (lowercase, hyphens, 1-64 chars)`);
  }

  if (!Array.isArray(fm.tags) || fm.tags.length === 0) {
    warnings.push('No tags specified — auto-categorization and search may be less effective');
  }

  if (!Array.isArray(fm.providers) || fm.providers.length === 0) {
    warnings.push('No providers specified — skill will default to all providers');
  }

  // Check body has content
  const bodyMatch = content.match(/^---[\s\S]*?---\s*\n([\s\S]*)$/);
  if (!bodyMatch || bodyMatch[1].trim().length < 20) {
    warnings.push('Skill body is very short — consider adding detailed instructions');
  }

  return { valid: errors.length === 0, errors, warnings };
}

// ============================================================
// Template bodies
// ============================================================

interface TemplateVars {
  name: string;
  displayName: string;
  description: string;
}

function getTemplateBody(templateName: string, vars: TemplateVars): string {
  const templates: Record<string, (v: TemplateVars) => string> = {
    generic: genericTemplate,
    'code-review': codeReviewTemplate,
    'test-generator': testGeneratorTemplate,
    deployment: deploymentTemplate,
    integration: integrationTemplate,
    documentation: documentationTemplate,
    'security-audit': securityAuditTemplate,
    migration: migrationTemplate,
    linter: linterTemplate,
  };

  const fn = templates[templateName] ?? templates.generic!;
  return fn(vars);
}

function genericTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Describe what this skill does, when to use it, and any prerequisites.

## Inputs

- **Target files or directories** — what the agent should operate on
- **Configuration options** — any settings or preferences

## Steps

1. Analyze the target
2. Apply the skill's logic
3. Report results

## Output

Describe the expected output format and what the user should see.

## Guidelines

- Follow best practices for the relevant technology
- Be thorough but concise in feedback
- Flag potential issues with clear explanations`;
}

function codeReviewTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Review code changes for quality, correctness, style, and potential issues. Provide actionable feedback with specific file and line references.

## Inputs

- **Diff or changed files** — the code to review (git diff, staged files, or specific file paths)
- **Style guide** — optional reference for coding standards

## Steps

1. Read the diff or changed files thoroughly
2. Check for correctness: logic errors, edge cases, null handling
3. Check for style: naming conventions, formatting, consistency
4. Check for performance: unnecessary allocations, N+1 queries, missing indexes
5. Check for security: injection risks, auth gaps, data exposure
6. Provide feedback as a structured list with severity, file, line, and suggestion

## Output

For each finding:
- **Severity**: critical / warning / suggestion / nitpick
- **File**: path to the affected file
- **Line**: line number or range
- **Issue**: what's wrong
- **Suggestion**: how to fix it

## Guidelines

- Be constructive — suggest fixes, not just problems
- Prioritize correctness over style
- Respect existing patterns unless they're actively harmful
- Don't nitpick formatting if a formatter is configured`;
}

function testGeneratorTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Generate comprehensive unit tests for the target code. Tests should cover happy paths, edge cases, error handling, and boundary conditions.

## Inputs

- **Source files** — the code to generate tests for
- **Test framework** — the testing framework in use (Jest, Vitest, pytest, etc.)
- **Coverage goals** — what areas to prioritize

## Steps

1. Analyze the source code structure (functions, classes, exports)
2. Identify testable units and their interfaces
3. Generate test cases for each unit:
   - Happy path with typical inputs
   - Edge cases (empty, null, boundary values)
   - Error cases (invalid inputs, failure modes)
4. Write test code following the project's existing test patterns
5. Ensure tests are independent and deterministic

## Output

Complete test files with:
- Proper imports and test framework setup
- Descriptive test names using the existing naming convention
- Assertions that verify behavior, not implementation details

## Guidelines

- Follow the project's existing test style and patterns
- Prefer behavior-driven descriptions (\"should return X when Y\")
- Mock external dependencies, not internal implementation
- Keep tests focused — one concept per test`;
}

function deploymentTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Deploy the application to the target environment. Handle configuration, build, and verification steps.

## Inputs

- **Target environment** — production, staging, preview, etc.
- **Configuration** — environment variables, secrets, feature flags
- **Build artifacts** — what needs to be deployed

## Steps

1. Validate the deployment configuration
2. Run pre-deployment checks (tests pass, no uncommitted changes)
3. Build the application for the target environment
4. Deploy to the target
5. Run post-deployment health checks
6. Report deployment status

## Output

Deployment summary with:
- Target environment and URL
- Version/commit deployed
- Health check results
- Rollback instructions if needed

## Guidelines

- Never deploy without passing tests
- Always verify health after deployment
- Keep rollback instructions ready
- Log all deployment actions for audit`;
}

function integrationTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Integrate with an external service or API. Handle authentication, data mapping, error handling, and rate limiting.

## Inputs

- **API credentials** — keys, tokens, or OAuth configuration
- **Endpoints** — which API operations to use
- **Data mapping** — how to transform data between formats

## Steps

1. Set up authentication (API key, OAuth flow, etc.)
2. Configure the API client with proper headers and base URL
3. Implement the core integration logic
4. Add error handling for common failure modes (401, 429, 500)
5. Add retry logic with exponential backoff for transient failures
6. Test the integration with sample data

## Output

Working integration code with:
- Properly authenticated API client
- Type-safe request/response handling
- Error handling and retry logic
- Usage examples and documentation

## Guidelines

- Never hardcode API keys — use environment variables or secret stores
- Respect rate limits — implement backoff and throttling
- Handle pagination for list endpoints
- Log API calls for debugging (redact sensitive data)`;
}

function documentationTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Generate documentation from source code. Produce clear, maintainable docs that stay in sync with the codebase.

## Inputs

- **Source files** — the code to document
- **Doc format** — output format (markdown, JSDoc, docstrings, etc.)
- **Audience** — who will read the docs (developers, users, operators)

## Steps

1. Scan the source code for exportable symbols (functions, classes, types)
2. Extract existing documentation (comments, docstrings)
3. Generate missing documentation based on the code structure
4. Organize into a logical hierarchy
5. Add usage examples where helpful

## Output

Documentation files with:
- Function/method signatures and descriptions
- Parameter documentation with types and defaults
- Return value descriptions
- Usage examples for complex APIs

## Guidelines

- Document the \"why\", not just the \"what\"
- Keep examples runnable and tested
- Update docs when code changes — stale docs are worse than no docs
- Use the project's existing documentation style`;
}

function securityAuditTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Audit code for security vulnerabilities. Check against OWASP Top 10, common CVE patterns, and framework-specific security best practices.

## Inputs

- **Source files** — the code to audit
- **Framework context** — which frameworks/libraries are in use
- **Threat model** — what assets need protection

## Steps

1. Check for injection vulnerabilities (SQL, XSS, command injection)
2. Check authentication and authorization logic
3. Check for sensitive data exposure (hardcoded secrets, logging PII)
4. Check dependency versions for known CVEs
5. Check for insecure configurations
6. Rate findings by severity (critical, high, medium, low)

## Output

Security report with:
- Findings listed by severity
- Affected file and line number
- Description of the vulnerability
- Recommended fix with code example
- References (CWE, OWASP, CVE)

## Guidelines

- Prioritize findings by exploitability, not just theoretical risk
- Provide concrete fix suggestions, not just warnings
- Check for the specific vulnerability patterns of the frameworks in use
- Don't flag false positives — be precise`;
}

function migrationTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Migrate code, data, or configuration between versions or frameworks. Handle breaking changes, deprecations, and compatibility issues.

## Inputs

- **Source version** — current version or framework
- **Target version** — desired version or framework
- **Migration scope** — full codebase or specific modules

## Steps

1. Identify breaking changes between source and target versions
2. Scan the codebase for affected patterns
3. Apply automated transformations where possible
4. Flag manual migration steps that require human review
5. Update dependencies and configuration files
6. Verify the migration with tests

## Output

Migration summary with:
- List of automated changes applied
- Manual changes still required
- Updated configuration files
- Test results after migration

## Guidelines

- Always create a backup/branch before migrating
- Migrate incrementally — don't change everything at once
- Run tests after each migration step
- Document any workarounds for known migration issues`;
}

function linterTemplate(v: TemplateVars): string {
  return `# ${v.displayName}

${v.description}

## Overview

Run a linter or formatter against the codebase. Fix auto-fixable issues and report remaining problems with clear explanations.

## Inputs

- **Target files** — files or directories to lint
- **Configuration** — linter config file path or rules
- **Fix mode** — whether to auto-fix or report only

## Steps

1. Load the linter configuration
2. Run the linter against the target files
3. Apply auto-fixes for fixable issues
4. Report remaining issues with file, line, rule, and severity
5. Summarize the results (fixed, remaining, suppressed)

## Output

Lint report with:
- Number of issues found and fixed
- Remaining issues grouped by file
- Each issue shows: line, rule name, severity, message

## Guidelines

- Respect the project's existing linter configuration
- Don't change rules without explicit instruction
- Group related fixes into logical commits
- Explain why auto-fix wasn't possible for remaining issues`;
}

// ============================================================
// Helpers
// ============================================================

function generateTags(name: string, description: string, tools?: string[]): string[] {
  const tags = new Set<string>();

  // Extract from name
  for (const part of name.split('-')) {
    if (part.length > 2) tags.add(part);
  }

  // Extract from tools
  if (tools) {
    for (const tool of tools) tags.add(tool.toLowerCase());
  }

  // Extract meaningful words from description
  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'will', 'can', 'are', 'has', 'have', 'into', 'using', 'based', 'your', 'code']);
  for (const word of description.toLowerCase().split(/\s+/)) {
    const clean = word.replace(/[^a-z0-9-]/g, '');
    if (clean.length > 2 && !stopWords.has(clean)) {
      tags.add(clean);
      if (tags.size >= 8) break;
    }
  }

  return [...tags].slice(0, 10);
}
