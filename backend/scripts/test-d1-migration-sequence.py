#!/usr/bin/env python3
"""Validate the production-schema baseline and forward D1 migration tail.

This test starts from a checked-in, schema-only snapshot of production and applies
selected enterprise/HR prerequisites plus migrations 0036-0054. It does NOT replay
all historical migration files from an empty database and does NOT prove that a
brand-new D1 database can be bootstrapped from the legacy migration directory.

Only synthetic rows are used. The test never connects to Cloudflare or production.
"""
from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
EXPECTED_TAIL = [
    "0036_operational_organizational_scope.sql",
    "0037_hr_leave_completion.sql",
    "0038_employee_lifecycle_immutable.sql",
    "0039_hr_leave_attachment_retention.sql",
    "0040_attendance_challenge_idempotency.sql",
    "0041_settings_audit_log.sql",
    "0042_requests_review_audit.sql",
    "0043_permission_time_intervals.sql",
    "0044_attendance_excused_minutes.sql",
    "0045_hr_request_event_immutability.sql",
    "0046_hr_approval_delegation_history.sql",
    "0047_durable_notification_outbox.sql",
    "0048_attendance_derivative_rebuild_queue.sql",
    "0049_daily_roster_assignments.sql",
    "0050_employee_phone.sql",
    "0051_remove_redundant_indexes.sql",
    "0052_daily_roster_documents.sql",
    "0053_daily_roster_document_cancellations.sql",
    "0054_notification_preferences_and_roster_approval.sql",
]

# Historical duplicate prefixes are retained because deployed D1 databases may
# already have recorded these migration filenames. Any change to this allowlist
# requires an explicit migration-compatibility review.
LEGACY_DUPLICATE_MIGRATIONS = {
    "0003": {
        "0003_employee_requests_notifications.sql",
        "0003_enable_employee_device_binding.sql",
    },
    "0004": {
        "0004_consistency.sql",
        "0004_daily_attendance_status.sql",
        "0004_requests_compatibility.sql",
        "0004_secure_device_binding.sql",
        "0004_z_device_security.sql",
    },
    "0005": {
        "0005_harden_device_rebind.sql",
        "0005_location_dedup.sql",
        "0005_server_sessions.sql",
    },
    "0006": {
        "0006_device_reset_marker.sql",
        "0006_fix_device_rebind_reset.sql",
        "0006_location_write_guard.sql",
        "0006_recovery_rate_limit.sql",
    },
    "0007": {
        "0007_daily_status_dependencies.sql",
        "0007_escape_events.sql",
        "0007_fix_location_write_guard.sql",
        "0007_location_dedup_no_temp.sql",
        "0007_vip_automatic_attendance.sql",
    },
    "0008": {
        "0008_location_delete_reassign.sql",
        "0008_workforce_modules.sql",
    },
    "0009": {
        "0009_notifications_legacy_compat.sql",
        "0009_sync_location_deletions.sql",
    },
    "0010": {
        "0010_fix_employee_fk_cascade.sql",
        "0010_notifications_dual_contract.sql",
        "0010_web_push.sql",
    },
    "0011": {
        "0011_notifications_recipient_contract.sql",
        "0011_professional_attendance_reporting.sql",
    },
    "0012": {
        "0012_attendance_reporting_source.sql",
        "0012_daily_attendance_status_open.sql",
        "0012_notifications_recipient_contract_repair.sql",
        "0012_professional_reporting_snapshots.sql",
        "0012_push_subscription_contract.sql",
    },
    "0013": {
        "0013_attendance_reporting_source_refresh.sql",
        "0013_daily_attendance_status_escaped.sql",
        "0013_report_archive.sql",
    },
    "0014": {
        "0014_notification_user_state.sql",
        "0014_requests_date_columns.sql",
    },
    "0015": {
        "0015_d1_read_hotpaths.sql",
        "0015_location_delete_guard.sql",
    },
    "0017": {
        "0017_attendance_challenges.sql",
        "0017_daily_attendance_status_escaped_repair.sql",
    },
    "0018": {
        "0018_attendance_open_status.sql",
        "0018_repair_daily_attendance_status_constraint.sql",
    },
    "0020": {
        "0020_attendance_exceptions.sql",
        "0020_report_archive_delete.sql",
        "0020_rotation_daily_attendance.sql",
    },
    "0021": {
        "0021_daily_attendance_employee_lookup.sql",
        "0021_employee_checkout_policy.sql",
    },
    "0024": {
        "0024_login_rate_limits.sql",
        "0024_report_archive_preparation.sql",
    },
}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def verify_worker_deployment_migration_gate() -> None:
    """Keep the production Worker preflight aligned with runtime schema needs."""
    workflow_path = (
        Path(__file__).resolve().parents[2]
        / ".github"
        / "workflows"
        / "deploy-api.yml"
    )
    workflow = workflow_path.read_text(encoding="utf-8")
    match = re.search(
        r"(?ms)^\s*expected\s*=\s*\[(.*?)^\s*\]",
        workflow,
    )
    require(
        match is not None,
        "deploy-api.yml must declare its required D1 migration ledger",
    )

    configured = re.findall(r'"([^"]+\.sql)"', match.group(1))
    required = ["0004_consistency.sql", "0004_secure_device_binding.sql", "0004_z_device_security.sql", "0019_repair_attendance_reporting_facts_status.sql"] + [
        name for name in EXPECTED_TAIL if name != "0051_remove_redundant_indexes.sql"
    ] + [
        "0055_attendance_reporting_source_repair.sql",
        "0056_employee_job_role.sql",
        "0057_employee_job_role_backfill.sql",
        "0058_device_rebind_hardening.sql",
        "0059_approved_device_target.sql",
        "0060_remove_reintroduced_device_fingerprint_index.sql",
        "0061_employee_directory_order_indexes.sql",
        "0062_attendance_derivative_queue_recovery.sql",
        "0063_profile_image_cleanup_queue.sql",
        "0064_employee_edit_concurrency.sql",
        "0065_daily_roster_templates_scope.sql",
        "0066_request_review_audit_context.sql",
        "0067_diagnostic_incidents.sql",
    ]
    require(
        configured == required,
        "deploy-api.yml migration preflight must require every runtime migration "
        "from 0036 through 0050 plus 0052-0067, while leaving optional historical "
        "index cleanup 0051 outside the Worker runtime gate; "
        f"configured={configured}, required={required}",
    )
    production_migration_workflow = (
        Path(__file__).resolve().parents[2]
        / ".github"
        / "workflows"
        / "migrate-production-d1.yml"
    ).read_text(encoding="utf-8")
    for migration in (
        "0058_device_rebind_hardening.sql",
        "0059_approved_device_target.sql",
        "0060_remove_reintroduced_device_fingerprint_index.sql",
        "0061_employee_directory_order_indexes.sql",
        "0062_attendance_derivative_queue_recovery.sql",
        "0063_profile_image_cleanup_queue.sql",
        "0064_employee_edit_concurrency.sql",
        "0065_daily_roster_templates_scope.sql",
        "0066_request_review_audit_context.sql",
    ):
        require(
            production_migration_workflow.count(f'"{migration}"') == 2,
            "production migration workflow must include each device-security "
            "migration in both preflight and postflight allowlists; "
            f"migration={migration}",
        )
    require(
        "Require the main branch for production API deployment" in workflow
        and 'if [ "$GITHUB_REF" != "refs/heads/main" ]; then' in workflow,
        "production API deployment must be restricted to the main branch",
    )


