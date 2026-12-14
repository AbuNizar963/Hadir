#!/usr/bin/env python3
"""Verify the device-security migration ordering repair without remote D1 access."""
from __future__ import annotations

import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "backend" / "migrations"
STAGE_MIGRATIONS = ROOT / "backend" / "migrations-stage"
OLD_NAME = "0004_device_security.sql"
NEW_NAME = "0004_z_device_security.sql"
BINDING_NAME = "0004_secure_device_binding.sql"


def apply(db: sqlite3.Connection, path: Path) -> None:
    db.executescript(path.read_text(encoding="utf-8"))


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def verify_objects(db: sqlite3.Connection, context: str) -> None:
    tables = {
        str(row[0])
        for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    indexes = {
        str(row[0])
        for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")
    }
    require(
        {"employee_passkeys", "webauthn_challenges"} <= tables,
        f"{context}: device-security tables are missing",
    )
    require(
        {
            "idx_employees_device_fingerprint",
            "idx_employee_passkeys_employee",
            "idx_webauthn_challenges_employee_kind",
        } <= indexes,
        f"{context}: device-security indexes are missing",
    )


def main() -> None:
    old_path = MIGRATIONS / OLD_NAME
    new_path = MIGRATIONS / NEW_NAME
    stage_path = STAGE_MIGRATIONS / NEW_NAME
    binding_path = MIGRATIONS / BINDING_NAME

    require(not old_path.exists(), f"Old migration filename still exists: {OLD_NAME}")
    require(new_path.is_file(), f"Relocated migration is missing: {NEW_NAME}")
    require(stage_path.is_file(), f"Stage migration is missing: {NEW_NAME}")
    require(binding_path.is_file(), f"Column migration is missing: {BINDING_NAME}")
    sql = new_path.read_text(encoding="utf-8")
    require(sql == stage_path.read_text(encoding="utf-8"), "Production/stage migration SQL differs")
    require(BINDING_NAME < NEW_NAME, "Device-security migration must sort after the column migration")

    # New empty database: replay the real lexical prefix through the relocated
    # migration. This proves device_fingerprint exists before its index is built.
    fresh = sqlite3.connect(":memory:")
    fresh.execute("PRAGMA foreign_keys = ON")
    prefix = sorted(MIGRATIONS.glob("*.sql"), key=lambda path: path.name)
    applied: list[str] = []
    for path in prefix:
        apply(fresh, path)
        applied.append(path.name)
        if path.name == NEW_NAME:
            break
    require(applied and applied[-1] == NEW_NAME, "Fresh replay did not reach the relocated migration")
    verify_objects(fresh, "fresh database")
    fresh.close()

    # Existing production database: simulate the old migration's effects after
    # the binding-column migration, then apply the renamed migration as a new
    # ledger entry. The SQL must be idempotent and preserve the existing objects.
    existing = sqlite3.connect(":memory:")
    existing.execute("PRAGMA foreign_keys = ON")
    apply(existing, MIGRATIONS / "0001_initial.sql")
    apply(existing, binding_path)
    apply(existing, new_path)  # effects of the previously applied old filename
    apply(existing, new_path)  # effects of the new filename now pending in D1
    verify_objects(existing, "existing production schema")
    existing.close()

    # Stage baseline already contains the device-binding columns and security
    # objects. Applying the same newly named stage migration must be harmless.
    stage = sqlite3.connect(":memory:")
    stage.execute("PRAGMA foreign_keys = ON")
    apply(stage, STAGE_MIGRATIONS / "0000_production_tables_snapshot.sql")
    apply(stage, stage_path)
    verify_objects(stage, "stage baseline")
    stage.close()

    print(
        "Device-security migration ordering verified: fresh lexical replay, "
        "idempotent existing-schema reapplication, and stage baseline all passed."
    )


if __name__ == "__main__":
    main()
