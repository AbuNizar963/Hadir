---
name: hadir-recon
description: Map Hadir's architecture, routes, feature ownership, and data flow before making changes. Use when starting unfamiliar work, tracing a feature, or assessing impact.
---

# Reconnaissance procedure

1. Read `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, and relevant package/workflow instructions.
2. Inspect the current branch, working tree, recent commits, and the target files before editing.
3. Identify the entry route, page/component tree, hooks, services, API or backend handlers, persistence layer, and related tests.
4. Trace the full user journey from UI event through validation and authorization to persistence and rendered result.
5. Search for sibling implementations and shared utilities before introducing new abstractions.
6. Record invariants: roles, data ownership, offline/cache behavior, date/time rules, Arabic/RTL behavior, and backward compatibility.
7. Produce a short map of relevant files, observed behavior, likely risk areas, and missing evidence.

## Guardrails
- Do not infer behavior from filenames alone; inspect call sites and tests.
- Distinguish confirmed facts from hypotheses.
- Do not edit files during reconnaissance unless explicitly asked to combine analysis and implementation.
- Never expose employee data, secrets, tokens, or production records in findings.

## Completion check
A maintainer should be able to follow the feature's route, data flow, permissions, and test coverage from the report without guessing.
