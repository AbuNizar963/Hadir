import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { handleWorkforce } from "../../src/workforce";
import { handleDeviceRebind } from "../../src/device-rebind-api";
import {
  bindEmployeeDevice,
  clearEmployeeDevice,
  isDeviceAllowedForLogin,
} from "../../src/deviceSecurity";
import deviceRebindGateway from "../../src/device-rebind-gateway";
import worker from "../../src/entry";

const manager = { id: "manager-1", name: "مدير الاختبار", role: "manager" };

function request(path: string, method: string, body: Record<string, unknown>) {
  return new Request(`https://hadir.local${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function employeePinHash(pin: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  const encode = (value: Uint8Array) => {
    let binary = "";
    for (const byte of value) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  };
  return `pbkdf2$100000$${encode(salt)}$${encode(new Uint8Array(bits))}`;
}

function addDeviceRebindNotificationScopeActors(
  d1: ReturnType<typeof createTestDb>["d1"],
) {
  d1.exec(`
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,
      organization_id,branch_id,department_id,created_at
    ) VALUES
      ('owner-device-notify','owner-device-notify','hash','مالك النظام','owner',1,NULL,NULL,NULL,datetime('now')),
      ('manager-other-department','manager-other-department','hash','مدير قسم آخر','manager',1,'org-device-test','branch-device-test','dept-other',datetime('now')),
      ('manager-other-branch','manager-other-branch','hash','مدير فرع آخر','manager',1,'org-device-test','branch-other',NULL,datetime('now')),
      ('manager-other-organization','manager-other-organization','hash','مدير مؤسسة أخرى','manager',1,'org-device-other',NULL,NULL,datetime('now')),
      ('supervisor-in-scope','supervisor-in-scope','hash','مشرف ضمن النطاق','supervisor',1,'org-device-test','branch-device-test','dept-device-test',datetime('now')),
      ('supervisor-unscoped','supervisor-unscoped','hash','مشرف بلا نطاق','supervisor',1,NULL,NULL,NULL,datetime('now'));
  `);
}

function deviceRebindNotificationRecipients(
  d1: ReturnType<typeof createTestDb>["d1"],
): string[] {
  const rows = d1.db.prepare(
    "SELECT recipient_id AS recipientId FROM notifications WHERE title='طلب إعادة ربط هاتف' ORDER BY recipient_id",
  ).all() as Array<{ recipientId: string }>;
  return rows.map((row) => row.recipientId);
}

function prepareDeviceSchema(d1: ReturnType<typeof createTestDb>["d1"]) {
  d1.exec("ALTER TABLE employees ADD COLUMN device_fingerprint TEXT");
  d1.exec("ALTER TABLE employees ADD COLUMN device_bound_at TEXT");
  d1.exec("ALTER TABLE employees ADD COLUMN device_last_seen_at TEXT");
  d1.exec(
    "CREATE TABLE auth_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_type TEXT NOT NULL)",
  );
  d1.exec(
    readFileSync(resolve(process.cwd(), "migrations/0004_z_device_security.sql"), "utf8"),
  );
  d1.exec(
    readFileSync(resolve(process.cwd(), "migrations/0006_device_reset_marker.sql"), "utf8"),
  );
  d1.exec(
    readFileSync(resolve(process.cwd(), "migrations/0006_fix_device_rebind_reset.sql"), "utf8"),
  );
  d1.exec(
    readFileSync(resolve(process.cwd(), "migrations/0059_approved_device_target.sql"), "utf8"),
  );
  d1.exec(`
    CREATE TABLE device_rebind_requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      job_number TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      device_label TEXT,
      device_id TEXT,
      reason TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT
    );
    CREATE INDEX idx_test_device_rebind_pending
      ON device_rebind_requests(employee_id, status, created_at DESC);
    CREATE TABLE device_rebind_rate_limits (
      subject_hash TEXT PRIMARY KEY,
      window_started_at INTEGER NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      updated_at TEXT NOT NULL
    );
  `);
  d1.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Damascus',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO organizations(id,code,name,created_at,updated_at)
    VALUES
      ('org-device-test','device-test','مؤسسة اختبار الأجهزة',datetime('now'),datetime('now')),
      ('org-device-other','device-other','مؤسسة أخرى',datetime('now'),datetime('now'));
    INSERT INTO branches(id,organization_id,code,name,created_at,updated_at)
    VALUES ('branch-device-test','org-device-test','device-test','فرع اختبار الأجهزة',datetime('now'),datetime('now'));
    INSERT INTO departments(id,organization_id,branch_id,code,name,created_at,updated_at)
    VALUES ('dept-device-test','org-device-test','branch-device-test','device-test','قسم اختبار الأجهزة',datetime('now'),datetime('now'));
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at
    ) VALUES
      ('manager-1','manager-1','test-hash','مدير الاختبار','manager',1,'org-device-test','branch-device-test','dept-device-test',datetime('now')),
      ('unscoped-manager','unscoped-manager','test-hash','مدير بلا نطاق','manager',1,NULL,NULL,NULL,datetime('now'));
    CREATE TRIGGER test_device_employee_default_scope
    AFTER INSERT ON employees
    WHEN NEW.organization_id IS NULL
    BEGIN
      UPDATE employees
         SET organization_id='org-device-test',
             branch_id='branch-device-test',
             department_id='dept-device-test'
       WHERE id=NEW.id;
    END;
  `);
}

