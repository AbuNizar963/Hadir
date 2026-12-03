import { test } from "node:test";
import assert from "node:assert/strict";
import employeeSaveGateway from "../../src/employee-save-production-gateway";
import { createTestDb } from "./d1";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

test("employee status updates atomically append suspend and resume lifecycle events", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_type TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,
      early_checkout_minutes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `);
  d1.d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-1','owner','x','مالك النظام','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('emp-1','101','موظف الاختبار','active')",
  );
  const token = "employee-save-lifecycle-test-token";
  const hash = await tokenHash(token);
  d1.d1.exec(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES('session-1','owner-1','admin','owner',?,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  await d1.d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("session-1","owner-1","admin","owner",hash,"2026-01-01T00:00:00.000Z","2026-01-01T00:00:00.000Z").run();

  const env = { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const suspended = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ status: "suspended" }),
    }),
    env as any,
    {} as ExecutionContext,
  );
  assert.equal(suspended.status, 200);
  const suspendedRow = await d1.DB.prepare("SELECT status FROM employees WHERE id='emp-1'").first<any>();
  assert.equal(suspendedRow?.status, "suspended");

  const resumed = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ status: "active" }),
    }),
    env as any,
    {} as ExecutionContext,
  );
  assert.equal(resumed.status, 200);

  const events = await d1.DB.prepare(
    "SELECT event_type AS eventType,reason FROM employee_lifecycle_events WHERE employee_id='emp-1' ORDER BY created_at",
  ).all<any>();
  assert.deepEqual(events.results.map((row: any) => row.eventType), ["SUSPEND", "RESUME"]);
  assert.ok(events.results.every((row: any) => String(row.reason).trim().length > 0));
});
