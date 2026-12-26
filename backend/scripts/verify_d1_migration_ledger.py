#!/usr/bin/env python3
"""Verify a remote D1 ledger against checked-in migration filenames.

Input is Wrangler JSON on stdin or as the first argument. The script only reads
metadata and never writes to D1.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path


def rows(payload: object) -> list[dict[str, object]]:
    items = payload if isinstance(payload, list) else [payload]
    result: list[dict[str, object]] = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("unexpected Wrangler response")
        result.extend(r for r in item.get("results", []) if isinstance(r, dict))
    return result


def main() -> int:
    if len(sys.argv) > 2:
        print("Usage: verify_d1_migration_ledger.py [wrangler-json]", file=sys.stderr)
        return 2
    raw = sys.argv[1] if len(sys.argv) == 2 else sys.stdin.read()
    try:
        applied = [str(row.get("name", "")).strip() for row in rows(json.loads(raw))]
    except (json.JSONDecodeError, ValueError) as error:
        print(f"Unable to parse D1 migration ledger: {error}", file=sys.stderr)
        return 1
    if not applied or any(not name for name in applied):
        print("D1 migration ledger contains an empty or missing migration name.", file=sys.stderr)
        return 1
    if len(applied) != len(set(applied)):
        print("D1 migration ledger contains duplicate migration names.", file=sys.stderr)
        return 1
    directory = Path(sys.argv[2]) if len(sys.argv) == 3 else Path("migrations")
    expected = {path.name for path in directory.glob("*.sql")}
    if not expected:
        print(f"No checked-in migrations found in {directory}.", file=sys.stderr)
        return 1
    missing = sorted(expected - set(applied))
    unexpected = sorted(set(applied) - expected)
    if missing or unexpected:
        if missing:
            print("Missing migrations:", ", ".join(missing), file=sys.stderr)
        if unexpected:
            print("Unexpected migrations:", ", ".join(unexpected), file=sys.stderr)
        return 1
    print(f"D1 migration ledger verified: {len(expected)} checked-in migrations present.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
