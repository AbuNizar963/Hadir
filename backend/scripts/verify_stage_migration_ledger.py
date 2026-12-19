#!/usr/bin/env python3
"""Verify that the isolated staging D1 migration ledger matches its checked-in migrations."""

from __future__ import annotations

import json
import sys
from pathlib import Path


# These migrations were applied to the staging database before the current
# migrations-stage directory was curated. They remain valid ledger entries.
BASELINE_MIGRATIONS = frozenset(
    {
        "0031_leave_scope_foundation.sql",
        "0032_admin_scope_foundation.sql",
        "0035_organizational_reference_model.sql",
    }
)


def extract_rows(payload: object) -> list[dict[str, object]]:
    """Extract D1 result rows from Wrangler's JSON response."""
    items = payload if isinstance(payload, list) else [payload]
    rows: list[dict[str, object]] = []

    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Wrangler returned an unexpected D1 result structure.")

        result_rows = item.get("results")
        if not isinstance(result_rows, list):
            raise ValueError("Wrangler response does not contain a results array.")

        for row in result_rows:
            if not isinstance(row, dict):
                raise ValueError("D1 migration ledger contains a malformed row.")
            rows.append(row)

    return rows


def main() -> int:
    if len(sys.argv) != 2:
        print(
            "Usage: python scripts/verify_stage_migration_ledger.py <wrangler-json>",
            file=sys.stderr,
        )
        return 2

    try:
        payload = json.loads(sys.argv[1])
        rows = extract_rows(payload)
    except (json.JSONDecodeError, ValueError) as error:
        print(f"Unable to read staging D1 migration ledger: {error}", file=sys.stderr)
        return 1

    applied_names = [str(row.get("name", "")).strip() for row in rows]
    if any(not name for name in applied_names):
        print("Staging D1 migration ledger contains an empty migration name.", file=sys.stderr)
        return 1

    if len(applied_names) != len(set(applied_names)):
        print("Staging D1 migration ledger contains duplicate migration names.", file=sys.stderr)
        return 1

    migration_directory = Path("migrations-stage")
    if not migration_directory.is_dir():
        print(f"Staging migration directory is missing: {migration_directory}", file=sys.stderr)
        return 1

    checked_in_names = {path.name for path in migration_directory.glob("*.sql")}
    if not checked_in_names:
        print("No staging SQL migrations were found.", file=sys.stderr)
        return 1

    expected_names = checked_in_names | set(BASELINE_MIGRATIONS)
    applied_set = set(applied_names)
    missing = sorted(expected_names - applied_set)
    unexpected = sorted(applied_set - expected_names)

    if missing or unexpected:
        if missing:
            print("Staging migrations not yet applied:", file=sys.stderr)
            for name in missing:
                print(f"  - {name}", file=sys.stderr)
        if unexpected:
            print("Unexpected migration names in the staging ledger:", file=sys.stderr)
            for name in unexpected:
                print(f"  - {name}", file=sys.stderr)
        return 1

    print(
        "Staging D1 migration ledger matches all "
        f"{len(expected_names)} expected migrations "
        f"({len(checked_in_names)} checked-in and {len(BASELINE_MIGRATIONS)} retained baseline entries)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
