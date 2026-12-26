#!/usr/bin/env python3
"""Verify schema objects from a read-only Wrangler D1 JSON query."""
from __future__ import annotations

import json
import sys

REQUIRED_TABLES = {
    "diagnostic_incidents",
    "employees",
    "attendance_reporting_facts",
}
REQUIRED_INDEXES = {
    "idx_diagnostic_incidents_org_last_seen",
    "idx_diagnostic_incidents_status_level",
}


def main() -> int:
    if len(sys.argv) > 2:
        print("Usage: verify_schema_postflight.py [wrangler-json]", file=sys.stderr)
        return 2
    try:
        payload = json.loads(sys.argv[1] if len(sys.argv) == 2 else sys.stdin.read())
        items = payload if isinstance(payload, list) else [payload]
        rows = [row for item in items for row in (item.get("results") or [])]
        objects = {str(row.get("name")): str(row.get("type", "")) for row in rows}
    except (json.JSONDecodeError, AttributeError, TypeError) as error:
        print(f"Unable to parse schema postflight response: {error}", file=sys.stderr)
        return 1
    missing_tables = sorted(REQUIRED_TABLES - set(objects))
    missing_indexes = sorted(REQUIRED_INDEXES - set(objects))
    if missing_tables or missing_indexes:
        if missing_tables:
            print(f"Missing required tables: {missing_tables}", file=sys.stderr)
        if missing_indexes:
            print(f"Missing required indexes: {missing_indexes}", file=sys.stderr)
        return 1
    if objects.get("diagnostic_incidents") != "table":
        print("diagnostic_incidents is not a table.", file=sys.stderr)
        return 1
    print("Schema postflight passed: required tables and indexes are present.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