test("device rebind notifications are delivered only to owners and administrators in the employee scope", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  addDeviceRebindNotificationScopeActors(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('scoped-notify-employee','9020','موظف ضمن النطاق','${await employeePinHash("1234")}','active','trusted-notify-device','الهاتف الموثوق')`,
  );

  const response = await handleDeviceRebind(
    request("/api/workforce/live", "POST", {
      action: "device-rebind-request",
      jobNumber: "9020",
      password: "1234",
      deviceId: "replacement-notify-device",
      deviceLabel: "الهاتف الجديد",
    }),
    { DB: d1 as any },
    "https://hadir.local",
  );

  assert.equal(response.status, 201);
  assert.deepEqual(deviceRebindNotificationRecipients(d1), [
    "manager-1",
    "owner-device-notify",
    "supervisor-in-scope",
  ]);
});

test("legacy workforce device rebind route delegates to the same scoped notification flow", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  addDeviceRebindNotificationScopeActors(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('legacy-scoped-notify-employee','9021','موظف المسار القديم','${await employeePinHash("1234")}','active','trusted-legacy-notify-device','الهاتف الموثوق')`,
  );

  const response = await handleWorkforce(
    request("/api/workforce/live", "POST", {
      action: "device-rebind-request",
      jobNumber: "9021",
      password: "1234",
      deviceId: "replacement-legacy-notify-device",
      deviceLabel: "الهاتف الجديد",
    }),
    { DB: d1 as any },
    null,
    "/api/workforce/live",
  );

  assert.equal(response.status, 201);
  assert.deepEqual(deviceRebindNotificationRecipients(d1), [
    "manager-1",
    "owner-device-notify",
    "supervisor-in-scope",
  ]);
});

test("oversized declared public device rebind requests are rejected before database writes", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);

  const body = JSON.stringify({
    action: "device-rebind-request",
    jobNumber: "9022",
    password: "1234",
    deviceId: "replacement-oversized-device",
    reason: "x".repeat(20 * 1024),
  });
  const response = await handleDeviceRebind(
    new Request("https://hadir.local/api/workforce/live", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(body).byteLength),
      },
      body,
    }),
    { DB: d1 as any },
    "https://hadir.local",
  );

  assert.equal(response.status, 413);
  const pending = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_requests",
  ).get() as { count: number };
  assert.equal(Number(pending.count), 0);
});

