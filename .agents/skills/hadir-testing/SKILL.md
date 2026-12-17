---
name: hadir-testing
description: Design and run reliable tests for Hadir UI, business logic, APIs, and critical browser journeys. Use when fixing defects, adding features, or validating a pull request.
---

# Testing procedure

1. Translate acceptance criteria into observable behaviors and failure cases.
2. Choose the lowest useful test level: unit for pure logic, integration for boundaries/persistence, browser E2E for critical user journeys.
3. Assert user-visible outcomes and domain invariants rather than implementation details.
4. Use isolated deterministic test data; never use production employee or attendance data.
5. Cover permissions, invalid input, empty results, loading/error/retry, stale cache/offline, date/time boundaries, and duplicate actions where relevant.
6. Avoid fixed sleeps; use condition-based browser assertions and stable accessible selectors.
7. Run tests repeatedly when investigating flakiness; report retries and do not conceal intermittent failures.
8. Run the repository's relevant scripts, then route/parity checks, typecheck, lint, build, and backend checks as applicable.
9. Inspect GitHub Actions for the exact commit and distinguish success, failure, skipped, and pending.

## Guardrails
- Do not weaken assertions, skip tests, or increase timeouts without a demonstrated reason.
- Do not let tests mutate shared or production resources.
- A passing build is not proof that a user journey works.

## Completion check
Every acceptance criterion maps to a test or an explicitly documented manual verification, with actual results reported.
