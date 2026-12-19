#!/usr/bin/env python3
"""Verify request date columns survive the fresh-install requests table rebuild."""
from __future__ import annotations

import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "backend" / "migrations"
STAGE_SNAPSHOT = ROOT / "backend" / "migrations-stage" / "0000_production_tables_snapshot.sql"
TARGET = "0014_requests_date_columns.sql"


def columns(db: sqlite3.Connection, table: str) -> set[str]:
    return {str(row[1]) for row in db.execute(f'PRAGMA table_info("{table}")')}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> None:
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    applied: list[str] = []
    for path in sorted(MIGRATIONS.glob("*.sql"), key=lambda item: item.name):
        db.executescript(path.read_text(encoding="utf-8"))
        applied.append(path.name)
        if path.name == TARGET:
            break

    require(applied and applied[-1] == TARGET, "Fresh replay did not reach the request-date index migration")
    request_columns = columns(db, "requests")
    require(
        {"start_date", "end_date"} <= request_columns,
        f"Fresh requests schema is missing date columns: {sorted({'start_date', 'end_date'} - request_columns)}",
    )
    indexes = {
        str(row[0])
        for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")
    }
    require("idx_requests_employee_dates" in indexes, "Request date lookup index was not created")
    db.close()

    stage = sqlite3.connect(":memory:")
    stage.executescript(STAGE_SNAPSHOT.read_text(encoding="utf-8"))
    stage_columns = columns(stage, "requests")
    require(
        {"start_date", "end_date"} <= stage_columns,
        "Stage production-schema snapshot must retain both request date columns",
    )
    stage.close()

    print(
        "Request date bootstrap verified: clean migration prefix reaches 0014, "
        "the date index exists, and the stage snapshot retains both columns."
    )


if __name__ == "__main__":
    main()
