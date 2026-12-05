# Hadir production D1 backup and recovery runbook

## Scope and safety

This workflow creates a point-in-time SQL export of the production `hadir` D1 database and stores it in the private EU `hadir-d1-backups` R2 bucket. It verifies the downloaded object byte-for-byte and restores the SQL into a temporary local SQLite database for integrity and foreign-key validation.

**It does not** apply D1 migrations, deploy a Worker, deploy Pages, alter production rows, or perform a production restore.

The SQL export contains employee and attendance data. Treat it as sensitive production data. Keep the R2 bucket private and restrict access to the smallest operational group.

## Run a backup

1. Open GitHub Actions for the `AbuNizar963/Hadir` repository.
2. Select **Backup Hadir Production D1 (Backup Only)**.
3. Choose **Run workflow**.
4. Select `YES` only after confirming that a production export to the private R2 bucket is intended.
5. Confirm the run completes successfully and review its summary.

The workflow requires the existing `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. The token must have access to read/export the Hadir D1 database and write objects to the `hadir-d1-backups` R2 bucket.

## Current verified production backup inventory (2026-12-05)

The EU-jurisdiction bucket `hadir-d1-backups` is distinct from the same-named bucket in the default jurisdiction. Use `--jurisdiction eu` for the production backup namespace.

The latest verified SQL backup found during the audit is:

- SQL object: `production/hadir-d1-20261204T164404Z-47379211016-9b10c7a2061d82d2bf6505c28c3305f81efa86e5.sql`
- Manifest: `production/hadir-d1-20261204T164404Z-47379211016-9b10c7a2061d82d2bf6505c28c3305f81efa86e5.manifest.json`
- Size: 15,830,706 bytes
- SHA-256: `1a6d629be4a50d3be4d62513d3357fb040d7ab0962160a95b5e9f7fca9e3d641`
- Manifest result: `restore_test: passed`
- Source commit: `9b10c7a2061d82d2bf6505c28c3305f81efa86e5`
- GitHub Actions run: [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016), completed successfully. This was the historical **Deploy Hadir API** workflow (`.github/workflows/deploy-api.yml`): it exported and verified the backup, then verified production migration/schema prerequisites and deployed the Worker. It was not the backup-only workflow added by PR #209. This run occurred on 2026-12-04, before the current consolidation work.

The default-jurisdiction bucket with the same name is a separate namespace and contains only the older `production/2026-12-03/pre-migration-bookmark.json` manifest. Do not inspect it as a substitute for the EU backup bucket.

## What success proves

- Wrangler completed a remote D1 export.
- The SQL file was non-empty and its byte size and SHA-256 were recorded.
- The SQL file was uploaded to R2 and downloaded again.
- The downloaded object matched the export byte-for-byte.
- A clean local SQLite database accepted the SQL dump.
- SQLite `integrity_check` returned `ok`.
- SQLite `foreign_key_check` returned no violations.
- Required Hadir attendance and HR tables were present.
- A JSON manifest was uploaded and downloaded byte-for-byte.

The manifest records the R2 object key, byte size, SHA-256, export time, source commit, and local restore-test result. It does not contain employee data.

## Recovery options

### Native D1 Time Travel

Cloudflare D1 Time Travel provides point-in-time recovery using a bookmark. A restore rewrites the target database in place, so never use the production database as a test target. The 2026-12-05 audit verified the Time Travel API against a temporary isolated D1 database containing synthetic data only; the original rows were recovered and the temporary database was deleted.

### SQL export

The SQL export in R2 is the durable backup artifact. Before a production recovery, create and validate a separate D1 target, restore the SQL there, verify schema and application invariants, and obtain an explicit operational approval before switching any Worker binding or traffic. This workflow validates the SQL export locally; it does not switch production traffic or claim that a remote SQL import into a second D1 database has been completed.

## Official references

- [Cloudflare D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/)
- [Cloudflare D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [Cloudflare D1 Time Travel restore API](https://developers.cloudflare.com/api/resources/d1/subresources/database/subresources/time_travel/methods/restore/)

## Retention and access

No automatic retention or deletion policy is configured by this workflow. Set retention only after the data owner approves the required recovery window and compliance requirements. Do not make the R2 bucket public. Do not paste SQL exports or employee rows into issues, pull requests, or chat.
