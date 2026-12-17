---
name: hadir-react-typescript
description: Implement and refactor Hadir's React and TypeScript code with strict typing, clear component boundaries, and predictable state. Use for frontend features, hooks, forms, and data fetching.
---

# React and TypeScript procedure

1. Inspect nearby components, hooks, types, and established project conventions before coding.
2. Keep components focused; separate rendering, domain rules, data access, and side effects.
3. Model asynchronous states explicitly: initial loading, loaded, empty, stale/offline, and error where relevant.
4. Use precise types, discriminated unions, and runtime validation at untrusted boundaries. Avoid `any`, unsafe assertions, and non-null assertions unless justified.
5. Keep effects synchronized with their true dependencies; prefer event-driven updates and existing query/cache patterns.
6. Prevent stale responses and duplicate submissions where applicable; make loading and retry behavior explicit.
7. Preserve keyboard behavior, semantic HTML, stable keys, and form validation.
8. Add tests for user-visible behavior and edge cases; update types and documentation when contracts change.

## Guardrails
- Do not create parallel state when existing shared state is authoritative.
- Do not add dependencies for functionality already available in the project.
- Do not alter API contracts or permission behavior incidentally.
- Avoid broad component rewrites when a focused change solves the problem.

## Completion check
Typecheck, lint, relevant tests, and production build pass; changed components remain readable and behaviorally compatible.
