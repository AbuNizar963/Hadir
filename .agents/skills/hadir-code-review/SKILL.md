---
name: hadir-code-review
description: Review a Hadir change set for correctness, regressions, maintainability, and security before merge. Use for pull requests, patches, and final verification.
---

# Code review procedure

1. Read the full diff and the surrounding implementation; do not review changed lines in isolation.
2. Establish intended behavior and acceptance criteria from the task and PR description.
3. Trace affected callers, roles, API contracts, persistence, caches, and user journeys.
4. Look for correctness defects, race conditions, stale state, timezone/date errors, data loss, authorization gaps, accessibility regressions, and missing tests.
5. Verify tests meaningfully cover the changed behavior; note untested risk.
6. Rank findings: critical, high, medium, low. Report only actionable findings with file/line and a concrete failure scenario.
7. Separate definite defects from questions and suggestions. Avoid style-only noise.
8. Re-check the diff for unrelated changes, generated artifacts, secrets, and accidental deletions.

## Guardrails
- Never approve based only on green CI.
- Do not treat a speculative concern as a confirmed vulnerability.
- Do not merge or deploy as part of review unless separately authorized.

## Completion check
Provide a concise review summary, prioritized findings, verification evidence, and explicit merge readiness or blockers.
