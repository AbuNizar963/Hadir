#!/usr/bin/env python3
"""Verify attendance-source repair on both fresh and stage D1 migration paths."""
from __future__ import annotations

import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION_MIGRATIONS = ROOT / "backend" / "migrations"
STAGE_MIGRATIONS = ROOT / "backend" / "migrations-stage"
TARGET = "0055_attendance_reporting_source_repair.sql"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def verify_schema(db: sqlite3.Connection, label: str) -> None:
    columns = {
        str(row[1])
        for row in db.execute('PRAGMA table_info("attendance_reporting_facts")')
    }
    require("attendance_source" in columns, f"{label}: attendance_source column is missing")

    indexes = {
        str(row[0])
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='index'"
        )
    }
    require(
        "idx_attendance_reporting_facts_source" in indexes,
        f"{label}: attendance-source index is missing",
    )

    triggers = {
        str(row[0])
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='trigger'"
        )
    }
    require(
        {
            "trg_attendance_reporting_source_after_insert",
            "trg_attendance_reporting_source_after_events_update",
        } <= triggers,
        f"{label}: attendance-source refresh triggers are missing",
    )


def apply_until_target(db: sqlite3.Connection, directory: Path, label: str) -> None:
    files = sorted(directory.glob("*.sql"), key=lambda path: path.name)
    applied: list[str] = []
    for path in files:
        db.executescript(path.read_text(encoding="utf-8"))
        applied.append(path.name)
        if path.name == TARGET:
            break
    require(applied and applied[-1] == TARGET, f"{label}: did not reach {TARGET}")
    verify_schema(db, label)
    require(db.execute("PRAGMA integrity_check").fetchone()[0] == "ok", f"{label}: integrity_check failed")
    require(not db.execute("PRAGMA foreign_key_check").fetchall(), f"{label}: foreign_key_check failed")


def main() -> None:
    production = sqlite3.connect(":memory:")
    production.execute("PRAGMA foreign_keys = ON")
    apply_until_target(production, PRODUCTION_MIGRATIONS, "fresh database")
    production.close()

    stage = sqlite3.connect(":memory:")
    stage.execute("PRAGMA foreign_keys = ON")
    apply_until_target(stage, STAGE_MIGRATIONS, "stage baseline")
    stage.close()

    print(
        "Attendance-source repair verified: fresh production migration prefix "
        "and complete stage migration sequence both contain the column, index, "
        "refresh triggers, and clean SQLite integrity checks."
    )


if __name__ == "__main__":
    main()
