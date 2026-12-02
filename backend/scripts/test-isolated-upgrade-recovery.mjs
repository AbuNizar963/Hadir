#!/usr/bin/env node
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = resolve(import.meta.dirname, "..");
const migrations = (name) => readFileSync(join(root, "migrations", name), "utf8");
const dir = mkdtempSync(join(tmpdir(), "hadir-d1-recovery-"));
const livePath = join(dir, "live.sqlite");
const backupPath = join(dir, "backup.sqlite");

function open(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  return db;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const live = open(livePath);
  live.exec(migrations("0029_enterprise_attendance_engine.sql"));
  live.exec(migrations("0030_hr_leave_foundation.sql"));
  live.exec(`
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
  `);
  live.exec(migrations("0031_leave_scope_foundation.sql"));
  live.exec(migrations("0032_admin_scope_foundation.sql"));
  live.exec("INSERT INTO hr_leave_requests (id, employee_id, leave_type_id, start_at, end_at, requested_minutes, reason, status, idempotency_key, created_by, created_at, updated_at) VALUES ('recovery-fixture', 'employee-1', 'leave-type-1', '2026-01-01T08:00:00Z', '2026-01-01T09:00:00Z', 60, 'backup test', 'pending', 'recovery-fixture', 'employee-1', '2026-01-01', '2026-01-01')");
  live.exec(migrations("0033_hr_leave_attachments.sql"));
  live.exec(migrations("0034_hr_approval_delegation_escalation.sql"));
  live.exec(migrations("0035_organizational_reference_model.sql"));
  live.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
  live.close();

  const restored = open(backupPath);
  restored.exec(migrations("0033_hr_leave_attachments.sql"));
  restored.exec(migrations("0034_hr_approval_delegation_escalation.sql"));
  restored.exec(migrations("0035_organizational_reference_model.sql"));
  const row = restored.prepare("SELECT id FROM hr_leave_requests WHERE id = 'recovery-fixture'").get();
  assert(row?.id === "recovery-fixture", "restored fixture row is missing");
  const table = restored.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hr_leave_attachments'").get();
  assert(table?.name === "hr_leave_attachments", "restored attachment table is missing");
  const index = restored.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_hr_leave_attachments_request'").get();
  assert(index?.name === "idx_hr_leave_attachments_request", "restored attachment index is missing");
  const organization = restored.prepare("SELECT id FROM organizations WHERE id = 'org-default'").get();
  assert(organization?.id === "org-default", "restored organization reference is missing");
  const policy = restored.prepare("SELECT id FROM enterprise_policies WHERE organization_id = 'org-default'").get();
  assert(policy?.id === "policy-org-default", "restored enterprise policy is missing");
  restored.exec(migrations("0033_hr_leave_attachments.sql"));
  restored.exec(migrations("0034_hr_approval_delegation_escalation.sql"));
  restored.exec(migrations("0035_organizational_reference_model.sql"));
  restored.close();
  console.log("isolated upgrade/recovery check: OK");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