test("approved reset login accepts only the approved device identity", () => {
  const resetAt = "2026-12-17T18:00:00.000Z";
  assert.equal(
    isDeviceAllowedForLogin(resetAt, "approved-device-001", "approved-device-001"),
    true,
  );
  assert.equal(
    isDeviceAllowedForLogin(resetAt, "approved-device-001", "different-device-001"),
    false,
  );
  assert.equal(isDeviceAllowedForLogin(resetAt, null, "manual-reset-device"), true);
  assert.equal(isDeviceAllowedForLogin(null, null, "first-device"), true);
  assert.equal(
    isDeviceAllowedForLogin(null, "stale-approved-device", "different-device"),
    false,
  );
});

test("production device-rebind gateway accepts a valid request through its configured route", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('gateway-employee','9010','موظف البوابة','${await employeePinHash("1234")}','active','trusted-gateway-device','الهاتف الموثوق')`,
  );

  const response = await deviceRebindGateway.fetch(
    new Request("https://hadir.local/api/workforce/live", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://hadir.local",
        "CF-Connecting-IP": "192.0.2.10",
      },
      body: JSON.stringify({
        action: "device-rebind-request",
        jobNumber: "9010",
        password: "1234",
        deviceId: "replacement-gateway-device",
        deviceLabel: "الهاتف الجديد",
      }),
    }),
    { DB: d1 as any, APP_ORIGIN: "https://hadir.local" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 201);
  const data = await response.json() as { ok?: boolean; pending?: boolean };
  assert.equal(data.ok, true);
  assert.equal(data.pending, true);
  const pending = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_requests WHERE employee_id='gateway-employee' AND status='pending'",
  ).get() as { count: number };
  assert.equal(Number(pending.count), 1);
});

test("concurrent valid rebind requests create only one pending request", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('concurrent-employee','9011','موظف متزامن','${await employeePinHash("1234")}','active','trusted-concurrent-device','الهاتف الموثوق')`,
  );

  const attempt = () =>
    handleDeviceRebind(
      request("/api/workforce/live", "POST", {
        action: "device-rebind-request",
        jobNumber: "9011",
        password: "1234",
        deviceId: "replacement-concurrent-device",
        deviceLabel: "الهاتف الجديد",
      }),
      { DB: d1 as any },
      "https://hadir.local",
    );

  const responses = await Promise.all([attempt(), attempt(), attempt()]);
  assert.deepEqual(
    responses.map((response) => response.status).sort((a, b) => a - b),
    [200, 200, 201],
  );
  const pending = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_requests WHERE employee_id='concurrent-employee' AND status='pending'",
  ).get() as { count: number };
  assert.equal(Number(pending.count), 1);
});

test("untrusted origins cannot reach the production device rebind gateway", async () => {
  const { d1 } = createTestDb();
  const response = await deviceRebindGateway.fetch(
    new Request("https://hadir.local/api/workforce/live", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://untrusted.example",
      },
      body: JSON.stringify({
        action: "device-rebind-request",
        jobNumber: "9012",
        password: "1234",
        deviceId: "replacement-untrusted-device",
      }),
    }),
    { DB: d1 as any, APP_ORIGIN: "https://hadir.local" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 403);
});

