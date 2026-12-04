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
