#!/usr/bin/env python3
"""Verify the employee rank/role backfill using isolated synthetic SQLite rows."""
from __future__ import annotations

import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "backend" / "migrations"
STAGE_MIGRATIONS = ROOT / "backend" / "migrations-stage"

EMPLOYEES = [
    ("rank-police", "RANK-001", "موظف تجريبي", "synthetic-hash"),
    ("rank-captain", "RANK-002", "المعتز بالله فوزي كنو", "synthetic-hash"),
    ("rank-major", "RANK-003", "غسان صالح كنو", "synthetic-hash"),
    ("rank-first-lieutenant", "RANK-004", "محمد جمال الشيخ حسين", "synthetic-hash"),
    ("rank-first-assistant", "RANK-005", "عماد عبد الجبار خورشيد", "synthetic-hash"),
    ("rank-trimmed-name", "RANK-006", "  المعتز بالله فوزي كنو  ", "synthetic-hash"),
]

EXPECTED = {
    "rank-police": "شرطي",
    "rank-captain": "نقيب",
    "rank-major": "مقدم",
    "rank-first-lieutenant": "ملازم أول",
    "rank-first-assistant": "مساعد أول",
    "rank-trimmed-name": "نقيب",
}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def verify_directory(directory: Path, label: str) -> None:
    baseline_name = "0000_production_tables_snapshot.sql" if directory.name == "migrations-stage" else "0001_initial.sql"
    initial = directory / baseline_name
    role_column = directory / "0056_employee_job_role.sql"
    backfill = directory / "0057_employee_job_role_backfill.sql"
    for path in (initial, role_column, backfill):
        require(path.is_file(), f"{label}: missing migration {path.name}")

    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(initial.read_text(encoding="utf-8"))
    db.executescript(role_column.read_text(encoding="utf-8"))

    db.executemany(
        """
        INSERT INTO employees (id, job_number, name, pin_hash, created_at)
        VALUES (?, ?, ?, ?, '2026-12-17T00:00:00Z')
        """,
        EMPLOYEES,
    )

    before = {
        row["id"]: {key: row[key] for key in row.keys() if key != "job_role"}
        for row in db.execute("SELECT * FROM employees")
    }
    db.executescript(backfill.read_text(encoding="utf-8"))

    actual = {
        str(row["id"]): row["job_role"]
        for row in db.execute("SELECT id, job_role FROM employees")
    }
    require(actual == EXPECTED, f"{label}: unexpected backfill values: {actual}")

    after = {
        row["id"]: {key: row[key] for key in row.keys() if key != "job_role"}
        for row in db.execute("SELECT * FROM employees")
    }
    require(after == before, f"{label}: migration changed employee fields other than job_role")
    require(
        db.execute("PRAGMA integrity_check").fetchone()[0] == "ok",
        f"{label}: SQLite integrity_check failed",
    )
    require(
        not db.execute("PRAGMA foreign_key_check").fetchall(),
        f"{label}: SQLite foreign_key_check failed",
    )
    db.close()


def main() -> None:
    production_sql = (MIGRATIONS / "0057_employee_job_role_backfill.sql").read_text(encoding="utf-8")
    stage_sql = (STAGE_MIGRATIONS / "0057_employee_job_role_backfill.sql").read_text(encoding="utf-8")
    require(production_sql == stage_sql, "Production and stage 0057 migrations differ")
    verify_directory(MIGRATIONS, "production migration directory")
    verify_directory(STAGE_MIGRATIONS, "stage migration directory")
    print(
        "Employee job-role backfill verified on isolated SQLite: all employees receive "
        "rank شرطي for current employees without an exception, the four production-recorded names "
        "receive their requested ranks, surrounding name whitespace is normalized, no other "
        "employee fields change, and production/stage migration SQL is identical."
    )


if __name__ == "__main__":
    main()
