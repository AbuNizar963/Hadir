---
name: hadir-architecture
description: Evaluate Hadir's module boundaries, data flow, and design trade-offs before structural or cross-cutting changes. Use for new features, refactors, and architecture decisions.
---

# Architecture procedure

1. Complete `hadir-recon` first.
2. State the problem, constraints, existing behavior, and measurable acceptance criteria.
3. Identify ownership boundaries between React UI, shared logic, API/backend, storage, and deployment.
4. Trace data contracts, validation, authorization, error states, caching, offline behavior, and migration compatibility.
5. Compare the smallest viable design with alternatives; state complexity, risk, and rollback implications.
6. Prefer existing project patterns and narrow interfaces over new frameworks, dependencies, global state, or duplicated business rules.
7. For schema changes, define forward/backward compatibility, migration order, backup, rollback, and test strategy.
8. Write an ADR for decisions with lasting architectural impact.

## Guardrails
- Do not introduce dependencies or broad refactors without demonstrated need.
- Do not move business rules into presentation components.
- Never weaken role checks or trust client-provided identity/ownership.
- Do not make a production schema or deployment change as part of an unapproved refactor.

## Completion check
The design has explicit boundaries, alternatives, risks, compatibility notes, and tests that can verify its invariants.