test("device rebind request listing is restricted to the administrator's persisted scope", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(`
    INSERT INTO employees(id,job_number,name,status,device_id,device_label)
    VALUES ('visible-device-employee','9020','موظف ضمن النطاق','active','visible-device-001','هاتف موثوق');
    INSERT INTO employees(id,job_number,name,status,organization_id,device_id,device_label)
    VALUES ('outside-device-employee','9021','موظف خارج النطاق','active','org-device-other','outside-device-001','هاتف آخر');
    INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
    VALUES
      ('visible-device-request','visible-device-employee','9020','موظف ضمن النطاق','هاتف جديد','visible-replacement-001','تغيير الهاتف','pending','2026-12-20T00:00:00.000Z'),
      ('outside-device-request','outside-device-employee','9021','موظف خارج النطاق','هاتف جديد','outside-replacement-001','تغيير الهاتف','pending','2026-12-20T00:00:00.000Z');
  `);

  const managerResponse = await handleWorkforce(
    new Request("https://hadir.local/api/device-rebind-requests", { method: "GET" }),
    { DB: d1 as any },
    manager,
    "/api/device-rebind-requests",
  );
  assert.equal(managerResponse.status, 200);
  const managerRows = (await managerResponse.json()) as Array<{ id: string }>;
  assert.deepEqual(managerRows.map((row) => row.id), ["visible-device-request"]);

  const ownerResponse = await handleWorkforce(
    new Request("https://hadir.local/api/device-rebind-requests", { method: "GET" }),
    { DB: d1 as any },
    { id: "owner-1", role: "owner", name: "المالك" },
    "/api/device-rebind-requests",
  );
  assert.equal(ownerResponse.status, 200);
  const ownerRows = (await ownerResponse.json()) as Array<{ id: string }>;
  assert.equal(ownerRows.length, 2);
});

test("unscoped managers cannot list device rebind requests", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(`
    INSERT INTO employees(id,job_number,name,status,device_id,device_label)
    VALUES ('scoped-device-employee','9022','موظف','active','scoped-device-001','هاتف موثوق');
    INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
    VALUES ('scoped-device-request','scoped-device-employee','9022','موظف','هاتف جديد','scoped-replacement-001','تغيير الهاتف','pending','2026-12-20T00:00:00.000Z');
  `);
  const response = await handleWorkforce(
    new Request("https://hadir.local/api/device-rebind-requests", { method: "GET" }),
    { DB: d1 as any },
    { id: "unscoped-manager", role: "manager", name: "مدير بلا نطاق" },
    "/api/device-rebind-requests",
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

test("manager cannot approve or reject a device request outside the assigned scope", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(`
    INSERT INTO employees(id,job_number,name,status,organization_id,device_id,device_label)
    VALUES ('outside-device-employee','9023','موظف خارج النطاق','active','org-device-other','trusted-outside-device','هاتف موثوق');
    INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
    VALUES ('outside-device-request','outside-device-employee','9023','موظف خارج النطاق','هاتف جديد','outside-replacement-002','تغيير الهاتف','pending','2026-12-20T00:00:00.000Z');
  `);

  const response = await handleWorkforce(
    request("/api/device-rebind-requests", "PATCH", {
      id: "outside-device-request",
      status: "approved",
    }),
    { DB: d1 as any },
    manager,
    "/api/device-rebind-requests",
  );
  assert.equal(response.status, 403);
  const requestRow = d1.db.prepare(
    "SELECT status FROM device_rebind_requests WHERE id='outside-device-request'",
  ).get() as { status: string };
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId FROM employees WHERE id='outside-device-employee'",
  ).get() as { deviceId: string | null };
  assert.equal(requestRow.status, "pending");
  assert.equal(employee.deviceId, "trusted-outside-device");
});

test("supervisors cannot approve or reject employee device rebind requests", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,device_id,device_label) VALUES('protected-employee','9013','موظف محمي','active','trusted-protected-device','الهاتف الموثوق')",
  );
  d1.exec(
    `INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
     VALUES('protected-request','protected-employee','9013','موظف محمي','هاتف جديد','replacement-protected-device','تغيير الهاتف','pending','2026-12-17T00:00:00.000Z')`,
  );

  const response = await handleWorkforce(
    request("/api/device-rebind-requests", "PATCH", {
      id: "protected-request",
      status: "approved",
    }),
    { DB: d1 as any },
    { id: "supervisor-1", name: "مشرف الاختبار", role: "supervisor" },
    "/api/device-rebind-requests",
  );

  assert.equal(response.status, 403);
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId FROM employees WHERE id='protected-employee'",
  ).get() as { deviceId: string | null };
  const pending = d1.db.prepare(
    "SELECT status FROM device_rebind_requests WHERE id='protected-request'",
  ).get() as { status: string };
  assert.equal(employee.deviceId, "trusted-protected-device");
  assert.equal(pending.status, "pending");
});

