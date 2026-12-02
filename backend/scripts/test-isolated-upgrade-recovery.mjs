#!/usr/bin/env node
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
const root = resolve(import.meta.dirname, "..");
const migration = (name) => readFileSync(join(root, "migrations", name), "utf8");
const dir = mkdtempSync(join(tmpdir(), "hadir-org-recovery-"));
const path = join(dir, "db.sqlite");
const open = (file) => { const db = new DatabaseSync(file); db.exec("PRAGMA foreign_keys=ON"); return db; };
const assert = (value, message) => { if (!value) throw new Error(message); };
try {
  const db = open(path);
  db.exec(migration("0029_enterprise_attendance_engine.sql"));
  db.exec(migration("0030_hr_leave_foundation.sql"));
  db.exec(`CREATE TABLE employees (id TEXT PRIMARY KEY, job_number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active'); CREATE TABLE admin_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);`);
  db.exec(migration("0031_leave_scope_foundation.sql"));
  db.exec(migration("0032_admin_scope_foundation.sql"));
  db.exec(migration("0033_hr_leave_attachments.sql"));
  db.exec(migration("0034_hr_approval_delegation_escalation.sql"));
  db.exec(migration("0035_organizational_reference_model.sql"));
  db.exec("VACUUM INTO '" + join(dir, "backup.sqlite").replaceAll("'", "''") + "'");
  db.close();
  const restored = open(join(dir, "backup.sqlite"));
  restored.exec(migration("0033_hr_leave_attachments.sql"));
  restored.exec(migration("0034_hr_approval_delegation_escalation.sql"));
  restored.exec(migration("0035_organizational_reference_model.sql"));
  assert(restored.prepare("SELECT id FROM organizations WHERE id='org-default'").get()?.id === "org-default", "organization missing");
  assert(restored.prepare("SELECT id FROM enterprise_policies WHERE organization_id='org-default'").get()?.id === "policy-org-default", "policy missing");
  restored.close();
  console.log("isolated organizational upgrade/recovery check: OK");
} finally { rmSync(dir, { recursive: true, force: true }); }
