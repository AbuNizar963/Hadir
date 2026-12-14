# D1 migration numbering collision: 0036

## Finding and provenance

Production database `hadir` (D1 ID `c9a96776-fcaa-4ae0-befa-b8c5a9345ebe`) already records
`0036_operational_organizational_scope.sql` as applied at `2026-12-03 22:31:57`.
The historical migration was recovered byte-for-byte from both
`feature/enterprise-attendance-engine-web` and
`feature/enterprise-attendance-engine-flutter`.

- Recovered file blob SHA-1: `8a0d7ad35cfbc6abe6844f1897feef2910603425`
- File size: 6,261 bytes
- Introducing commit: `7dd74d8e3ddc9ee5615cf176570b752f79d66a8c`
- Commit time: `2026-12-03T22:32:43Z`
- The source branch trees contain the same blob SHA.
- The production migration ledger was read only. No ledger row was edited.

The ten HR/attendance migrations now on main were introduced together by
`66f97304cbdf1fd26a91eacb196c5c973f30fdfb` at `2026-12-03T23:04:33Z`.
They are shifted by one numeric prefix below; each SQL blob is reused unchanged.

## Migration mapping

| Existing filename | Correct filename | SQL blob SHA-1 |
|---|---|---|
| `0036_operational_organizational_scope.sql` (restored) | `0036_operational_organizational_scope.sql` | `8a0d7ad35cfbc6abe6844f1897feef2910603425` |
| `0036_hr_leave_completion.sql` | `0037_hr_leave_completion.sql` | `6437f53a2d736fbae010f0781b9fc9b528277ed0` |
| `0037_employee_lifecycle_immutable.sql` | `0038_employee_lifecycle_immutable.sql` | `15f279bcb5aaa220925f2b79e8325b54d431cbee` |
| `0038_hr_leave_attachment_retention.sql` | `0039_hr_leave_attachment_retention.sql` | `3c3011ff083c34953970eb6eb3c2444bb0953973` |
| `0039_attendance_challenge_idempotency.sql` | `0040_attendance_challenge_idempotency.sql` | `116d3a53fbe242c0dd08a41e322abb238d3c1383` |
| `0040_settings_audit_log.sql` | `0041_settings_audit_log.sql` | `7db4a1ec088d9352ce4c29714b78c72e0dc2b5e4` |
| `0041_requests_review_audit.sql` | `0042_requests_review_audit.sql` | `0f321a5c2d3bf2c86358329a4732c1502ea5460a` |
| `0042_permission_time_intervals.sql` | `0043_permission_time_intervals.sql` | `f567ff4457e6457adc35cbab99b559d45639dafc` |
| `0043_attendance_excused_minutes.sql` | `0044_attendance_excused_minutes.sql` | `1cf23929e758d373f5dc070a522f636d6147ae1d` |
| `0044_hr_request_event_immutability.sql` | `0045_hr_request_event_immutability.sql` | `23441340cccdbf1e024b4bb8819b667b9c6f9211` |
| `0045_hr_approval_delegation_history.sql` | `0046_hr_approval_delegation_history.sql` | `d673d177a9377a1b1a3279a9a0e6750793a2cb26` |

The existing Production row for `0036_operational_organizational_scope.sql` is
intentionally retained. Wrangler will match that exact filename and skip it;
the newly numbered migrations will be pending by their new exact filenames.

## Other numeric-prefix collisions

The existing migration directory has historical duplicate numeric prefixes
among older files (including 0003-0024). They are left untouched because they
are unrelated to this collision and have historical D1 ledger entries. The
new 0036-0046 sequence has unique numeric prefixes and unique filenames.

## CI validation

`backend/scripts/test-d1-migration-sequence.py` loads the checked-in,
schema-only production snapshot, applies selected enterprise/HR prerequisite
migrations, then applies the ordered forward tail from 0036 through 0054 to an
in-memory SQLite database. It uses synthetic rows only and validates the
forward migration behavior listed below.

**Scope limitation:** this is not a clean-room bootstrap test. It does not replay
every historical file in `backend/migrations/` from `0001_initial.sql`, and it
does not establish that a brand-new D1 database can be created by applying the
legacy migration directory in filename order. The production snapshot already
contains schema that some historical migrations assume. Clean-install bootstrap
reproducibility remains unresolved; do not describe this CI check as a complete
migration-chain replay.

- the restored organizational-scope migration, backfill, indexes and triggers;
- challenge-ID duplicate precheck and unique-index enforcement;
- the permission-minute columns;
- delegation row preservation, column/index changes and one-active-delegation rule;
- immutable update/delete triggers;
- SQLite integrity and foreign-key checks.

## Workflow separation

- `.github/workflows/deploy-api.yml` remains `workflow_dispatch` only and no
  longer applies D1 migrations. It checks that the required migration ledger is
  already present before a manual Worker deployment.
- `.github/workflows/migrate-production-d1.yml` is a separate manual-only
  workflow. It requires the operator to type `hadir`, explicitly approve the
  migration input, and pass the `production-d1-migrations` environment gate.
  It exports the complete SQL backup, uploads and downloads it from
  `hadir-d1-backups`, verifies SHA-256, restores it into local SQLite, records
  database ID, source commit, backup time, migration list, size and SHA-256 in
  a manifest, and only then applies migrations. It contains no Worker deploy step.
- `.github/workflows/deploy-frontend.yml` already uses `workflow_dispatch`
  only; it has no `push` trigger to `main`.

**Cloudflare Pages integration caveat:** the Pages project remains directly
connected to GitHub with `production_branch=main`. Making the Actions workflow
manual-only does not disable Cloudflare's own GitHub push integration. A push
to `main` can therefore still trigger a Pages production deployment outside
GitHub Actions. Disabling that integration or changing its production branch
requires separate approval for a Cloudflare production-configuration change
and was intentionally not done in this repair.

## Production rollout remains separate

This repair does not run the migrations-only workflow. Before a later rollout,
configure required reviewers on the GitHub environment
`production-d1-migrations`, review the PR and CI, verify the downloaded R2
backup manifest and restore rehearsal, and obtain a separate explicit
production-migration approval. Do not edit `d1_migrations` manually.