test("approval creates an explicit reset when the old device id is already absent", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,device_id,device_label,device_fingerprint) VALUES('missing-old-device','9015','موظف بلا معرف قديم','active',NULL,'هاتف قديم','old-fingerprint')",
  );
  d1.exec(
    "INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at) VALUES('missing-old-request','missing-old-device','9015','موظف بلا معرف قديم','الهاتف الموافق عليه','approved-target-device','تغيير الهاتف','pending','2026-12-17T00:00:00.000Z')",
  );

  const response = await handleWorkforce(
    request("/api/device-rebind-requests", "PATCH", {
      id: "missing-old-request",
      status: "approved",
    }),
    { DB: d1 as any },
    manager,
    "/api/device-rebind-requests",
  );

  assert.equal(response.status, 200);
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_fingerprint AS fingerprint, device_binding_reset_at AS resetAt FROM employees WHERE id='missing-old-device'",
  ).get() as {
    deviceId: string | null;
    fingerprint: string | null;
    resetAt: string | null;
  };
  assert.equal(employee.deviceId, null);
  assert.equal(employee.fingerprint, null);
  assert.ok(employee.resetAt);
  const authorization = d1.db.prepare(
    "SELECT device_id AS deviceId FROM device_rebind_authorizations WHERE employee_id='missing-old-device'",
  ).get() as { deviceId: string | null };
  assert.equal(authorization.deviceId, "approved-target-device");

  const binding = await bindEmployeeDevice(
    { DB: d1 as any },
    "missing-old-device",
    "approved-target-device",
    "الهاتف الموافق عليه",
    "approved-target-fingerprint",
  );
  assert.deepEqual(binding, { bound: true, firstBind: true });
});

test("approved replacement login rejects other devices before reserving the binding", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec("DROP TABLE auth_sessions");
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
    CREATE TABLE login_rate_limits (
      subject_hash TEXT PRIMARY KEY,
      failed_attempts INTEGER NOT NULL,
      first_failed_at TEXT NOT NULL,
      locked_until TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  const approvedDeviceId = "approved-login-device-9016";
  const resetAt = "2026-12-17T18:00:00.000Z";
  d1.exec(
    `INSERT INTO employees(
       id,job_number,name,pin_hash,status,device_binding_reset_at
     ) VALUES(
       'approved-login-employee','9016','موظف الجهاز المعتمد',
       '${await employeePinHash("1234")}','active','${resetAt}'
     )`,
  );
  d1.exec(
    `INSERT INTO device_rebind_authorizations(
       employee_id,device_id,approved_at
     ) VALUES(
       'approved-login-employee','${approvedDeviceId}','${resetAt}'
     )`,
  );

  const executionContext = {
    waitUntil: (promise: Promise<unknown>) => {
      void promise;
    },
  } as any;
  const login = (deviceId: string) =>
    worker.fetch(
      request("/api/auth/login", "POST", {
        username: "9016",
        password: "1234",
        deviceId,
        deviceLabel: "هاتف الموظف",
        deviceFingerprint: "approved-login-fingerprint",
      }),
      { DB: d1 as any, APP_ORIGIN: "https://hadir.local" } as any,
      executionContext,
    );

  const rejected = await login("unapproved-login-device-9016");
  assert.equal(rejected.status, 403);
  const rejectedData = (await rejected.json()) as { code?: string };
  assert.equal(rejectedData.code, "DEVICE_REBIND_DEVICE_MISMATCH");

  const unchanged = d1.db.prepare(
    "SELECT employees.device_id AS deviceId, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId, employees.device_binding_reset_at AS resetAt FROM employees WHERE id='approved-login-employee'",
  ).get() as {
    deviceId: string | null;
    allowedDeviceId: string | null;
    resetAt: string | null;
  };
  assert.equal(unchanged.deviceId, null);
  assert.equal(unchanged.allowedDeviceId, approvedDeviceId);
  assert.equal(unchanged.resetAt, resetAt);
  assert.equal(
    Number((d1.db.prepare("SELECT COUNT(*) AS count FROM auth_sessions").get() as { count: number }).count),
    0,
  );

  const accepted = await login(approvedDeviceId);
  assert.equal(accepted.status, 200);
  const acceptedData = (await accepted.json()) as {
    kind?: string;
    user?: { id?: string };
  };
  assert.equal(acceptedData.kind, "employee");
  assert.equal(acceptedData.user?.id, "approved-login-employee");

  const enrolled = d1.db.prepare(
    "SELECT employees.device_id AS deviceId, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId, employees.device_binding_reset_at AS resetAt, employees.device_fingerprint AS fingerprint FROM employees WHERE id='approved-login-employee'",
  ).get() as {
    deviceId: string | null;
    allowedDeviceId: string | null;
    resetAt: string | null;
    fingerprint: string | null;
  };
  assert.equal(enrolled.deviceId, approvedDeviceId);
  assert.equal(enrolled.allowedDeviceId, null);
  assert.equal(enrolled.resetAt, null);
  assert.ok(enrolled.fingerprint);
});

