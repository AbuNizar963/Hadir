#!/usr/bin/env python3
"""Prove employee-directory ordering indexes on 50k synthetic SQLite rows."""
from __future__ import annotations

import sqlite3
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"
STAGE_MIGRATIONS = ROOT / "migrations-stage"
ROLLBACKS = ROOT / "rollback"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def plan(db: sqlite3.Connection, sql: str) -> str:
    return " ".join(str(row[3]) for row in db.execute("EXPLAIN QUERY PLAN " + sql))


def index_columns(db: sqlite3.Connection, name: str) -> list[str]:
    return [str(row[2]) for row in db.execute(f'PRAGMA index_info("{name}")')]


def average_ms(db: sqlite3.Connection, sql: str, repetitions: int = 80) -> float:
    for _ in range(5):
        db.execute(sql).fetchall()
    started = time.perf_counter()
    for _ in range(repetitions):
        db.execute(sql).fetchall()
    return (time.perf_counter() - started) * 1000 / repetitions


def main() -> None:
    production_61 = MIGRATIONS / "0061_employee_directory_order_indexes.sql"
    stage_61 = STAGE_MIGRATIONS / production_61.name
    production_62 = MIGRATIONS / "0062_remove_redundant_employee_scope_index.sql"
    stage_62 = STAGE_MIGRATIONS / production_62.name
    rollback_62 = ROLLBACKS / "0062_remove_redundant_employee_scope_index.rollback.sql"
    for path in (production_61, stage_61, production_62, stage_62, rollback_62):
        require(path.is_file(), f"Required employee-directory migration file is missing: {path}")
    require(production_61.read_text(encoding="utf-8") == stage_61.read_text(encoding="utf-8"),
            "0061 production/stage migrations differ")
    require(production_62.read_text(encoding="utf-8") == stage_62.read_text(encoding="utf-8"),
            "0062 production/stage migrations differ")

    db = sqlite3.connect(":memory:")
    db.execute("""CREATE TABLE employees (
        id TEXT PRIMARY KEY,
        job_number TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        role TEXT NOT NULL,
        work_start_time TEXT,
        work_end_time TEXT,
        schedule_type TEXT,
        is_vip INTEGER NOT NULL DEFAULT 0,
        auto_check_in INTEGER NOT NULL DEFAULT 0,
        auto_check_out INTEGER NOT NULL DEFAULT 0,
        avatar TEXT,
        organization_id TEXT,
        branch_id TEXT,
        department_id TEXT
    )""")
    db.execute("CREATE INDEX idx_employees_leave_scope ON employees(organization_id, branch_id, department_id)")

    # 50,000 deterministic synthetic employees; no production or personal data.
    rows = []
    for i in range(50_000):
        rows.append((
            f"synthetic-employee-{i:06d}",
            f"SYN-{i:06d}",
            f"Employee {i % 5_000:05d}",
            "active",
            "staff",
            "08:00",
            "16:00",
            "ADMIN",
            0,
            0,
            0,
            None,
            f"org-{i % 10}",
            f"branch-{i % 50}",
            f"department-{i % 200}",
        ))
    db.executemany(
        "INSERT INTO employees(id,job_number,name,status,role,work_start_time,work_end_time,"
        "schedule_type,is_vip,auto_check_in,auto_check_out,avatar,organization_id,branch_id,department_id) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        rows,
    )
    db.commit()

    projection = "id,job_number,name,status,role,work_start_time,work_end_time,schedule_type,is_vip,auto_check_in,auto_check_out,avatar"
    queries = {
        "owner": f"SELECT {projection} FROM employees ORDER BY name,id LIMIT 20 OFFSET 20",
        "organization": f"SELECT {projection} FROM employees WHERE organization_id='org-1' ORDER BY name,id LIMIT 20 OFFSET 20",
        "branch": f"SELECT {projection} FROM employees WHERE organization_id='org-1' AND branch_id='branch-1' ORDER BY name,id LIMIT 20 OFFSET 20",
        "department": f"SELECT {projection} FROM employees WHERE organization_id='org-1' AND branch_id='branch-1' AND department_id='department-1' ORDER BY name,id LIMIT 20 OFFSET 20",
    }
    before_plans = {name: plan(db, sql) for name, sql in queries.items()}
    before_rows = {name: db.execute(sql).fetchall() for name, sql in queries.items()}
    before_ms = {name: average_ms(db, sql) for name, sql in queries.items()}
    require(all("TEMP B-TREE" in value.upper() for value in before_plans.values()),
            f"Regression baseline did not reproduce the temporary sort: {before_plans}")

    db.executescript(production_61.read_text(encoding="utf-8"))
    db.executescript(production_62.read_text(encoding="utf-8"))

    expected = {
        "idx_employees_directory_name_id": ["name", "id"],
        "idx_employees_directory_org_name_id": ["organization_id", "name", "id"],
        "idx_employees_directory_org_branch_name_id": ["organization_id", "branch_id", "name", "id"],
        "idx_employees_directory_org_branch_department_name_id": ["organization_id", "branch_id", "department_id", "name", "id"],
    }
    for name, columns in expected.items():
        require(index_columns(db, name) == columns,
                f"{name} has unexpected columns: {index_columns(db, name)}")
    names = {str(row[1]) for row in db.execute('PRAGMA index_list("employees")')}
    require("idx_employees_leave_scope" not in names,
            "0062 left the superseded employee scope index in place")

    after_plans = {name: plan(db, sql) for name, sql in queries.items()}
    after_rows = {name: db.execute(sql).fetchall() for name, sql in queries.items()}
    after_ms = {name: average_ms(db, sql) for name, sql in queries.items()}
    expected_plan_index = {
        "owner": "idx_employees_directory_name_id",
        "organization": "idx_employees_directory_org_name_id",
        "branch": "idx_employees_directory_org_branch_name_id",
        "department": "idx_employees_directory_org_branch_department_name_id",
    }
    for name, expected_index in expected_plan_index.items():
        require(expected_index in after_plans[name],
                f"{name} query did not use {expected_index}: {after_plans[name]}")
        require("TEMP B-TREE" not in after_plans[name].upper(),
                f"{name} query still sorts through a temporary B-tree: {after_plans[name]}")
        require(before_rows[name] == after_rows[name],
                f"{name} query results/order changed after indexing")

    # Verify rollback restores the exact removed access path, then re-apply.
    db.executescript(rollback_62.read_text(encoding="utf-8"))
    names_after_rollback = {str(row[1]) for row in db.execute('PRAGMA index_list("employees")')}
    require("idx_employees_leave_scope" in names_after_rollback,
            "0062 rollback did not restore idx_employees_leave_scope")
    db.executescript(production_62.read_text(encoding="utf-8"))
    for name, expected_index in expected_plan_index.items():
        final_plan = plan(db, queries[name])
        require(expected_index in final_plan and "TEMP B-TREE" not in final_plan.upper(),
                f"Final forward re-apply regressed {name} plan: {final_plan}")

    print("Employee directory query-plan regression passed on 50,000 synthetic rows.")
    for name in queries:
        print(f"{name}: before=[{before_plans[name]}] after=[{after_plans[name]}] "
              f"avg_ms_before={before_ms[name]:.4f} avg_ms_after={after_ms[name]:.4f}")
    print("Result order, index columns, production/stage parity, rollback and re-apply: OK.")
    db.close()


if __name__ == "__main__":
    main()
