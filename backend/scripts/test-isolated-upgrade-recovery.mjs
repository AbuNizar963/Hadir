#!/usr/bin/env node
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = resolve(import.meta.dirname, "..");
const migration = (name) => readFileSync(join(root, "migrations", name), "utf8");
const stageMigration = (name) => readFileSync(join(root, "migrations-stage", name), "utf8");
const dir = mkdtempSync(join(tmpdir(), "hadir-org-recovery-"));
const path = join(dir, "db.sqlite");
const backupPath = join(dir, "backup.sqlite");
const open = (file) => {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON");
  return db;
};
const assert = (value, message) => {
  if (!value) throw new Error(message);
};
const assertThrows = (run, message) => {
  let blocked = false;
  try {
    run();
  } catch {
    blocked = true;
  }
  assert(blocked, message);
};

const mirroredMigrations = [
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
];
for (const name of mirroredMigrations) {
  assert(migration(name) === stageMigration(name), `stage migration drift: ${name}`);
}

try {
  const db = open(path);

  // Minimal pre-existing production-shaped tables and representative rows.
  db.exec(`
    CREATE TABLE employees (
      id TEXT PRIMARY KEY,
      job_number TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE admin_accounts (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE daily_attendance_status (
      attendance_day TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      status TEXT NOT NULL,
      check_in_at TEXT,
      check_out_at TEXT,
      PRIMARY KEY (attendance_day, employee_id)
    );
    CREATE TABLE attendance_reporting_facts (
      attendance_day TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      status TEXT NOT NULL,
      check_in_at TEXT,
      check_out_at TEXT,
      open INTEGER NOT NULL DEFAULT 0,
      exception_code TEXT
    );
    CREATE TABLE attendance (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      type TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE TABLE attendance_challenges (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      type TEXT NOT NULL,
      qr_code TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      location_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE TABLE requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE audit (
      id TEXT PRIMARY KEY,
      employee_id TEXT,
      timestamp TEXT NOT NULL
    );
    CREATE TABLE escape_events (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    INSERT INTO employees(id, job_number, name) VALUES ('employee-1', '1001', 'Test Employee');
    INSERT INTO admin_accounts(id, username, password_hash, name, role)
      VALUES ('admin-1', 'manager', 'hash', 'Test Manager', 'manager');
    INSERT INTO attendance(id, employee_id, type, timestamp)
      VALUES ('scope-attendance-1', 'employee-1', 'check-in', '2026-10-19T06:00:00.000Z');
    INSERT INTO requests(id, employee_id, created_at)
      VALUES ('scope-request-1', 'employee-1', '2026-10-19T06:00:00.000Z');
    INSERT INTO audit(id, employee_id, timestamp)
      VALUES ('scope-audit-1', 'employee-1', '2026-10-19T06:00:00.000Z');
    INSERT INTO escape_events(id, employee_id, timestamp)
      VALUES ('scope-escape-1', 'employee-1', '2026-10-19T06:00:00.000Z');
    INSERT INTO daily_attendance_status(attendance_day, employee_id, status, check_in_at)
      VALUES ('2026-10-19', 'employee-1', 'OPEN', '2026-10-19T06:00:00.000Z');
    INSERT INTO daily_attendance_status(attendance_day, employee_id, status)
      VALUES ('2026-10-18', 'employee-1', 'OPEN');
    INSERT INTO attendance_reporting_facts(attendance_day, employee_id, status, check_in_at, open, exception_code)
      VALUES ('2026-10-19', 'employee-1', 'OPEN', '2026-10-19T06:00:00.000Z', 1, 'MISSING_CHECKOUT');
    INSERT INTO attendance_reporting_facts(attendance_day, employee_id, status, open)
      VALUES ('2026-10-18', 'employee-1', 'OPEN', 1);
  `);

  // Simulate the three migrations already applied to production.
  db.exec(migration("0031_leave_scope_foundation.sql"));
  db.exec(migration("0032_admin_scope_foundation.sql"));
  db.exec(migration("0035_organizational_reference_model.sql"));

  // Simulate the currently pending migrations, without replaying 0031/0032/0035.
  for (const name of [
    "0027_normalize_stale_open_daily_status.sql",
    "0028_attendance_challenges.sql",
    "0029_enterprise_attendance_engine.sql",
    "0030_hr_leave_foundation.sql",
    "0033_hr_leave_attachments.sql",
    "0034_hr_approval_delegation_escalation.sql",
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
  ]) {
    db.exec(migration(name));
  }
  assert(
    db.prepare("SELECT organization_id FROM attendance WHERE id='scope-attendance-1'").get()?.organization_id === "org-default",
    "operational attendance organization scope backfill missing",
  );
  assert(
    db.prepare("SELECT organization_id FROM requests WHERE id='scope-request-1'").get()?.organization_id === "org-default",
    "operational request organization scope backfill missing",
  );
  assert(
    db.prepare("SELECT organization_id FROM audit WHERE id='scope-audit-1'").get()?.organization_id === "org-default",
    "operational audit organization scope backfill missing",
  );
  assert(
    db.prepare("SELECT organization_id FROM escape_events WHERE id='scope-escape-1'").get()?.organization_id === "org-default",
    "operational escape-event organization scope backfill missing",
  );


  db.exec(`
    INSERT INTO hr_leave_approval_delegations
      (id,request_id,approval_sequence,from_approver_id,to_approver_id,reason,starts_at,status,created_at)
    VALUES
      ('delegation-revoked-1','recovery-request',1,'manager-1','manager-2','first','2026-01-01T00:00:00Z','revoked','2026-01-01T00:00:00Z'),
      ('delegation-revoked-2','recovery-request',1,'manager-1','manager-3','second','2026-01-02T00:00:00Z','revoked','2026-01-02T00:00:00Z');
  `);
  assert(
    db.prepare("SELECT COUNT(*) AS count FROM hr_leave_approval_delegations WHERE status='revoked'").get()?.count === 2,
    "delegation history must allow repeated revocations for the same approval step",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_hr_leave_delegations_one_active'").get()?.name === "idx_hr_leave_delegations_one_active",
    "one-active-delegation index missing",
  );

  assert(
    db.prepare("SELECT organization_id FROM employees WHERE id='employee-1'").get()?.organization_id === "org-default",
    "employee organization backfill missing",
  );
  assert(
    db.prepare("SELECT organization_id FROM admin_accounts WHERE id='admin-1'").get()?.organization_id === "org-default",
    "admin organization backfill missing",
  );
  assert(
    db.prepare("SELECT status FROM daily_attendance_status WHERE attendance_day='2026-10-19'").get()?.status === "PRESENT",
    "OPEN row with check-in was not normalized",
  );
  assert(
    db.prepare("SELECT status FROM daily_attendance_status WHERE attendance_day='2026-10-18'").get()?.status === "INVALID",
    "OPEN row without check-in was not normalized",
  );
  assert(
    db.prepare("SELECT open FROM attendance_reporting_facts WHERE attendance_day='2026-10-19'").get()?.open === 1,
    "reporting fact open flag was not preserved for a missing checkout",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='raw_time_events'").get()?.name === "raw_time_events",
    "enterprise attendance tables missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hr_leave_requests'").get()?.name === "hr_leave_requests",
    "HR leave foundation missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hr_leave_attachments'").get()?.name === "hr_leave_attachments",
    "HR leave attachments missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hr_leave_approval_delegations'").get()?.name === "hr_leave_approval_delegations",
    "approval delegation table missing",
  );

  // Verify every new migration changed the expected schema.
  assert(
    db.prepare("PRAGMA table_info(hr_leave_requests)").all().some((column) => column.name === "completed_at"),
    "leave completion column missing",
  );
  assert(
    db.prepare("PRAGMA table_info(attendance)").all().some((column) => column.name === "challenge_id"),
    "attendance challenge idempotency column missing",
  );
  assert(
    ["permission_minutes", "hourly_leave_minutes", "approved_excused_minutes"].every((name) => db.prepare("PRAGMA table_info(attendance_reporting_facts)").all().some((column) => column.name === name)),
    "attendance excused-minute columns missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_hr_leave_attachments_expiry'").get()?.name === "idx_hr_leave_attachments_expiry",
    "attachment retention index missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings_audit_log'").get()?.name === "settings_audit_log",
    "settings audit table missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='request_review_audit'").get()?.name === "request_review_audit",
    "request review audit table missing",
  );
  assert(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='request_time_intervals'").get()?.name === "request_time_intervals",
    "permission time intervals table missing",
  );
  assert(
    ["hr_leave_request_events_immutable_update", "hr_leave_request_events_immutable_delete", "request_time_intervals_immutable_update", "request_time_intervals_immutable_delete", "enterprise_audit_log_immutable_update", "enterprise_audit_log_immutable_delete"].every((name) => db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name=?").get(name)?.name === name),
    "HR request or permission interval immutability triggers missing",
  );

  // Verify immutable audit and lifecycle records, plus challenge uniqueness.
  db.exec(`
    INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,reason,created_by,created_at)
    VALUES ('lifecycle-1','employee-1','HIRE','2026-01-01','fixture','admin-1',datetime('now'));
    INSERT INTO settings_audit_log(id,setting_key,actor_id,actor_role,reason,changed_at)
    VALUES ('settings-audit-1','timezone','admin-1','owner','fixture',datetime('now'));
    INSERT INTO request_review_audit(id,request_id,decision,reviewer_id,reviewed_at)
    VALUES ('review-audit-1','request-fixture','approved','admin-1',datetime('now'));
    INSERT INTO attendance(id,employee_id,type,timestamp,challenge_id)
    VALUES ('attendance-1','employee-1','check_in',datetime('now'),'challenge-unique-1');
  `);
  assertThrows(
    () => db.prepare("UPDATE employee_lifecycle_events SET reason='changed' WHERE id='lifecycle-1'").run(),
    "employee lifecycle update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM employee_lifecycle_events WHERE id='lifecycle-1'").run(),
    "employee lifecycle delete was not blocked",
  );
  assertThrows(
    () => db.prepare("UPDATE settings_audit_log SET reason='changed' WHERE id='settings-audit-1'").run(),
    "settings audit update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM settings_audit_log WHERE id='settings-audit-1'").run(),
    "settings audit delete was not blocked",
  );
  assertThrows(
    () => db.prepare("UPDATE request_review_audit SET decision='rejected' WHERE id='review-audit-1'").run(),
    "request review audit update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM request_review_audit WHERE id='review-audit-1'").run(),
    "request review audit delete was not blocked",
  );
  assertThrows(
    () => db.prepare("INSERT INTO attendance(id,employee_id,type,timestamp,challenge_id) VALUES ('attendance-2','employee-1','check_in',datetime('now'),'challenge-unique-1')").run(),
    "duplicate attendance challenge id was not blocked",
  );

  // Exercise the attachment FK and the approval-delegation schema.
  db.exec(`
    INSERT INTO hr_leave_requests(
      id, employee_id, leave_type_id, start_at, end_at, requested_minutes,
      reason, status, idempotency_key, created_by, created_at, updated_at
    ) VALUES (
      'request-1', 'employee-1', 'annual', '2026-12-10T08:00:00Z',
      '2026-12-10T16:00:00Z', 480, 'test', 'pending', 'request-key-1',
      'employee-1', datetime('now'), datetime('now')
    );
    INSERT INTO hr_leave_request_events(id,request_id,to_status,reason,actor_id,idempotency_key,created_at)
      VALUES ('leave-event-1','request-1','pending','fixture','employee-1','leave-event-key-1',datetime('now'));
    INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp)
      VALUES ('enterprise-audit-1','employee-1','Fixture','test','request-1','{}',datetime('now'));
    INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at)
      VALUES ('permission-interval-1','request-1','employee-1','2026-12-10T08:00:00Z','2026-12-10T09:00:00Z','Asia/Damascus',datetime('now'));
    INSERT INTO hr_leave_attachments(
      id, request_id, employee_id, object_key, file_name, content_type,
      size_bytes, sha256, uploaded_by, created_at
    ) VALUES (
      'attachment-1', 'request-1', 'employee-1', 'leave-attachments/request-1/file',
      'proof.pdf', 'application/pdf', 1024, 'test-sha256', 'employee-1', datetime('now')
    );
    INSERT INTO hr_leave_approval_delegations(
      id, request_id, approval_sequence, from_approver_id, to_approver_id,
      reason, starts_at, created_at
    ) VALUES (
      'delegation-1', 'request-1', 1, 'admin-1', 'admin-2',
      'test delegation', datetime('now'), datetime('now')
    );
  `);

  assertThrows(
    () => db.prepare("UPDATE hr_leave_request_events SET reason='changed' WHERE id='leave-event-1'").run(),
    "HR leave request event update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM hr_leave_request_events WHERE id='leave-event-1'").run(),
    "HR leave request event delete was not blocked",
  );
  assertThrows(
    () => db.prepare("UPDATE request_time_intervals SET end_at='2026-12-10T10:00:00Z' WHERE id='permission-interval-1'").run(),
    "permission interval update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM request_time_intervals WHERE id='permission-interval-1'").run(),
    "permission interval delete was not blocked",
  );
  assertThrows(
    () => db.prepare("UPDATE enterprise_audit_log SET detail='changed' WHERE id='enterprise-audit-1'").run(),
    "enterprise audit log update was not blocked",
  );
  assertThrows(
    () => db.prepare("DELETE FROM enterprise_audit_log WHERE id='enterprise-audit-1'").run(),
    "enterprise audit log delete was not blocked",
  );

  // Re-run only migrations that are intentionally idempotent.
  for (const name of [
    "0027_normalize_stale_open_daily_status.sql",
    "0028_attendance_challenges.sql",
    "0029_enterprise_attendance_engine.sql",
    "0030_hr_leave_foundation.sql",
    "0033_hr_leave_attachments.sql",
    "0034_hr_approval_delegation_escalation.sql",
    "0035_organizational_reference_model.sql",
    "0038_employee_lifecycle_immutable.sql",
    "0039_hr_leave_attachment_retention.sql",
    "0041_settings_audit_log.sql",
    "0042_requests_review_audit.sql",
    "0043_permission_time_intervals.sql",
    "0045_hr_request_event_immutability.sql",
  ]) {
    db.exec(migration(name));
  }

  db.exec("VACUUM INTO '" + backupPath.replaceAll("'", "''") + "'");
  db.close();

  const restored = open(backupPath);
  // Re-apply only additive migrations whose SQL is explicitly idempotent.
  // Column-add and table-rebuild migrations are intentionally excluded.
  for (const name of [
    "0038_employee_lifecycle_immutable.sql",
    "0039_hr_leave_attachment_retention.sql",
    "0041_settings_audit_log.sql",
    "0042_requests_review_audit.sql",
    "0043_permission_time_intervals.sql",
    "0045_hr_request_event_immutability.sql",
  ]) {
    restored.exec(migration(name));
  }

  assert(
    restored.prepare("SELECT id FROM organizations WHERE id='org-default'").get()?.id === "org-default",
    "organization missing after restore",
  );
  assert(
    restored.prepare("SELECT id FROM hr_leave_attachments WHERE id='attachment-1'").get()?.id === "attachment-1",
    "attachment missing after restore",
  );
  assert(
    restored.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='settings_audit_log_immutable_delete'").get()?.name === "settings_audit_log_immutable_delete",
    "settings audit immutability trigger missing after restore",
  );
  assert(
    restored.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='hr_leave_request_events_immutable_delete'").get()?.name === "hr_leave_request_events_immutable_delete",
    "HR leave request event immutability trigger missing after restore",
  );
  assert(
    restored.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='request_time_intervals_immutable_delete'").get()?.name === "request_time_intervals_immutable_delete",
    "permission interval immutability trigger missing after restore",
  );
  assert(
    restored.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='enterprise_audit_log_immutable_delete'").get()?.name === "enterprise_audit_log_immutable_delete",
    "enterprise audit log immutability trigger missing after restore",
  );
  assert(
    restored.prepare("SELECT completed_at FROM hr_leave_requests WHERE id='request-1'").get()?.completed_at === null,
    "leave completion state missing after restore",
  );
  assert(
    Number(restored.prepare("SELECT COUNT(*) AS count FROM raw_time_events").get()?.count ?? -1) === 0,
    "unexpected raw attendance events in empty test fixture",
  );
  assert(
    restored.prepare("PRAGMA foreign_key_check").all().length === 0,
    "foreign key violations after restore",
  );
  assert(
    restored.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok",
    "SQLite integrity check failed after restore and safe migration replay",
  );
  restored.close();

  console.log("isolated partial-production migration and recovery check: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
