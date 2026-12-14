#!/usr/bin/env python3
"""Diagnostic-only replay of every checked-in D1 migration on a fresh SQLite DB.

This is deliberately non-blocking until the repository's historical migration
lineage has been reconciled. It never connects to Cloudflare or writes to D1.
It reports the first failure without pretending that a partial replay succeeded.
"""
from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def report(message: str) -> None:
    print(message, flush=True)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as summary:
            summary.write(message + "\n")


def main() -> int:
    files = sorted(MIGRATIONS.glob("*.sql"), key=lambda path: path.name)
    if not files:
        report("::warning::Clean D1 bootstrap diagnostic found no migration files.")
        return 0

    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    applied: list[str] = []

    report(
        f"Clean D1 bootstrap diagnostic: replaying {len(files)} checked-in "
        "backend/migrations/*.sql files in lexical filename order against "
        "an empty in-memory SQLite database. No seed data or production access."
    )

    for path in files:
        try:
            db.executescript(path.read_text(encoding="utf-8"))
            applied.append(path.name)
        except sqlite3.Error as error:
            report(
                "::warning::Fresh-database migration replay stopped at "
                f"{path.name} after {len(applied)} successful files: "
                f"{type(error).__name__}: {error}. "
                "This diagnostic is non-blocking and does not alter migration files."
            )
            report("Last successful migrations: " + ", ".join(applied[-5:]))
            db.close()
            return 0

    integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
    foreign_key_violations = db.execute("PRAGMA foreign_key_check").fetchall()
    if integrity != "ok" or foreign_key_violations:
        report(
            "::warning::Fresh-database replay executed all files but validation "
            f"reported integrity_check={integrity!r}, "
            f"foreign_key_violations={len(foreign_key_violations)}."
        )
    else:
        report(
            f"Fresh-database replay completed: all {len(applied)} migrations "
            "applied; SQLite integrity and foreign-key checks passed."
        )

    db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