test("manual administrator reset can enroll a new device without a rebind request", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,device_id,device_label,device_fingerprint) VALUES('manual-reset-employee','9014','موظف فك إداري','active','old-manual-device','هاتف قديم','old-manual-fingerprint')",
  );
  d1.exec(
    "INSERT INTO device_rebind_authorizations(employee_id,device_id,approved_at) VALUES('manual-reset-employee','stale-authorized-device','2026-12-17T00:00:00.000Z')",
  );

  const reset = await clearEmployeeDevice(
    { DB: d1 as any },
    "manual-reset-employee",
  );
  assert.ok(reset.ok);
  const staleAuthorization = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_authorizations WHERE employee_id='manual-reset-employee'",
  ).get() as { count: number };
  assert.equal(Number(staleAuthorization.count), 0);

  const binding = await bindEmployeeDevice(
    { DB: d1 as any },
    "manual-reset-employee",
    "manual-approved-device",
    "هاتف جديد بعد فك إداري",
    "manual-reset-fingerprint",
  );
  assert.deepEqual(binding, { bound: true, firstBind: true });
});

test("new employee is enrolled directly on the first trusted device", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('first-login','9000','موظف جديد','active')",
  );

  const result = await bindEmployeeDevice(
    { DB: d1 as any },
    "first-login",
    "new-device-9000",
    "هاتف الموظف",
    "stable-browser-fingerprint",
  );

  assert.deepEqual(result, { bound: true, firstBind: true });
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_fingerprint AS fingerprint FROM employees WHERE id='first-login'",
  ).get() as { deviceId: string | null; fingerprint: string | null };
  assert.equal(employee.deviceId, "new-device-9000");
  assert.ok(employee.fingerprint);
});

test("first-login device reservation is completed only by the same device", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,device_id,device_label) VALUES('reserved-login','9004','موظف جديد','active','reserved-device-9004','هاتف الموظف')",
  );

  const result = await bindEmployeeDevice(
    { DB: d1 as any },
    "reserved-login",
    "reserved-device-9004",
    "هاتف الموظف",
    "stable-browser-fingerprint",
  );

  assert.deepEqual(result, { bound: true, firstBind: true });
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_fingerprint AS fingerprint FROM employees WHERE id='reserved-login'",
  ).get() as { deviceId: string | null; fingerprint: string | null };
  assert.equal(employee.deviceId, "reserved-device-9004");
  assert.ok(employee.fingerprint);
});

