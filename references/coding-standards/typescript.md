---
name: typescript
display_name: TypeScript Coding Standards
description: >-
  TypeScript conventions and style guidelines for agents to reference
  during code review, generation, and refactoring tasks.
type: reference
tags:
  - typescript
  - javascript
  - style
  - conventions
author: agent-skills contributors
---

# TypeScript Coding Standards

Reference conventions for TypeScript projects. Agents should consult this document when reviewing or generating TypeScript code to ensure consistency and quality.

## Type System

- Prefer explicit return types on exported functions and public methods
- Use `unknown` over `any` — narrow types with type guards when needed
- Prefer interfaces for object shapes; use type aliases for unions, intersections, and mapped types
- Avoid type assertions (`as`) unless there is no alternative; prefer type guards
- Use `readonly` for properties and arrays that should not be mutated

## Naming

- **Variables and functions**: `camelCase`
- **Classes and interfaces**: `PascalCase`
- **Constants**: `UPPER_SNAKE_CASE` for true compile-time constants; `camelCase` for runtime values
- **Type parameters**: Single uppercase letter (`T`, `K`, `V`) for simple generics; descriptive `PascalCase` for complex ones (`TInput`, `TOutput`)
- **Files**: `kebab-case.ts` for modules; `PascalCase.tsx` for React components
- **Enums**: `PascalCase` for the enum, `PascalCase` for members

## Functions

- Prefer arrow functions for callbacks and inline functions
- Use named function declarations for top-level and exported functions
- Keep functions focused — a function should do one thing well
- Limit parameters to 3; use an options object for more
- Avoid boolean parameters — use an options object with named flags instead

## Error Handling

- Throw `Error` objects, never strings or plain objects
- Use custom error classes for domain-specific errors
- Handle errors at system boundaries; let internal errors propagate
- Prefer early returns over deeply nested try/catch blocks

## Imports

- Use named imports over default imports for better refactorability
- Group imports: external packages, then internal modules, then relative paths
- Avoid circular imports — restructure modules if detected
- Use `import type` for type-only imports

## Async

- Prefer `async/await` over raw Promise chains
- Always handle Promise rejections — unhandled rejections crash Node processes
- Use `Promise.all` for independent concurrent operations
- Avoid mixing callbacks and promises in the same module

## Comments

- Code should be self-documenting; use comments for "why", not "what"
- Use JSDoc for exported functions and public APIs
- Remove commented-out code — version control tracks history
- Use `TODO:` and `FIXME:` prefixes for actionable items
