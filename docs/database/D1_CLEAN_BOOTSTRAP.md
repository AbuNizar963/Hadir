# D1 clean-install bootstrap: device-security migration ordering

## Confirmed failure

The Backend Check clean-install diagnostic replays the 87 checked-in files in
`backend/migrations/` by filename against an empty in-memory SQLite database.
It successfully applied the first six files and then stopped at
`0004_device_security.sql` with:

```text
no such column: device_fingerprint
```

The dependency is explicit in the SQL:

- `0004_device_security.sql` creates
  `idx_employees_device_fingerprint` on `employees.device_fingerprint`.
- `0004_secure_device_binding.sql` adds `device_fingerprint` to
  `employees`.
- Lexical filename order runs `0004_device_security.sql` first.

The existing production-shaped baseline already contains the column and the
security tables, which is why the forward-tail test did not expose this
fresh-install ordering defect.

## Narrow ordering repair

The proposed repair relocates the unchanged SQL from
`0004_device_security.sql` to `0004_z_device_security.sql` in both the
production and stage migration directories.

This causes the column-adding `0004_secure_device_binding.sql` to run first.
The relocated SQL is byte-identical to the historical file and contains only
`CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements.
No table rebuild, data update, delete, or ledger edit is introduced.

The old migration ledger entry is not deleted or rewritten. D1 records applied
migration names in `d1_migrations`; a newly named file is therefore a pending
migration for an existing database even when its SQL matches an earlier file.
The production migration workflow is updated to verify the new filename after
the explicitly approved migration run. The Worker deployment preflight also
requires the new ledger entry.

A read-only Production schema query confirmed that `employees.device_fingerprint`
exists, and the `employee_passkeys` and `webauthn_challenges` tables plus
their employee indexes exist. The specific
`idx_employees_device_fingerprint` index is absent, so the newly named
migration will create that missing index while its existing-table statements
remain no-ops. The migration workflow verifies the column before applying and
checks the device index, both security tables, and their indexes afterward.

## Second confirmed blocker: request date columns

After the device-security ordering repair, the same empty-database replay
successfully applied 39 migrations and then stopped at
`0014_requests_date_columns.sql` with `no such column: start_date`.

The cause is the earlier `0004_consistency.sql` table rebuild:

- It creates `requests_v2` without `start_date` and `end_date`.
- It copies the legacy `requests` rows, drops the old table, and renames
  `requests_v2` to `requests`.
- The later `0004_requests_compatibility.sql` uses
  `CREATE TABLE IF NOT EXISTS`; it cannot add columns to the table that
  `0004_consistency.sql` has already created.
- `0014_requests_date_columns.sql` then attempts to index those missing
  columns.

The clean-install correction adds nullable `start_date` and `end_date`
columns to the `requests_v2` definition in `0004_consistency.sql`. The
existing insert column list remains unchanged, so new databases start with
null date ranges where no legacy values exist. The production-shaped stage
snapshot already includes both columns.

A read-only query against Production confirmed that
`d1_migrations` already contains `0004_consistency.sql`,
`0004_device_security.sql`, and `0004_secure_device_binding.sql`, and that
the live `requests` table has both date columns. The query returned
`changed_db=false` and `rows_written=0`. Because Wrangler records applied
migration filenames, Production will skip the already-recorded
`0004_consistency.sql` and will not execute the clean-install-only content
correction. The manual Production migration workflow now refuses to proceed
unless that historical ledger entry is present; the Worker deployment gate
also requires it.

This protection is specific to the verified Production ledger. Any other
existing database that has not recorded `0004_consistency.sql` must be
reviewed before applying this changed historical migration.

## Third confirmed blocker: attendance reporting source

After the request-date correction, the empty-database replay reached 47
successful migrations and stopped at
`0019_repair_attendance_reporting_facts_status.sql` with
`no such column: attendance_source`.

The cause is another table rebuild:

- `0012_attendance_reporting_source.sql` adds `attendance_source`, its
  index, and the initial refresh trigger.
- `0013_attendance_reporting_source_refresh.sql` refreshes the insert
  trigger and adds the event-update trigger.
- `0018_attendance_open_status.sql` rebuilds
  `attendance_reporting_facts` but omits `attendance_source`, so the
  column and table-attached source triggers are lost.
- `0019_repair_attendance_reporting_facts_status.sql` then selects the
  missing column and recreates its index, so a clean replay fails.

A read-only Production D1 inspection confirmed:
- `0012_attendance_reporting_source.sql`,
  `0018_attendance_open_status.sql`, and
  `0019_repair_attendance_reporting_facts_status.sql` are all recorded in
  `d1_migrations`.
- The live `attendance_reporting_facts` table currently has no
  `attendance_source` column.
- The source index and both source-refresh triggers are absent.
- The table currently contains zero rows.

The repair keeps the existing 0019 ledger identity and changes only the
clean-install version of that historical file: it no longer assumes the
source column survived the 0018 rebuild. New migration
`0055_attendance_reporting_source_repair.sql` then adds the column and index,
reinstalls both source-refresh triggers, and reruns the established source
classification refresh. The exact same SQL is mirrored in
`migrations-stage`.

The Production migration workflow now requires the existing 0019 ledger entry
and verifies that the table exists while `attendance_source` is absent before
it can apply 0055. It also verifies `employees.device_fingerprint` and its
historical binding migration before the relocated security index is applied.
After migration, it verifies the attendance-source column, index, both refresh
triggers, and D1 quick/foreign-key checks. It refuses to run if the source
column is already present. The Worker deployment gate requires the historical
baselines and new repair migration to be recorded before a production Worker
release.

## Stage snapshot and Wrangler-owned tables

The stage schema snapshot was captured from a live D1 database and included
Cloudflare-owned `_cf_KV` and `d1_migrations` table definitions. Replaying
those definitions through Wrangler's local D1 migration runner failed with
`SQLITE_AUTH`. The stage snapshot now omits only those two internal table
definitions; Wrangler creates and manages its own migration ledger. All
application tables, indexes, and triggers remain unchanged. The full stage
migration directory now passes both the isolated SQLite test and Wrangler's
local migration runner.

## Existing database safety

The SQL is intentionally idempotent:

- If the old filename was previously applied, the schema objects already
  exist; the newly named file's `IF NOT EXISTS` statements should be no-ops.
- If the old filename was not applied but the binding column exists, the new
  file creates the missing security objects.
- On a fresh database, the binding migration adds the column before the
  relocated migration creates its index.
- The stage schema snapshot already contains the device-binding column and
  security objects; the stage copy should be a no-op there.

The dedicated SQLite regression test covers these three schema states. This
does not replace a production backup, an isolated D1 rehearsal, or the manual
migration approval gate.

## Scope and rollout controls

- No production or stage D1 migration is executed by CI.
- The production migration workflow remains manual-only, requires the
  production confirmation input and approval input, verifies a restorable
  backup, and runs behind the `production-d1-migrations` environment gate.
- No Worker or Pages deployment is part of this repair.
- The full clean-install replay is now a blocking CI test. The latest
  isolated run applied all 88 production migration files and passed SQLite
  integrity and foreign-key checks. The complete stage migration directory
  also passed. CI additionally runs Wrangler's actual production and stage
  migration runners with `--local` against fresh local databases; those checks
  must pass before this repair is considered complete.
- Do not edit `d1_migrations` manually and do not delete the historical
  production ledger row.

## References

Cloudflare documents that D1 records applied migration names in
`d1_migrations` and applies remaining files in order:
[ D1 migrations documentation ](https://developers.cloudflare.com/d1/reference/migrations/).
