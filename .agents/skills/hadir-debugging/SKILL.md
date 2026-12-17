---
name: hadir-debugging
description: Diagnose and fix Hadir defects by tracing reproducible evidence to the root cause. Use for runtime errors, failed saves, incorrect records, flaky tests, and regressions.
---

# Debugging procedure

1. Reproduce the issue or identify the exact failing check, input, role, route, and environment.
2. Capture the complete error and relevant logs with secrets and personal data redacted.
3. Trace the failing path across UI, validation, network/API, backend, and persistence; inspect recent changes.
4. Form competing hypotheses and test the cheapest discriminating check first.
5. Identify the root cause, not merely the visible symptom. Check adjacent callers and similar flows for variants.
6. Add a regression test that fails before the fix and passes after it.
7. Implement the smallest safe correction; preserve successful paths and error visibility.
8. Run targeted tests, typecheck/lint/build as applicable, then inspect the complete diff.

## Special care
- For employee updates, verify identity, role authorization, field validation, request payload, server response, persistence, and refreshed UI state.
- For attendance and roster bugs, verify timezone, date boundaries, duplicate handling, offline/cache precedence, and month/day filtering.
- Never "fix" a failure by swallowing errors, returning fake success, relaxing authorization, or deleting the failing test.

## Completion check
Report reproduction evidence, root cause, changed files, regression test, commands/checks and their actual outcomes, plus any remaining uncertainty.
