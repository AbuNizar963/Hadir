#!/usr/bin/env python3
"""Blocking replay test for every checked-in D1 migration on a fresh SQLite DB.

This test uses only an empty in-memory SQLite database. It never connects to
Cloudflare or writes to D1. Any migration or integrity failure fails CI with
the exact migration filename.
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
        report("::error::Clean D1 bootstrap test found no migration files.")
        return 1

    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    applied: list[str] = []

    report(
        f"Clean D1 bootstrap test: replaying {len(files)} checked-in "
        "backend/migrations/*.sql files in lexical filename order against "
        "an empty in-memory SQLite database. No seed data or production access."
    )

    for path in files:
        try:
            db.executescript(path.read_text(encoding="utf-8"))
            applied.append(path.name)
        except sqlite3.Error as error:
            report(
                "::error::Fresh-database migration replay stopped at "
                f"{path.name} after {len(applied)} successful files: "
                f"{type(error).__name__}: {error}. "
                "The test uses only an isolated in-memory database."
            )
            report("Last successful migrations: " + ", ".join(applied[-5:]))
            db.close()
            return 1

    if "0064_employee_edit_concurrency.sql" in applied:
        employee_columns = {
            str(row[1]) for row in db.execute("PRAGMA table_info(employees)")
        }
        required_columns = {"profile_version", "schedule_version"}
        if not required_columns <= employee_columns:
            report(
                "::error::0064 employee concurrency columns are missing: "
                + str(sorted(required_columns - employee_columns))
            )
            db.close()
            return 1
        trigger_names = {
            str(row[0])
            for row in db.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger'"
            )
        }
        required_triggers = {
            "employee_profile_version_after_update",
            "schedule_assignments_version_after_insert",
            "schedule_assignments_version_after_update",
            "schedule_assignments_version_after_delete",
            "employee_checkout_policy_version_after_insert",
            "employee_checkout_policy_version_after_update",
            "employee_checkout_policy_version_after_delete",
        }
        if not required_triggers <= trigger_names:
            report(
                "::error::0064 employee concurrency triggers are missing: "
                + str(sorted(required_triggers - trigger_names))
            )
            db.close()
            return 1

    integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
    foreign_key_violations = db.execute("PRAGMA foreign_key_check").fetchall()
    if integrity != "ok" or foreign_key_violations:
        report(
            "::error::Fresh-database replay executed all files but validation "
            f"reported integrity_check={integrity!r}, "
            f"foreign_key_violations={len(foreign_key_violations)}."
        )
        db.close()
        return 1

    report(
        f"Fresh-database replay passed: all {len(applied)} migrations "
        "applied; SQLite integrity and foreign-key checks passed."
    )
    db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
