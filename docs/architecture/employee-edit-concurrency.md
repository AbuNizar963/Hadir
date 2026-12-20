# Employee edit concurrency

The employee directory returns two opaque concurrency tokens with each employee:

- `profileVersion` changes when manager-editable employee fields or the separate early-checkout policy change. SQLite triggers maintain it for writes that do not use the employee-save gateway; device binding, device labels, and other technical activity fields are deliberately excluded.
- `scheduleVersion` changes whenever an effective-dated `schedule_assignments` row is inserted, changed, or deleted.

The manager edit form captures both tokens when opened. The employee-save API uses a compare-and-swap update against `profile_version`; when the submitted form changes schedule fields, it also compares `schedule_version`. A stale token returns HTTP 409 with `EMPLOYEE_EDIT_CONFLICT`.

The employee update is the first statement in the D1 batch. Every dependent schedule-history, lifecycle, audit, and checkout-policy statement is guarded by the fresh random profile token written by that first statement. If the compare-and-swap changes no row, those dependent statements affect no rows, and the API returns a conflict. This avoids relying on a zero-row UPDATE to abort a D1 batch.

Older API clients that omit the optional expected tokens remain compatible, but the current manager UI sends them. The tokens are concurrency controls, not authorization credentials.

## Release order

1. Merge the code and migration files after CI passes.
2. Run the protected Production D1 migration workflow and confirm the post-migration schema/trigger checks.
3. Only then run the protected Worker deployment workflow. Its required-migration ledger gate rejects deployment if migration 0064 is absent.
4. Verify the Worker health and employee-list/edit flows after deployment.

The Stage migration workflow mirrors the same migration and verifies its migration ledger; local migration tests exercise the schema and trigger behavior. The protected Production migration workflow verifies the live columns and triggers after applying the migration. Production migrations are manual and must not be inferred from a successful Git merge or Pages deployment.