def table_columns(db: sqlite3.Connection, table: str) -> list[str]:
    return [str(row[1]) for row in db.execute(f'PRAGMA table_info("{table}")')]


def index_details(db: sqlite3.Connection, table: str) -> dict[str, dict]:
    details: dict[str, dict] = {}
    for row in db.execute(f'PRAGMA index_list("{table}")'):
        name = str(row[1])
        columns = [
            str(info[2])
            for info in db.execute(f'PRAGMA index_info("{name}")')
        ]
        details[name] = {
            "unique": int(row[2]),
            "origin": str(row[3]),
            "partial": int(row[4]) if len(row) > 4 else 0,
            "columns": columns,
        }
    return details


def expect_trigger_rejection(db: sqlite3.Connection, sql: str, params: tuple, label: str) -> None:
    try:
        db.execute(sql, params)
    except sqlite3.IntegrityError:
        return
    raise AssertionError(f"{label}: immutability trigger did not reject the write")


def insert_attendance(db: sqlite3.Connection, row_id: str, challenge_id: str | None = None) -> None:
    db.execute(
        """
        INSERT INTO attendance (
            id, employee_id, job_number, employee_name, type, timestamp,
            lat, lng, distance_meters, device_id, ip, qr_code, location_id,
            challenge_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            row_id,
            "migration-test-employee",
            "MIGRATION-TEST",
            "Migration Test",
            "check_in",
            "2026-12-04T00:00:00Z",
            0.0,
            0.0,
            0.0,
            "synthetic-device",
            "127.0.0.1",
            "synthetic-qr",
            None,
            challenge_id,
        ),
    )


def main() -> None:
    verify_worker_deployment_migration_gate()
    files = sorted(MIGRATIONS.glob("*.sql"), key=lambda path: path.name)
    names = [path.name for path in files]
    missing = [name for name in EXPECTED_TAIL if name not in names]
    require(not missing, f"Required migration sequence is incomplete: {missing}")

    tail = [name for name in names if re.match(r"^(003[6-9]|004[0-9]|005[0-4])_", name)]
    require(tail == EXPECTED_TAIL, f"Unexpected 0036-0054 migration order: {tail}")
    prefixes = [name[:4] for name in tail]
    require(len(prefixes) == len(set(prefixes)), "Duplicate numeric prefixes exist in 0036-0054")

    migrations_by_prefix: dict[str, set[str]] = {}
    for name in names:
        match = re.match(r"^(\d{4})_", name)
        if match:
            migrations_by_prefix.setdefault(match.group(1), set()).add(name)

    actual_duplicates = {
        prefix: entries
        for prefix, entries in migrations_by_prefix.items()
        if len(entries) > 1
    }
    require(
        actual_duplicates == LEGACY_DUPLICATE_MIGRATIONS,
        "Unexpected duplicate D1 migration prefixes. Preserve deployed legacy "
        "filenames and review any allowlist change explicitly; "
        f"actual={actual_duplicates}, expected={LEGACY_DUPLICATE_MIGRATIONS}",
    )
    require(
        "0049_daily_roster_assignments.sql" in names
        and sum(name.startswith("0049_") for name in names) == 1,
        "Daily roster assignments migration must remain the single canonical 0049 migration.",
    )

    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")

    # Production-shaped schema-only baseline captured before the conflicting
    # 0036 migration, followed by the enterprise/HR foundation migrations that
    # are not represented in that schema snapshot.
    stage_dir = MIGRATIONS.parent / "migrations-stage"
    baseline_files = [
        stage_dir / "0000_production_tables_snapshot.sql",
    ]
    for baseline in baseline_files:
        require(baseline.is_file(), f"Missing synthetic baseline file: {baseline.name}")
        db.executescript(baseline.read_text(encoding="utf-8"))

    prerequisite_migrations = [
        "0004_daily_attendance_status.sql",
        "0004_requests_compatibility.sql",
        "0029_enterprise_attendance_engine.sql",
        "0030_hr_leave_foundation.sql",
        "0033_hr_leave_attachments.sql",
        "0034_hr_approval_delegation_escalation.sql",
        "0035_organizational_reference_model.sql",
    ]
    for name in prerequisite_migrations:
        db.executescript((MIGRATIONS / name).read_text(encoding="utf-8"))

    delegation_before: dict | None = None
    delegation_rows_before: list[tuple] | None = None
    delegation_columns_before: list[str] | None = None

    for name in EXPECTED_TAIL:
        path = MIGRATIONS / name
        name = path.name
        sql = path.read_text(encoding="utf-8")

        if name == "0036_operational_organizational_scope.sql":
            # Seed synthetic legacy rows before the historical scope migration
            # to prove its employee-derived backfill across all five record sets.
            db.execute(
                """
                INSERT INTO employees (
                    id, job_number, name, pin_hash, created_at,
                    organization_id, branch_id, department_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "migration-test-employee",
                    "MIGRATION-TEST",
                    "Migration Test",
                    "synthetic-pin-hash",
                    "2026-12-04T00:00:00Z",
                    "org-default",
                    "branch-test",
                    "department-test",
                ),
            )
            db.execute(
                """
                INSERT INTO attendance (
                    id, employee_id, job_number, employee_name, type, timestamp,
                    lat, lng, distance_meters, device_id, ip, qr_code, location_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "scope-backfill-row",
                    "migration-test-employee",
                    "MIGRATION-TEST",
                    "Migration Test",
                    "check_in",
                    "2026-12-04T00:00:00Z",
                    0.0,
                    0.0,
                    0.0,
                    "synthetic-device",
                    "127.0.0.1",
                    "synthetic-qr",
                    None,
                ),
            )
            db.execute(
                """
                INSERT INTO daily_attendance_status (
                    attendance_day, employee_id, status, schedule_type, computed_at
                ) VALUES ('2026-12-04', 'migration-test-employee', 'PRESENT', 'ADMIN', '2026-12-04')
                """
            )
            db.execute(
                """
                INSERT INTO requests (
                    id, employee_id, employee_name, job_number, type, status, created_at
                ) VALUES (
                    'scope-request-row', 'migration-test-employee', 'Migration Test',
                    'MIGRATION-TEST', 'permission', 'pending', '2026-12-04'
                )
                """
            )
            db.execute(
                """
                INSERT INTO audit (
                    id, employee_id, job_number, actor_name, action, result,
                    timestamp, device_id, ip
                ) VALUES (
                    'scope-audit-row', 'migration-test-employee', 'MIGRATION-TEST',
                    'Migration Test', 'synthetic', 'success', '2026-12-04',
                    'synthetic-device', '127.0.0.1'
                )
                """
            )
            db.execute(
                """
                INSERT INTO escape_events (
                    id, employee_id, job_number, employee_name, status, timestamp, created_at
                ) VALUES (
                    'scope-escape-row', 'migration-test-employee', 'MIGRATION-TEST',
                    'Migration Test', 'escaped', '2026-12-04', '2026-12-04'
                )
                """
            )
            db.executescript(sql)
            scoped = db.execute(
                """
                SELECT organization_id, branch_id, department_id
                FROM attendance WHERE id = 'scope-backfill-row'
                """
            ).fetchone()
            require(
                scoped == ("org-default", "branch-test", "department-test"),
                f"0036 organizational scope backfill mismatch: {scoped}",
            )
            for table, row_id in (
                ("daily_attendance_status", ("2026-12-04", "migration-test-employee")),
                ("requests", "scope-request-row"),
                ("audit", "scope-audit-row"),
                ("escape_events", "scope-escape-row"),
            ):
                if table == "daily_attendance_status":
                    row = db.execute(
                        "SELECT organization_id, branch_id, department_id FROM daily_attendance_status WHERE attendance_day=? AND employee_id=?",
                        row_id,
                    ).fetchone()
                else:
                    row = db.execute(
                        f'SELECT organization_id, branch_id, department_id FROM "{table}" WHERE id=?',
                        (row_id,),
                    ).fetchone()
                require(
                    row == ("org-default", "branch-test", "department-test"),
                    f"0036 organizational scope backfill mismatch for {table}: {row}",
                )
            for table in (
                "attendance",
                "daily_attendance_status",
                "requests",
                "audit",
                "escape_events",
            ):
                columns = set(table_columns(db, table))
                require(
                    {"organization_id", "branch_id", "department_id"} <= columns,
                    f"0036 did not add all scope columns to {table}",
                )
            expected_indexes = {
                "idx_attendance_org_scope",
                "idx_daily_status_org_scope",
                "idx_requests_org_scope",
                "idx_audit_org_scope",
                "idx_escape_events_org_scope",
            }
            actual_indexes = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                )
            }
            require(
                expected_indexes <= actual_indexes,
                f"0036 scope indexes missing: {sorted(expected_indexes - actual_indexes)}",
            )
            expected_triggers = {
                "trg_attendance_scope_insert",
                "trg_attendance_scope_employee_update",
                "trg_daily_status_scope_insert",
                "trg_requests_scope_insert",
                "trg_requests_scope_employee_update",
                "trg_audit_scope_insert",
                "trg_escape_scope_insert",
            }
            actual_triggers = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='trigger'"
                )
            }
            require(
                expected_triggers <= actual_triggers,
                f"0036 scope triggers missing: {sorted(expected_triggers - actual_triggers)}",
            )
            print("0036 operational organizational scope: schema, backfill, indexes, triggers OK.")
            continue

        if name == "0040_attendance_challenge_idempotency.sql":
            # Execute the ALTER first, seed unique synthetic challenge IDs, and
            # prove the dataset is duplicate-free before creating the unique index.
            alter_sql, index_sql = sql.split("CREATE UNIQUE INDEX", 1)
            db.executescript(alter_sql)
            insert_attendance(db, "challenge-row-1", "challenge-test-1")
            insert_attendance(db, "challenge-row-2", "challenge-test-2")
            duplicates = db.execute(
                """
                SELECT challenge_id, COUNT(*)
                FROM attendance
                WHERE challenge_id IS NOT NULL
                GROUP BY challenge_id
                HAVING COUNT(*) > 1
                """
            ).fetchall()
            require(not duplicates, f"Duplicate challenge IDs before unique index: {duplicates}")
            db.executescript("CREATE UNIQUE INDEX" + index_sql)
            try:
                insert_attendance(db, "challenge-row-duplicate", "challenge-test-1")
            except sqlite3.IntegrityError:
                pass
            else:
                raise AssertionError("0040 unique challenge index allowed a duplicate challenge_id")
            print("0040 attendance challenge idempotency: duplicate precheck and unique index OK.")
            continue

        if name == "0046_hr_approval_delegation_history.sql":
            db.executemany(
                """
                INSERT INTO hr_leave_approval_delegations (
                    id, request_id, approval_sequence, from_approver_id,
                    to_approver_id, reason, starts_at, ends_at, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        "delegation-active",
                        "synthetic-request",
                        1,
                        "approver-a",
                        "delegate-a",
                        "synthetic active record",
                        "2026-12-04T00:00:00Z",
                        None,
                        "active",
                        "2026-12-04T00:00:00Z",
                    ),
                    (
                        "delegation-revoked",
                        "synthetic-request",
                        1,
                        "approver-a",
                        "delegate-b",
                        "synthetic revoked record",
                        "2026-12-03T00:00:00Z",
                        "2026-12-03T01:00:00Z",
                        "revoked",
                        "2026-12-03T00:00:00Z",
                    ),
                    (
                        "delegation-expired",
                        "synthetic-request",
                        1,
                        "approver-a",
                        "delegate-c",
                        "synthetic expired record",
                        "2026-12-02T00:00:00Z",
                        "2026-12-02T01:00:00Z",
                        "expired",
                        "2026-12-02T00:00:00Z",
                    ),
                ],
            )
            delegation_columns_before = table_columns(db, "hr_leave_approval_delegations")
            delegation_rows_before = db.execute(
                "SELECT * FROM hr_leave_approval_delegations ORDER BY id"
            ).fetchall()
            delegation_before = index_details(db, "hr_leave_approval_delegations")
            db.executescript(sql)

            columns_after = table_columns(db, "hr_leave_approval_delegations")
            rows_after = db.execute(
                "SELECT * FROM hr_leave_approval_delegations ORDER BY id"
            ).fetchall()
            indexes_after = index_details(db, "hr_leave_approval_delegations")
            require(
                columns_after == delegation_columns_before,
                f"0046 changed delegation columns: before={delegation_columns_before}, after={columns_after}",
            )
            require(
                rows_after == delegation_rows_before,
                f"0046 lost or changed delegation rows: before={delegation_rows_before}, after={rows_after}",
            )
            require(
                len(rows_after) == len(delegation_rows_before or []),
                "0046 changed the number of delegation rows",
            )
            old_target = (delegation_before or {}).get("idx_hr_leave_delegations_target")
            new_target = indexes_after.get("idx_hr_leave_delegations_target")
            require(old_target is not None and new_target is not None, "0046 did not preserve the target index")
            require(
                old_target["columns"] == new_target["columns"],
                "0046 changed target index columns",
            )
            active_index = indexes_after.get("idx_hr_leave_delegations_one_active")
            require(active_index is not None, "0046 active-delegation unique index is missing")
            require(
                active_index["unique"] == 1
                and active_index["partial"] == 1
                and active_index["columns"] == ["request_id", "approval_sequence"],
                f"0046 active-delegation index is incorrect: {active_index}",
            )
            multiple_active = db.execute(
                """
                SELECT request_id, approval_sequence, COUNT(*)
                FROM hr_leave_approval_delegations
                WHERE status='active'
                GROUP BY request_id, approval_sequence
                HAVING COUNT(*) > 1
                """
            ).fetchall()
            require(not multiple_active, f"0046 left duplicate active delegations: {multiple_active}")
            try:
                db.execute(
                    """
                    INSERT INTO hr_leave_approval_delegations (
                        id, request_id, approval_sequence, from_approver_id,
                        to_approver_id, reason, starts_at, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
                    """,
                    (
                        "delegation-second-active",
                        "synthetic-request",
                        1,
                        "approver-a",
                        "delegate-d",
                        "must be rejected",
                        "2026-12-04T02:00:00Z",
                        "2026-12-04T02:00:00Z",
                    ),
                )
            except sqlite3.IntegrityError:
                pass
            else:
                raise AssertionError("0046 allowed two active delegations for the same request sequence")
            print(
                "0046 delegation history: row count/data, columns, indexes and active uniqueness OK."
            )
            continue

        if name == "0051_remove_redundant_indexes.sql":
            # Seed the exact duplicate indexes observed in production, then
            # verify forward migration, manual rollback, and forward re-apply.
            canonical_indexes = [
                "CREATE INDEX IF NOT EXISTS idx_employee_device_fingerprint ON employees(device_fingerprint)",
                "CREATE INDEX IF NOT EXISTS idx_violations_employee ON violations(employee_id, occurred_at DESC)",
                "CREATE INDEX IF NOT EXISTS idx_attendance_time ON attendance(timestamp DESC)",
            ]
            for statement in canonical_indexes:
                db.execute(statement)
            duplicate_indexes = [
                "CREATE INDEX IF NOT EXISTS idx_auth_sessions_active ON auth_sessions(token_hash, revoked_at)",
                "CREATE INDEX IF NOT EXISTS idx_auth_sessions_revoked ON auth_sessions(token_hash, revoked_at)",
                "CREATE INDEX IF NOT EXISTS idx_employees_device_fingerprint ON employees(device_fingerprint)",
                "CREATE INDEX IF NOT EXISTS v1 ON violations(employee_id, occurred_at DESC)",
                "CREATE INDEX IF NOT EXISTS idx_attendance_timestamp ON attendance(timestamp)",
            ]
            for statement in duplicate_indexes:
                db.execute(statement)
            db.executescript(sql)

            removed = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                )
            }
            expected_removed = {
                "idx_auth_sessions_active",
                "idx_auth_sessions_revoked",
                "idx_employees_device_fingerprint",
                "v1",
                "idx_attendance_timestamp",
            }
            require(
                not (expected_removed & removed),
                "0051 left redundant indexes behind: " + str(sorted(expected_removed & removed)),
            )
            kept = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                )
            }
            required_kept = {
                "idx_employee_device_fingerprint",
                "idx_violations_employee",
                "idx_attendance_time",
            }
            require(
                required_kept <= kept,
                "0051 removed canonical indexes: " + str(sorted(required_kept - kept)),
            )

            auth_indexes = index_details(db, "auth_sessions")
            require(
                any(index["unique"] == 1 and index["columns"] == ["token_hash"] for index in auth_indexes.values()),
                "0051 removed the UNIQUE token_hash access path",
            )
            employee_index = index_details(db, "employees").get("idx_employee_device_fingerprint")
            require(
                employee_index is not None and employee_index["columns"] == ["device_fingerprint"],
                "0051 removed or changed the canonical employee device-fingerprint index: "
                + str(employee_index),
            )

            violation_plan = " ".join(
                str(row[3])
                for row in db.execute(
                    "EXPLAIN QUERY PLAN SELECT * FROM violations WHERE employee_id='synthetic' ORDER BY occurred_at DESC LIMIT 50"
                )
            )
            require(
                "idx_violations_employee" in violation_plan
                and "TEMP B-TREE" not in violation_plan.upper(),
                "0051 worsened the violations query plan: " + violation_plan,
            )
            attendance_plan = " ".join(
                str(row[3])
                for row in db.execute(
                    "EXPLAIN QUERY PLAN SELECT * FROM attendance WHERE timestamp >= '2026-12-04' AND timestamp < '2026-12-05' ORDER BY timestamp DESC"
                )
            )
            require(
                "idx_attendance_time" in attendance_plan,
                "0051 removed the canonical attendance timestamp access path: " + attendance_plan,
            )

            rollback_path = MIGRATIONS.parent / "rollback" / "0051_remove_redundant_indexes.rollback.sql"
            require(rollback_path.is_file(), "0051 manual rollback SQL is missing")
            db.executescript(rollback_path.read_text(encoding="utf-8"))
            restored = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                )
            }
            require(
                expected_removed <= restored,
                "0051 rollback did not restore every removed index: "
                + str(sorted(expected_removed - restored)),
            )
            db.executescript(sql)
            final_indexes = {
                str(row[0])
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                )
            }
            require(
                not (expected_removed & final_indexes),
                "0051 forward re-apply failed after rollback",
            )

            stage_cleanup = stage_dir / "0051_remove_redundant_indexes.sql"
            require(stage_cleanup.is_file(), "Missing staged 0051 redundant-index migration")
            require(
                stage_cleanup.read_text(encoding="utf-8") == sql,
                "0051 production/stage migrations differ",
            )
            print("0051 redundant indexes: query plans, rollback and re-apply OK.")
            continue

        if name == "0052_daily_roster_documents.sql":
            db.executescript(sql)
            stage_issue = stage_dir / name
            require(stage_issue.is_file(), "Missing staged 0052 daily-roster documents migration")
            require(
                stage_issue.read_text(encoding="utf-8") == sql,
                "0052 production/stage migrations differ",
            )
            first = db.execute(
                "INSERT INTO daily_roster_documents(roster_month,specialty,snapshot_json,issued_at,issued_by) "
                "VALUES('2026-12','اختبار','{}','2026-12-12T00:00:00Z','owner-1') "
                "RETURNING id"
            ).fetchone()
            second = db.execute(
                "INSERT INTO daily_roster_documents(roster_month,specialty,snapshot_json,issued_at,issued_by) "
                "VALUES('2026-12','اختبار','{}','2026-12-12T00:01:00Z','owner-1') "
                "RETURNING id"
            ).fetchone()
            first_number = db.execute(
                "SELECT document_number FROM daily_roster_documents WHERE id=?", (first[0],)
            ).fetchone()[0]
            second_number = db.execute(
                "SELECT document_number FROM daily_roster_documents WHERE id=?", (second[0],)
            ).fetchone()[0]
            require(
                first_number == f"HADIR-DYR-{int(first[0]):08d}"
                and second_number == f"HADIR-DYR-{int(second[0]):08d}"
                and first_number != second_number,
                "0052 did not derive unique document numbers from persistent record IDs",
            )
            expect_trigger_rejection(
                db,
                "UPDATE daily_roster_documents SET snapshot_json='{}' WHERE id=?",
                (first[0],),
                "0052 issued-document immutability",
            )
            expect_trigger_rejection(
                db,
                "DELETE FROM daily_roster_documents WHERE id=?",
                (first[0],),
                "0052 issued-document retention",
            )
            print("0052 daily-roster documents: unique record-bound serials and immutable snapshots OK.")
            continue

        if name == "0053_daily_roster_document_cancellations.sql":
            db.executescript(sql)
            stage_cancellation = stage_dir / name
            require(stage_cancellation.is_file(), "Missing staged 0053 daily-roster cancellation migration")
            require(
                stage_cancellation.read_text(encoding="utf-8") == sql,
                "0053 production/stage migrations differ",
            )
            document_id = db.execute(
                "INSERT INTO daily_roster_documents(roster_month,specialty,snapshot_json,issued_at,issued_by) "
                "VALUES('2026-12','اختبار','{}','2026-12-12T00:02:00Z','owner-1') RETURNING id"
            ).fetchone()[0]
            db.execute(
                "INSERT INTO daily_roster_document_cancellations(document_id,cancelled_at,cancelled_by,reason) "
                "VALUES(?,?,?,?)",
                (document_id, "2026-12-12T00:03:00Z", "owner-1", "اختبار إلغاء"),
            )
            cancelled = db.execute(
                "SELECT cancelled_by,reason FROM daily_roster_document_cancellations WHERE document_id=?",
                (document_id,),
            ).fetchone()
            require(cancelled == ("owner-1", "اختبار إلغاء"), "0053 cancellation record was not retained")
            expect_trigger_rejection(
                db,
                "UPDATE daily_roster_document_cancellations SET reason='changed' WHERE document_id=?",
                (document_id,),
                "0053 cancellation immutability",
            )
            expect_trigger_rejection(
                db,
                "DELETE FROM daily_roster_document_cancellations WHERE document_id=?",
                (document_id,),
                "0053 cancellation retention",
            )
            print("0053 daily-roster document cancellations: append-only audit records OK.")
            continue

        if name == "0054_notification_preferences_and_roster_approval.sql":
            db.executescript(sql)
            stage_notifications = stage_dir / name
            require(stage_notifications.is_file(), "Missing staged 0054 notification settings migration")
            require(
                stage_notifications.read_text(encoding="utf-8") == sql,
                "0054 production/stage migrations differ",
            )
            rules = db.execute(
                "SELECT event_key,enabled,recipients_json FROM notification_preferences ORDER BY event_key"
            ).fetchall()
            require(len(rules) == 7, "0054 must seed all seven notification event rules")
            require(
                all(row[1] == 1 and json.loads(row[2]) for row in rules),
                "0054 notification defaults must be enabled with recipients",
            )
            db.execute(
                "INSERT INTO daily_roster_approval_state(roster_month,status,specialties_json,snapshot_hash,deadline_at,updated_at) "
                "VALUES('2026-12','pending','[\"تمريض\"]','snapshot-1','2026-11-30T15:00:00Z','2026-11-01T00:00:00Z')"
            )
            db.execute(
                "INSERT INTO daily_roster_approval_events(id,roster_month,action,actor_id,actor_role,reason,snapshot_hash,created_at) "
                "VALUES('approval-event-1','2026-12','submitted','manager-1','manager','','snapshot-1','2026-11-01T00:00:00Z')"
            )
            expect_trigger_rejection(
                db,
                "UPDATE daily_roster_approval_events SET reason='changed' WHERE id='approval-event-1'",
                (),
                "0054 approval event immutability",
            )
            expect_trigger_rejection(
                db,
                "DELETE FROM daily_roster_approval_events WHERE id='approval-event-1'",
                (),
                "0054 approval event retention",
            )
            try:
                db.execute(
                    "INSERT INTO daily_roster_approval_state(roster_month,status,specialties_json,snapshot_hash,deadline_at,updated_at) "
                    "VALUES('2026-13','pending','[]','bad','2026-12-31T15:00:00Z','2026-12-01T00:00:00Z')"
                )
            except sqlite3.IntegrityError:
                pass
            else:
                raise AssertionError("0054 accepted an invalid roster month")
            print("0054 notification preferences and roster approval: defaults, month validation and append-only history OK.")
            continue

        try:
            db.executescript(sql)
        except sqlite3.Error as error:
            raise RuntimeError(f"Migration failed in synthetic baseline: {name}: {error}") from error

    # Verify the durable notification outbox schema and production/stage parity.
    stage_outbox = stage_dir / "0047_durable_notification_outbox.sql"
    production_outbox = MIGRATIONS / "0047_durable_notification_outbox.sql"
    require(stage_outbox.is_file(), "Missing staged 0047 notification outbox migration")
    require(
        stage_outbox.read_text(encoding="utf-8") == production_outbox.read_text(encoding="utf-8"),
        "0047 production/stage notification outbox migrations differ",
    )
    outbox_columns = set(table_columns(db, "notification_outbox"))
    required_outbox_columns = {
        "id", "notification_id", "subscription_id", "payload_json", "status",
        "attempts", "available_at", "lease_token", "lease_until",
        "delivered_at", "dead_lettered_at", "last_error", "created_at", "updated_at",
    }
    require(
        required_outbox_columns <= outbox_columns,
        f"0047 notification outbox columns missing: {sorted(required_outbox_columns - outbox_columns)}",
    )
    outbox_indexes = index_details(db, "notification_outbox")
    require(
        "idx_notification_outbox_due" in outbox_indexes
        and outbox_indexes["idx_notification_outbox_due"]["columns"]
        == ["status", "available_at", "lease_until", "created_at"],
        f"0047 due index is incorrect: {outbox_indexes}",
    )
    db.execute(
        "INSERT INTO notifications(id,recipient_id,user_id,title,body,message,severity,type,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        ("notification-outbox-migration-test", "outbox-user", "outbox-user", "Test", "Body", "Body", "info", "info", "2026-12-05"),
    )
    db.execute(
        "INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
        ("outbox-subscription-test", "outbox-user", "https://push.example.test/sub", "p256dh", "auth", "2026-12-05", "2026-12-05"),
    )
    db.execute(
        """
        INSERT INTO notification_outbox
          (id,notification_id,subscription_id,payload_json,status,attempts,available_at,created_at,updated_at)
        SELECT 'outbox-migration-row', ?, id, '{"title":"Test","body":"Body"}', 'pending', 0, ?, ?, ?
        FROM push_subscriptions WHERE user_id=?
        """,
        ("notification-outbox-migration-test", "2026-12-05", "2026-12-05", "2026-12-05", "outbox-user"),
    )
    require(
        db.execute("SELECT COUNT(*) FROM notification_outbox WHERE id='outbox-migration-row'").fetchone()[0] == 1,
        "0047 did not allow a valid durable notification delivery row",
    )
    print("0047 durable notification outbox schema, due index and production/stage parity: OK.")

    # Verify the durable attendance-derivative rebuild queue and production/stage parity.
    stage_rebuild_queue = stage_dir / "0048_attendance_derivative_rebuild_queue.sql"
    production_rebuild_queue = MIGRATIONS / "0048_attendance_derivative_rebuild_queue.sql"
    require(stage_rebuild_queue.is_file(), "Missing staged 0048 attendance rebuild queue migration")
    require(
        stage_rebuild_queue.read_text(encoding="utf-8") == production_rebuild_queue.read_text(encoding="utf-8"),
        "0048 production/stage attendance rebuild queue migrations differ",
    )
    rebuild_queue_columns = set(table_columns(db, "attendance_derivative_rebuild_queue"))
    required_rebuild_queue_columns = {
        "id", "dedupe_key", "event_id", "employee_id", "attendance_day", "reason",
        "actor_id", "actor_name", "actor_role", "provenance_json", "status", "attempts",
        "available_at", "claimed_at", "completed_at", "last_error", "created_at", "updated_at",
    }
    require(
        required_rebuild_queue_columns <= rebuild_queue_columns,
        "0048 attendance rebuild queue columns missing: "
        + str(sorted(required_rebuild_queue_columns - rebuild_queue_columns)),
    )
    rebuild_queue_indexes = index_details(db, "attendance_derivative_rebuild_queue")
    expected_rebuild_queue_indexes = {
        "idx_attendance_derivative_queue_ready": ["status", "available_at", "created_at"],
        "idx_attendance_derivative_queue_employee_day": ["employee_id", "attendance_day"],
        "idx_attendance_derivative_queue_event": ["event_id"],
    }
    for index_name, columns in expected_rebuild_queue_indexes.items():
        require(
            index_name in rebuild_queue_indexes
            and rebuild_queue_indexes[index_name]["columns"] == columns,
            f"0048 attendance rebuild queue index is incorrect: {index_name}={rebuild_queue_indexes}",
        )
    db.execute(
        """
        INSERT INTO attendance_derivative_rebuild_queue (
          id, dedupe_key, event_id, employee_id, attendance_day, reason,
          actor_id, actor_name, actor_role, provenance_json, status, attempts,
          available_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, ?)
        """,
        (
            "attendance-rebuild-migration-test",
            "attendance-rebuild-migration-test-key",
            "attendance-event-migration-test",
            "migration-test-employee",
            "2026-12-05",
            "migration test",
            "migration-test-actor",
            "Migration Test",
            "owner",
            '{"source":"migration-test"}',
            "2026-12-05",
            "2026-12-05",
            "2026-12-05",
        ),
    )
    queue_row = db.execute(
        "SELECT status, attempts, provenance_json FROM attendance_derivative_rebuild_queue WHERE id=?",
        ("attendance-rebuild-migration-test",),
    ).fetchone()
    require(
        queue_row == ("PENDING", 0, '{"source":"migration-test"}'),
        f"0048 attendance rebuild queue row mismatch: {queue_row}",
    )
    print("0048 attendance derivative rebuild queue schema, indexes and production/stage parity: OK.")

    # Verify the permission-minute columns added by 0044 (renumbered from 0043).
    fact_columns = set(table_columns(db, "attendance_reporting_facts"))
    required_fact_columns = {
        "permission_minutes",
        "hourly_leave_minutes",
        "approved_excused_minutes",
    }
    require(
        required_fact_columns <= fact_columns,
        f"0044 attendance fact columns missing: {sorted(required_fact_columns - fact_columns)}",
    )
    print("0044 attendance excused-minute columns: OK.")

    stage_review_context = stage_dir / "0066_request_review_audit_context.sql"
    require(stage_review_context.is_file(), "Missing staged 0066 request review audit context migration")
    require(
        stage_review_context.read_text(encoding="utf-8")
        == (MIGRATIONS / "0066_request_review_audit_context.sql").read_text(encoding="utf-8"),
        "0066 production and stage migrations differ",
    )
    db.execute(
        "INSERT INTO request_review_audit(id,request_id,decision,reviewer_id,reviewed_at) VALUES(?,?,?,?,?)",
        ("review-audit-legacy", "review-audit-legacy-request", "approved", "legacy-reviewer", "2026-12-01T00:00:00.000Z"),
    )
    db.executescript((MIGRATIONS / "0066_request_review_audit_context.sql").read_text(encoding="utf-8"))
    preserved_review = db.execute(
        "SELECT decision,reviewer_id,reviewed_at FROM request_review_audit WHERE id=?",
        ("review-audit-legacy",),
    ).fetchone()
    require(
        preserved_review == ("approved", "legacy-reviewer", "2026-12-01T00:00:00.000Z"),
        f"0066 rewrote existing request review history: {preserved_review}",
    )
    review_context_columns = set(table_columns(db, "request_review_audit_context"))
    require(
        {"id", "request_id", "previous_status", "next_status", "reason", "actor_id", "actor_role", "created_at"}
        <= review_context_columns,
        "0066 request review audit context columns are incomplete",
    )

    # Seed rows and prove all immutability triggers introduced by the tail work.
    immutable_rows = [
        (
            "employee_lifecycle_events",
            "employee-lifecycle-test",
            """
            INSERT INTO employee_lifecycle_events (
                id, employee_id, event_type, effective_date, reason, created_by, created_at
            ) VALUES (?, 'migration-test-employee', 'HIRE', '2026-12-04', 'test', 'test', '2026-12-04')
            """,
        ),
        (
            "settings_audit_log",
            "settings-audit-test",
            """
            INSERT INTO settings_audit_log (
                id, setting_key, actor_id, actor_role, reason, changed_at
            ) VALUES (?, 'synthetic.setting', 'test', 'owner', 'test', '2026-12-04')
            """,
        ),
        (
            "request_review_audit",
            "request-review-test",
            """
            INSERT INTO request_review_audit (
                id, request_id, decision, reviewer_id, reviewed_at
            ) VALUES (?, 'synthetic-request-review', 'approved', 'test', '2026-12-04')
            """,
        ),
        (
            "request_review_audit_context",
            "request-review-context-test",
            """
            INSERT INTO request_review_audit_context (
                id, request_id, previous_status, next_status, reason, actor_id, actor_role, created_at
            ) VALUES (?, 'synthetic-request-review-context', 'pending', 'approved', 'test', 'test', 'owner', '2026-12-04')
            """,
        ),
        (
            "hr_leave_request_events",
            "hr-leave-event-test",
            """
            INSERT INTO hr_leave_request_events (
                id, request_id, to_status, actor_id, idempotency_key, created_at
            ) VALUES (?, 'synthetic-request-event', 'approved', 'test', 'synthetic-event-key', '2026-12-04')
            """,
        ),
        (
            "request_time_intervals",
            "request-time-interval-test",
            """
            INSERT INTO request_time_intervals (
                id, request_id, employee_id, start_at, end_at, timezone, created_at
            ) VALUES (?, 'synthetic-interval-request', 'migration-test-employee',
                      '2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z', 'UTC', '2026-12-04')
            """,
        ),
        (
            "enterprise_audit_log",
            "enterprise-audit-test",
            """
            INSERT INTO enterprise_audit_log (
                id, actor_id, actor_name, action, subject, detail, timestamp
            ) VALUES (?, 'test', 'test', 'test', 'test', '{}', '2026-12-04')
            """,
        ),
    ]

    for table, row_id, insert_sql in immutable_rows:
        db.execute(insert_sql, (row_id,))
        expect_trigger_rejection(
            db,
            f'UPDATE "{table}" SET id=id WHERE id=?',
            (row_id,),
            f"{table} update",
        )
        expect_trigger_rejection(
            db,
            f'DELETE FROM "{table}" WHERE id=?',
            (row_id,),
            f"{table} delete",
        )
        require(
            db.execute(f'SELECT COUNT(*) FROM "{table}" WHERE id=?', (row_id,)).fetchone()[0] == 1,
            f"{table} immutable row was lost",
        )

    trigger_names = {
        str(row[0])
        for row in db.execute("SELECT name FROM sqlite_master WHERE type='trigger'")
    }
    expected_immutable_triggers = {
        "employee_lifecycle_immutable_update",
        "employee_lifecycle_immutable_delete",
        "settings_audit_log_immutable_update",
        "settings_audit_log_immutable_delete",
        "request_review_audit_immutable_update",
        "request_review_audit_immutable_delete",
        "request_review_audit_context_immutable_update",
        "request_review_audit_context_immutable_delete",
        "hr_leave_request_events_immutable_update",
        "hr_leave_request_events_immutable_delete",
        "request_time_intervals_immutable_update",
        "request_time_intervals_immutable_delete",
        "enterprise_audit_log_immutable_update",
        "enterprise_audit_log_immutable_delete",
    }
    require(
        expected_immutable_triggers <= trigger_names,
        f"Missing immutability triggers: {sorted(expected_immutable_triggers - trigger_names)}",
    )

    require("phone" in table_columns(db, "employees"), "0050 did not add employees.phone")
    stage_concurrency = stage_dir / "0064_employee_edit_concurrency.sql"
    require(stage_concurrency.is_file(), "Missing staged 0064 employee concurrency migration")
    require(
        stage_concurrency.read_text(encoding="utf-8")
        == (MIGRATIONS / "0064_employee_edit_concurrency.sql").read_text(encoding="utf-8"),
        "0064 production and stage migrations differ",
    )

    integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
    require(integrity == "ok", f"SQLite integrity_check failed: {integrity}")
    fk_violations = db.execute("PRAGMA foreign_key_check").fetchall()
    require(not fk_violations, f"SQLite foreign_key_check failed: {fk_violations[:10]}")

    print(
        f"Synthetic production-schema baseline plus {len(EXPECTED_TAIL)} migrations passed; "
        "0036-0048 collision resolved; integrity_check=ok; foreign_key_check=clean."
    )
    db.close()


if __name__ == "__main__":
    main()