test("a different device cannot complete an incomplete device reservation", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,device_id,device_label) VALUES('reserved-login-2','9005','موظف جديد','active','trusted-device-9005','هاتف الموظف')",
  );

  const result = await bindEmployeeDevice(
    { DB: d1 as any },
    "reserved-login-2",
    "untrusted-device-9005",
    "هاتف آخر",
    "different-browser-fingerprint",
  );

  assert.deepEqual(result, { bound: false, firstBind: false });
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_fingerprint AS fingerprint FROM employees WHERE id='reserved-login-2'",
  ).get() as { deviceId: string | null; fingerprint: string | null };
  assert.equal(employee.deviceId, "trusted-device-9005");
  assert.equal(employee.fingerprint, null);
});

test("new employee without a bound device cannot submit a device-unlink request", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('new-employee','9001','موظف جديد','${await employeePinHash("1234")}','active',NULL,NULL)`,
  );

  const response = await handleDeviceRebind(
    request("/api/workforce/live", "POST", {
      action: "device-rebind-request",
      jobNumber: "9001",
      password: "1234",
      deviceId: "new-device-9001",
      deviceLabel: "هاتف جديد",
    }),
    { DB: d1 as any },
    "https://hadir.local",
  );

  assert.equal(response.status, 409);
  const data = await response.json() as { error?: string };
  assert.equal(data.error, "هذا الحساب لا يحتوي على جهاز مرتبط");
  const pending = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_requests",
  ).get() as { count: number };
  assert.equal(Number(pending.count), 0);
});

test("public device rebind PIN verification is rate-limited", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label)
     VALUES('bound-employee','9004','موظف','${await employeePinHash("1234")}','active','trusted-device','هاتف موثوق')`,
  );

  const attempt = () =>
    handleDeviceRebind(
      request("/api/workforce/live", "POST", {
        action: "device-rebind-request",
        jobNumber: "9004",
        password: "9999",
        deviceId: "new-device-9004",
        deviceLabel: "هاتف جديد",
      }),
      { DB: d1 as any },
      "https://hadir.local",
    );

  const concurrentAttempts = await Promise.all(
    Array.from({ length: 6 }, () => attempt()),
  );
  assert.deepEqual(
    concurrentAttempts.map((response) => response.status).sort((a, b) => a - b),
    [401, 401, 401, 401, 401, 429],
  );
  const locked = concurrentAttempts.find((response) => response.status === 429);
  assert.ok(locked);
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
});

