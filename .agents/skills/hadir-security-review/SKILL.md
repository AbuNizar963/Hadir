---
name: hadir-security-review
description: Review Hadir changes for authorization, privacy, input validation, secrets, dependencies, and deployment safety. Use for auth, employee data, APIs, storage, migrations, and security-sensitive changes.
---

# Security review procedure

1. Identify assets, trust boundaries, actors, entry points, and sensitive data touched by the change.
2. Verify server-side authorization and object-level ownership checks; never rely on hidden UI controls.
3. Validate and normalize untrusted input on the server; use safe parameterized database operations.
4. Check session/token handling, CSRF/CORS where applicable, rate limits, error disclosure, and audit logging.
5. Ensure logs, analytics, fixtures, screenshots, and errors do not leak credentials or personal employee/attendance data.
6. Review dependency additions, lockfile changes, workflow permissions, artifact exposure, and supply-chain risk.
7. For migrations and deployments, verify backup, compatibility, least privilege, and rollback plan.
8. Rank findings by severity and exploitability; include a concrete reachable path and remediation.

## Guardrails
- Do not run intrusive scans or destructive tests against production.
- Do not print secrets or copy sensitive production records into test fixtures.
- Do not suppress security tooling to make a pipeline green.

## Completion check
No unresolved critical/high finding is hidden; all conclusions cite the code path or check result, and residual risks are explicit.
