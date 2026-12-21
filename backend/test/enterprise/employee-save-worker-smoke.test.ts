import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../../src/attendance-challenge-gateway";
import { createTestDb } from "./d1";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

test("full Worker route authenticates an owner and updates an employee in isolated D1", async () => {
  const { DB, d1 } = createTestDb();
  // Match the production reporting-fact schema expected by the full save path.
  // The shared test DB fixture intentionally keeps an older minimal schema for
  // unrelated tests, so this end-to-end fixture adds the two current columns.
  d1.exec(`
    ALTER TABLE attendance_reporting_facts
      ADD COLUMN schedule_snapshot_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE attendance_reporting_facts
      ADD COLUMN data_quality_reason TEXT;
  `);

  const token = "full-worker-employee-save-isolated-test-token";
  const timestamp = new Date().toISOString();

  d1.exec(`
    CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_type TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
    INSERT INTO admin_accounts(
      id, username, password_hash, name, role, active, created_at
    ) VALUES (
      'owner-full-worker', 'owner-full-worker', 'test-hash',
      'مالك اختبار معزول', 'owner', 1, '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO employees(id, job_number, name, status)
      VALUES('employee-full-worker', 'FW-001', 'الاسم قبل التعديل', 'active');
  `);

  await DB.prepare(
    `INSERT INTO auth_sessions(
      id, user_id, user_type, role, token_hash, created_at, last_seen_at
    ) VALUES(?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      "session-full-worker",
      "owner-full-worker",
      "admin",
      "owner",
      await tokenHash(token),
      timestamp,
      timestamp,
    )
    .run();

  const before = await DB.prepare(
    "SELECT profile_version AS profileVersion FROM employees WHERE id=?",
  )
    .bind("employee-full-worker")
    .first<{ profileVersion: string }>();
  assert.ok(before?.profileVersion, "the employee fixture must have a version");

  const response = await worker.fetch(
    new Request("https://hadir.test/api/employees/employee-full-worker", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: "الاسم بعد التعديل عبر Worker الكامل",
        expectedProfileVersion: before.profileVersion,
      }),
    }),
    {
      DB: DB as any,
      APP_ORIGIN: "https://hadir.test",
      APP_TIMEZONE: "Asia/Damascus",
      ENVIRONMENT: "test",
    } as any,
    {} as ExecutionContext,
  );

  const responseBody = await response.json() as {
    employee?: { id?: string; name?: string };
    error?: string;
    code?: string;
  };
  assert.equal(response.status, 200, JSON.stringify(responseBody));
  assert.equal(responseBody.employee?.id, "employee-full-worker");
  assert.equal(responseBody.employee?.name, "الاسم بعد التعديل عبر Worker الكامل");

  const after = await DB.prepare(
    "SELECT name, profile_version AS profileVersion FROM employees WHERE id=?",
  )
    .bind("employee-full-worker")
    .first<{ name: string; profileVersion: string }>();
  assert.equal(after?.name, "الاسم بعد التعديل عبر Worker الكامل");
  assert.notEqual(after?.profileVersion, before.profileVersion);
});