test("device approval is single-winner and only the winner resets the binding", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label,device_fingerprint,device_bound_at,device_last_seen_at) VALUES('employee-1','9002','موظف','hash','active','old-device','هاتف قديم','old-fingerprint','2026-12-01T00:00:00.000Z','2026-12-17T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO employee_passkeys(id,employee_id,credential_id,public_key,counter,created_at) VALUES('passkey-1','employee-1','credential-1',X'0102',0,'2026-12-01T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO webauthn_challenges(id,employee_id,kind,challenge,expires_at,created_at) VALUES('challenge-1','employee-1','registration','challenge','2026-12-18T00:00:00.000Z','2026-12-17T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO auth_sessions(id,user_id,user_type) VALUES('session-1','employee-1','employee')",
  );
  d1.exec(
    `INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
     VALUES('request-1','employee-1','9002','موظف','هاتف جديد','new-device','تغيير الهاتف','pending','2026-12-17T00:00:00.000Z')`,
  );

  const approve = () =>
    handleWorkforce(
      request("/api/device-rebind-requests", "PATCH", {
        id: "request-1",
        status: "approved",
      }),
      { DB: d1 as any },
      manager,
      "/api/device-rebind-requests",
    );

  const responses = await Promise.all([approve(), approve()]);
  assert.deepEqual(
    responses.map((response) => response.status).sort((a, b) => a - b),
    [200, 409],
  );

  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_label AS deviceLabel, device_fingerprint AS fingerprint, device_binding_reset_at AS resetAt FROM employees WHERE id='employee-1'",
  ).get() as {
    deviceId: string | null;
    deviceLabel: string | null;
    fingerprint: string | null;
    resetAt: string | null;
  };
  const requestRow = d1.db.prepare(
    "SELECT status,resolved_by AS resolvedBy FROM device_rebind_requests WHERE id='request-1'",
  ).get() as { status: string; resolvedBy: string | null };
  assert.equal(employee.deviceId, null);
  assert.equal(employee.deviceLabel, null);
  assert.equal(employee.fingerprint, null);
  assert.ok(employee.resetAt);
  const authorization = d1.db.prepare(
    "SELECT device_id AS deviceId FROM device_rebind_authorizations WHERE employee_id='employee-1'",
  ).get() as { deviceId: string | null };
  assert.equal(authorization.deviceId, "new-device");
  assert.equal(requestRow.status, "approved");
  assert.equal(requestRow.resolvedBy, manager.id);
  assert.equal(
    Number((d1.db.prepare("SELECT COUNT(*) AS count FROM employee_passkeys").get() as { count: number }).count),
    0,
  );
  assert.equal(
    Number((d1.db.prepare("SELECT COUNT(*) AS count FROM webauthn_challenges").get() as { count: number }).count),
    0,
  );
  assert.equal(
    Number((d1.db.prepare("SELECT COUNT(*) AS count FROM auth_sessions").get() as { count: number }).count),
    0,
  );

  const unauthorizedBinding = await bindEmployeeDevice(
    { DB: d1 as any },
    "employee-1",
    "replacement-approved-device",
    "هاتف غير معتمد",
    "unapproved-device-fingerprint",
  );
  assert.deepEqual(unauthorizedBinding, { bound: false, firstBind: false });

  const replacementBinding = await bindEmployeeDevice(
    { DB: d1 as any },
    "employee-1",
    "new-device",
    "الهاتف المعتمد الجديد",
    "replacement-device-fingerprint",
  );
  assert.deepEqual(replacementBinding, { bound: true, firstBind: true });

  const reboundEmployee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_fingerprint AS fingerprint, device_binding_reset_at AS resetAt FROM employees WHERE id='employee-1'",
  ).get() as {
    deviceId: string | null;
    fingerprint: string | null;
    resetAt: string | null;
  };
  assert.equal(reboundEmployee.deviceId, "new-device");
  assert.ok(reboundEmployee.fingerprint);
  assert.equal(reboundEmployee.resetAt, null);
  const consumedAuthorization = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM device_rebind_authorizations WHERE employee_id='employee-1'",
  ).get() as { count: number };
  assert.equal(Number(consumedAuthorization.count), 0);
});

test("rejected device request leaves the existing device binding unchanged", async () => {
  const { d1 } = createTestDb();
  prepareDeviceSchema(d1);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,pin_hash,status,device_id,device_label) VALUES('employee-2','9003','موظف','hash','active','trusted-device','هاتف موثوق')",
  );
  d1.exec(
    `INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at)
     VALUES('request-2','employee-2','9003','موظف','هاتف جديد','new-device','تغيير الهاتف','pending','2026-12-17T00:00:00.000Z')`,
  );

  const response = await handleWorkforce(
    request("/api/device-rebind-requests", "PATCH", {
      id: "request-2",
      status: "rejected",
    }),
    { DB: d1 as any },
    manager,
    "/api/device-rebind-requests",
  );

  assert.equal(response.status, 200);
  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId FROM employees WHERE id='employee-2'",
  ).get() as { deviceId: string | null };
  assert.equal(employee.deviceId, "trusted-device");
});
