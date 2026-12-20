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

    # A renamed historical 0004 migration can be applied after 0051 has
    # already removed the duplicate index. Replaying 0004_z then recreates it;
    # 0060 must remove only that duplicate and preserve the canonical index.
    cleanup = sqlite3.connect(":memory:")
    cleanup.execute("PRAGMA foreign_keys = ON")
    cleanup.execute(
        "CREATE TABLE employees (id TEXT PRIMARY KEY, device_id TEXT, device_fingerprint TEXT)"
    )
    apply(cleanup, MIGRATIONS / "0005_harden_device_rebind.sql")
    apply(cleanup, new_path)
    apply(cleanup, MIGRATIONS / "0051_remove_redundant_indexes.sql")
    apply(cleanup, new_path)  # late application of the renamed historical migration
    before = {
        str(row[1])
        for row in cleanup.execute('PRAGMA index_list("employees")')
    }
    require(
        {"idx_employee_device_fingerprint", "idx_employees_device_fingerprint"} <= before,
        f"Regression setup did not recreate both duplicate indexes: {before}",
    )
    cleanup_path = MIGRATIONS / "0060_remove_reintroduced_device_fingerprint_index.sql"
    stage_cleanup_path = STAGE_MIGRATIONS / cleanup_path.name
    require(cleanup_path.is_file(), "Forward duplicate-index cleanup migration is missing")
    require(stage_cleanup_path.is_file(), "Stage duplicate-index cleanup migration is missing")
    cleanup_sql = cleanup_path.read_text(encoding="utf-8")
    require(
        cleanup_sql == stage_cleanup_path.read_text(encoding="utf-8"),
        "Production/stage duplicate-index cleanup migrations differ",
    )
    apply(cleanup, cleanup_path)
    apply(cleanup, cleanup_path)  # idempotent re-application
    after_rows = list(cleanup.execute('PRAGMA index_list("employees")'))
    after = {str(row[1]) for row in after_rows}
    require(
        "idx_employees_device_fingerprint" not in after,
        f"0060 left the reintroduced duplicate index behind: {after}",
    )
    require(
        "idx_employee_device_fingerprint" in after,
        "0060 removed the canonical device-fingerprint index",
    )
    matching = []
    for row in after_rows:
        name = str(row[1])
        columns = [
            str(info[2])
            for info in cleanup.execute(f'PRAGMA index_info("{name}")')
        ]
        if columns == ["device_fingerprint"]:
            matching.append(name)
    require(
        matching == ["idx_employee_device_fingerprint"],
        f"Expected exactly one canonical device-fingerprint index, found: {matching}",
    )
    cleanup.execute(
        "INSERT INTO employees (id, device_id, device_fingerprint) VALUES (?, ?, ?)",
        ("synthetic-device-employee", "synthetic-device", "synthetic-fingerprint"),
    )
    found = cleanup.execute(
        "SELECT id FROM employees WHERE device_fingerprint=?",
        ("synthetic-fingerprint",),
    ).fetchone()
    require(
        found == ("synthetic-device-employee",),
        f"Device-fingerprint lookup failed after cleanup: {found}",
    )
    cleanup.close()

    # The guarded production migration workflow must verify the canonical
    # singular index after 0060 and explicitly reject the reintroduced plural
    # duplicate. Keep this assertion beside the SQLite migration simulation so
    # a successful migration cannot be followed by a guaranteed-failing postflight.
    workflow_path = ROOT / ".github" / "workflows" / "migrate-production-d1.yml"
    workflow = workflow_path.read_text(encoding="utf-8")
    postflight_start = workflow.find(
        "name: Verify attendance and employee concurrency schema after migration"
    )
    postflight_end = workflow.find(
        "name: Verify Production D1 quick and foreign-key checks",
        postflight_start,
    )
    require(
        postflight_start >= 0 and postflight_end > postflight_start,
        "Production migration workflow postflight section is missing",
    )
    postflight = workflow[postflight_start:postflight_end]
    require(
        "'idx_employee_device_fingerprint'" in postflight,
        "Production postflight does not query the canonical device-fingerprint index",
    )
    require(
        "'idx_employees_device_fingerprint'" in postflight,
        "Production postflight must query the obsolete duplicate to verify its absence",
    )
    require(
        '"idx_employee_device_fingerprint",' in postflight,
        "Production postflight must require the canonical device-fingerprint index",
    )
    require(
        "PRAGMA table_info(employees)" in postflight,
        "Production postflight must verify employee concurrency columns",
    )
    for trigger in (
        "employee_profile_version_after_update",
        "schedule_assignments_version_after_insert",
        "schedule_assignments_version_after_update",
        "schedule_assignments_version_after_delete",
        "employee_checkout_policy_version_after_insert",
        "employee_checkout_policy_version_after_update",
        "employee_checkout_policy_version_after_delete",
    ):
        require(
            f"'{trigger}'" in postflight,
            f"Production postflight must verify {trigger}",
        )
    require(
        '"idx_employees_device_fingerprint",' not in postflight,
        "Production postflight must not require the duplicate removed by migration 0060",
    )
    require(
        'if "idx_employees_device_fingerprint" in objects:' in postflight,
        "Production postflight must fail if the duplicate index remains",
    )

    print(
        "Device-security migration ordering verified: fresh lexical replay, "
        "idempotent existing-schema reapplication, stage baseline, and post-0051 "
        "duplicate-index cleanup all passed."
    )


if __name__ == "__main__":
    main()
