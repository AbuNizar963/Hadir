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
- The full 87-file replay remains diagnostic until every subsequent failure
  has been resolved and the entire sequence passes from an empty database.
- Do not edit `d1_migrations` manually and do not delete the historical
  production ledger row.

## References

Cloudflare documents that D1 records applied migration names in
`d1_migrations` and applies remaining files in order:
[ D1 migrations documentation ](https://developers.cloudflare.com/d1/reference/migrations/).
