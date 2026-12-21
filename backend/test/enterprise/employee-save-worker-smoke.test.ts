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
    INSERT INTO employees(
      id, job_number, name, status, schedule_type, work_start_time,
      work_end_time, work_days_json, grace_period_minutes, created_at
    ) VALUES(
      'employee-full-worker', 'FW-001', 'الاسم قبل التعديل', 'active',
      'ADMIN', '08:00', '16:00', '[0,1,2,3,4]', 10,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO schedule_assignments(
      id, employee_id, effective_from, effective_to, schedule_json,
      policy_version, created_at, created_by, reason, supersedes_id
    ) VALUES(
      'schedule-full-worker', 'employee-full-worker', '2026-01-01', NULL,
      '{"kind":"FIXED","workDays":[0,1,2,3,4],"segments":[{"start":"08:00","end":"16:00"}],"graceMinutes":10}',
      'p1', '2026-01-01T00:00:00.000Z', 'owner-full-worker',
      'isolated Worker integration fixture', NULL
    );
    INSERT INTO employee_lifecycle_events(
      id, employee_id, event_type, effective_date, data_json,
      reason, created_by, created_at
    ) VALUES(
      'identity-full-worker', 'employee-full-worker', 'TRANSFER', '2026-01-01',
      '{"identityChanges":{"name":{"from":"الاسم قبل التعديل","to":"الاسم قبل التعديل"},"job_number":{"from":"FW-001","to":"FW-001"}}}',
      'initial identity snapshot', 'owner-full-worker', '2026-01-01T00:00:00.000Z'
    );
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
