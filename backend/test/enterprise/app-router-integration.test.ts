import { test } from "node:test";
import assert from "node:assert/strict";
import app from "../../src/app";
import { createTestDb } from "./d1";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function authenticatedAppRequest(path: string) {
  const { DB, d1 } = createTestDb();
  d1.exec(`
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
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('route-owner','owner','hash','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  const token = "app-router-integration-test-token";
  const hash = await tokenHash(token);
  await d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "route-session",
    "route-owner",
    "admin",
    "owner",
    hash,
    "2026-01-01T00:00:00.000Z",
    new Date().toISOString(),
  ).run();

  const response = await app.fetch(
    new Request(`https://hadir.local${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );
  return response;
}

test("worker app dispatches authenticated enterprise routes with the resolved actor", async () => {
  const response = await authenticatedAppRequest("/api/enterprise/contract");
  assert.equal(response.status, 200);
  const body = await response.json() as { contractVersion?: string; engineVersion?: string };
  assert.ok(body.contractVersion);
  assert.ok(body.engineVersion);
});

test("worker app dispatches authenticated HR leave routes instead of returning the legacy 404", async () => {
  const response = await authenticatedAppRequest("/api/hr/leave-types");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Array.isArray(body));
});

test("GET settings uses the canonical main location instead of stale legacy settings", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius_meters REAL NOT NULL
    );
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
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('geofence-owner','geofence-owner','hash','مالك الموقع','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES('main','المقر الرئيسي',36.2223301,37.1183666,50)",
  );
  d1.exec(
    "INSERT INTO settings(key,value) VALUES('workSiteLat','36.2223867'),('workSiteLng','37.1184232'),('radiusMeters','100'),('locations','[]')",
  );

  const token = "canonical-geofence-settings-token";
  const hash = await tokenHash(token);
  await d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "geofence-session",
    "geofence-owner",
    "admin",
    "owner",
    hash,
    "2026-01-01T00:00:00.000Z",
    new Date().toISOString(),
  ).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  const settings = await response.json() as {
    workSiteLat?: number;
    workSiteLng?: number;
    radiusMeters?: number;
    locations?: Array<{ id: string; radiusMeters: number }>;
  };
  assert.equal(settings.workSiteLat, 36.2223301);
  assert.equal(settings.workSiteLng, 37.1183666);
  assert.equal(settings.radiusMeters, 50);
  assert.deepEqual(settings.locations, [
    {
      id: "main",
      name: "المقر الرئيسي",
      lat: 36.2223301,
      lng: 37.1183666,
      radiusMeters: 50,
    },
  ]);
});

test("settings writes append immutable audit history, redact secrets, and reject timezone changes", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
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
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('settings-owner','settings-owner','hash','مالك الإعدادات','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  const token = "settings-audit-integration-token";
  const hash = await tokenHash(token);
  const now = new Date().toISOString();
  await d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("settings-session", "settings-owner", "admin", "owner", hash, now, now).run();

  const put = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        weatherApiKey: "must-not-be-recorded",
        workStartTime: "08:00",
        reason: "تحديث إعدادات الاختبار",
      }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(put.status, 200);
  const auditRows = await DB.prepare(
    "SELECT setting_key,previous_value,new_value,redacted,actor_id,reason FROM settings_audit_log ORDER BY setting_key",
  ).all<any>();
  assert.equal(auditRows.results.length, 2);
  const secret = auditRows.results.find((row: any) => row.setting_key === "weatherApiKey");
  assert.equal(secret.redacted, 1);
  assert.equal(secret.previous_value, null);
  assert.equal(secret.new_value, null);
  assert.equal(secret.actor_id, "settings-owner");
  assert.equal(secret.reason, "تحديث إعدادات الاختبار");

  const secondSettingsPut = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ workStartTime: "09:00", reason: "تحديث ثانٍ" }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(secondSettingsPut.status, 200);
  const changedSettingAudit = await DB.prepare(
    "SELECT previous_value,new_value FROM settings_audit_log WHERE setting_key='workStartTime' ORDER BY changed_at DESC,id DESC LIMIT 1",
  ).first<any>();
  assert.equal(changedSettingAudit?.previous_value, '"08:00"');
  assert.equal(changedSettingAudit?.new_value, '"09:00"');

  const unchangedSettingsPut = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ workStartTime: "09:00", reason: "لا تغيير" }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(unchangedSettingsPut.status, 200);
  const workStartAuditCount = await DB.prepare(
    "SELECT COUNT(*) AS count FROM settings_audit_log WHERE setting_key='workStartTime'",
  ).first<any>();
  assert.equal(Number(workStartAuditCount?.count || 0), 2);

  const timezonePut = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        timezone: "Europe/Paris",
        reason: "تغيير غير مسموح عبر المسار العام",
      }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(timezonePut.status, 400);
  const timezoneError = await timezonePut.json() as { code?: string };
  assert.equal(timezoneError.code, "TIMEZONE_CHANGE_REQUIRES_HISTORY_ROUTE");
  const timezoneSetting = await DB.prepare(
    "SELECT value FROM settings WHERE key='timezone' LIMIT 1",
  ).first<any>();
  assert.equal(timezoneSetting, null);
  const timezoneHistory = await DB.prepare(
    "SELECT COUNT(*) AS count FROM timezone_history",
  ).first<any>();
  assert.equal(Number(timezoneHistory?.count || 0), 0);

  const history = await app.fetch(
    new Request("https://hadir.local/api/settings/history?key=weatherApiKey", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(history.status, 200);
  const historyRows = await history.json() as Array<{ redacted: number; newValue: string | null }>;
  assert.equal(historyRows.length, 1);
  assert.equal(historyRows[0].redacted, 1);
  assert.equal(historyRows[0].newValue, null);

  assert.throws(
    () => d1.exec("UPDATE settings_audit_log SET reason='tampered'"),
    /append-only/,
  );
  assert.throws(
    () => d1.exec("DELETE FROM settings_audit_log"),
    /append-only/,
  );
});

test("worker app exposes the authenticated organization timezone to mobile clients", async () => {
  const response = await authenticatedAppRequest("/api/system/timezone");
  assert.equal(response.status, 200);
  const body = await response.json() as { timezone?: string; serverNow?: string };
  assert.equal(body.timezone, "Asia/Damascus");
  assert.ok(Number.isFinite(Date.parse(body.serverNow ?? "")));
});

test("employee attendance policy exposes only authoritative early-check-in settings to staff", async () => {
  const { DB, d1 } = createTestDb();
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
  `);
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('policy-staff','3001','موظف الاختبار','active')",
  );
  d1.exec(
    "INSERT INTO settings(key,value) VALUES('allowEarlyCheckIn','true'),('earlyCheckInGraceMinutes','45')",
  );
  const token = "employee-attendance-policy-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "policy-session",
    "policy-staff",
    "employee",
    "staff",
    await tokenHash(token),
    now,
    now,
  ).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/employee/attendance-policy", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    allowEarlyCheckIn: true,
    earlyCheckInGraceMinutes: 45,
  });

  const unauthorized = await app.fetch(
    new Request("https://hadir.local/api/employee/attendance-policy"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(unauthorized.status, 403);
});

test("worker app exposes a public compatibility gate for ordered frontend deployment", async () => {
  const { DB } = createTestDb();
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as {
    ok?: boolean;
    apiVersion?: string;
    capabilities?: string[];
    missingSchema?: string[];
  };
  assert.equal(body.ok, true);
  assert.deepEqual(body.missingSchema, []);
  assert.equal(body.apiVersion, "hadir-api-0043");
  assert.ok(body.capabilities?.includes("hr-leave-lifecycle-v2"));
  assert.ok(body.capabilities?.includes("enterprise-api-v1"));
  assert.ok(body.capabilities?.includes("attendance-challenge-idempotency-v1"));
  assert.ok(body.capabilities?.includes("organization-server-clock-v1"));
  assert.ok(body.capabilities?.includes("versioned-settings-audit-v1"));
  assert.ok(body.capabilities?.includes("request-review-audit-v1"));
  assert.ok(body.capabilities?.includes("request-review-audit-context-v1"));
  assert.ok(body.capabilities?.includes("permission-time-intervals-v1"));
  assert.ok(body.capabilities?.includes("employee-attendance-policy-v1"));
});

test("worker compatibility gate blocks release when employee lifecycle immutability triggers are missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TRIGGER employee_lifecycle_immutable_update;");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("employee_lifecycle_immutable_update"));
});

test("worker compatibility gate blocks release when permission interval schema is missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE request_time_intervals");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("request_time_intervals"));
});

test("worker compatibility gate blocks release when a required D1 migration is missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE attendance_challenges;");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("attendance_challenges"));
});

test("worker audit route limits managers and supervisors to their stored organizational scope", async () => {
  const { DB, d1 } = createTestDb();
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
    CREATE TABLE audit (
      id TEXT PRIMARY KEY,
      employee_id TEXT,
      job_number TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      result TEXT NOT NULL,
      reason TEXT,
      timestamp TEXT NOT NULL,
      device_id TEXT NOT NULL,
      ip TEXT NOT NULL,
      lat REAL,
      lng REAL,
      distance_meters REAL
    );
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at
    ) VALUES
      ('scoped-manager','scoped-manager','hash','مدير النطاق','manager',1,'org-a','branch-a','dept-a','2026-01-01'),
      ('scoped-supervisor','scoped-supervisor','hash','مشرف النطاق','supervisor',1,'org-a','branch-a','dept-a','2026-01-01'),
      ('audit-owner','audit-owner','hash','مالك الاختبار','owner',1,NULL,NULL,NULL,'2026-01-01');
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
    VALUES
      ('employee-in-scope','2001','ضمن النطاق','active','org-a','branch-a','dept-a'),
      ('employee-other-dept','2002','قسم آخر','active','org-a','branch-a','dept-b'),
      ('employee-other-branch','2003','فرع آخر','active','org-a','branch-b','dept-a'),
      ('employee-other-org','2004','مؤسسة أخرى','active','org-b','branch-a','dept-a');
    INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip)
    VALUES
      ('audit-in','employee-in-scope','2001','موظف النطاق','check-in','success','داخل النطاق','2026-01-01T00:00:00Z','device-in','192.0.2.1'),
      ('audit-dept','employee-other-dept','2002','قسم آخر','check-in','success','سري قسم آخر','2026-01-02T00:00:00Z','device-dept','192.0.2.2'),
      ('audit-branch','employee-other-branch','2003','فرع آخر','check-in','success','سري فرع آخر','2026-01-03T00:00:00Z','device-branch','192.0.2.3'),
      ('audit-org','employee-other-org','2004','مؤسسة أخرى','check-in','success','سري مؤسسة أخرى','2026-01-04T00:00:00Z','device-org','192.0.2.4');
  `);

  const requestFor = async (userId: string, role: string, token: string) => {
    const now = new Date().toISOString();
    await d1.prepare(
      "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
    ).bind(`${userId}-session`, userId, "admin", role, await tokenHash(token), now, now).run();
    return app.fetch(
      new Request("https://hadir.local/api/audit", {
        headers: { authorization: `Bearer ${token}` },
      }),
      { DB: DB as any } as any,
      {} as ExecutionContext,
    );
  };

  for (const [userId, role] of [
    ["scoped-manager", "manager"],
    ["scoped-supervisor", "supervisor"],
  ]) {
    const response = await requestFor(userId, role, `${userId}-token`);
    assert.equal(response.status, 200);
    const rows = await response.json() as Array<{ id: string; reason: string; ip: string }>;
    assert.deepEqual(rows.map((row) => row.id), ["audit-in"]);
    assert.equal(rows[0].reason, "داخل النطاق");
    assert.equal(rows[0].ip, "192.0.2.1");
  }

  const ownerResponse = await requestFor("audit-owner", "owner", "audit-owner-token");
  assert.equal(ownerResponse.status, 200);
  const ownerRows = await ownerResponse.json() as Array<{ id: string }>;
  assert.equal(ownerRows.length, 4);
});

test("generic employee update cannot bypass the approved device rebind flow", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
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

    ALTER TABLE employees ADD COLUMN device_fingerprint TEXT;
    ALTER TABLE employees ADD COLUMN device_binding_reset_at TEXT;
    ALTER TABLE employees ADD COLUMN device_bound_at TEXT;
    ALTER TABLE employees ADD COLUMN device_last_seen_at TEXT;
    INSERT INTO employees(id,job_number,name,status,device_id,device_label,device_fingerprint)
      VALUES('device-protected-employee','3002','موظف الجهاز','active','trusted-device-3002','الهاتف الموثوق','trusted-fingerprint');
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('device-protected-owner','device-owner','hash','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
  `);

  const token = "device-protected-owner-token";
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "device-protected-session",
    "device-protected-owner",
    "admin",
    "owner",
    await tokenHash(token),
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/employees/device-protected-employee", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        deviceId: "unapproved-replacement-device",
        deviceLabel: "هاتف غير معتمد",
      }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 400);
  const data = await response.json() as { code?: string };
  assert.equal(data.code, "DEVICE_CHANGE_REQUIRES_APPROVAL");

  const employee = await DB.prepare(
    "SELECT device_id AS deviceId, device_label AS deviceLabel, device_fingerprint AS fingerprint FROM employees WHERE id='device-protected-employee'",
  ).first<any>();
  assert.equal(employee.deviceId, "trusted-device-3002");
  assert.equal(employee.deviceLabel, "الهاتف الموثوق");
  assert.equal(employee.fingerprint, "trusted-fingerprint");
});

test("deleting a specialty clears it from every linked employee and preserves other specialties", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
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
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('specialty-owner','specialty-owner','hash','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.exec(`
    INSERT INTO employees(id,job_number,name,specialties_json)
    VALUES
      ('specialty-employee-1','9101','موظف أول','["تمريض","إدارة"]'),
      ('specialty-employee-2','9102','موظف ثان','["تمريض"]'),
      ('specialty-employee-3','9103','موظف ثالث','["إدارة"]')
  `);
  d1.exec(`
    INSERT INTO settings(key,value)
    VALUES('specialties','["تمريض","إدارة","محاسبة"]')
  `);
  const token = "delete-specialty-integration-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("specialty-session", "specialty-owner", "admin", "owner", await tokenHash(token), now, now).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/settings/specialties/delete", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: " تمريض " }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, updatedEmployees: 2 });

  const employees = await DB.prepare(
    "SELECT id,specialties_json FROM employees ORDER BY id",
  ).all<any>();
  assert.deepEqual(
    employees.results.map((employee: any) => [employee.id, JSON.parse(employee.specialties_json)]),
    [
      ["specialty-employee-1", ["إدارة"]],
      ["specialty-employee-2", []],
      ["specialty-employee-3", ["إدارة"]],
    ],
  );
  const setting = await DB.prepare(
    "SELECT value FROM settings WHERE key='specialties'",
  ).first<{ value: string }>();
  assert.deepEqual(JSON.parse(setting?.value || "[]"), ["إدارة", "محاسبة"]);
  const audit = await DB.prepare(
    "SELECT reason,actor_id FROM settings_audit_log WHERE setting_key='specialties'",
  ).first<any>();
  assert.equal(audit.actor_id, "specialty-owner");
  assert.equal(audit.reason, "حذف اختصاص وإلغاء ارتباطه من الموظفين");
});

test("specialty rename and deletion preserve each employee's effective-dated assignment history", async () => {
  const { DB, d1 } = createTestDb();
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
      id,username,password_hash,name,role,active,created_at
    ) VALUES(
      'specialty-history-owner',
      'specialty-history-owner',
      'hash',
      'مالك الاختبار',
      'owner',
      1,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO employees(id,job_number,name,status,specialties_json)
    VALUES
      ('specialty-history-employee','8101','موظف الاختصاص','active','["تمريض"]'),
      ('specialty-history-unaffected','8102','موظف آخر','active','["إدارة"]');
    INSERT INTO settings(key,value)
    VALUES('specialties','["تمريض","إدارة"]');
  `);

  const token = "specialty-history-owner-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "specialty-history-session",
    "specialty-history-owner",
    "admin",
    "owner",
    await tokenHash(token),
    now,
    now,
  ).run();

  const renameResponse = await app.fetch(
    new Request("https://hadir.local/api/settings/specialties/rename", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ oldName: "تمريض", newName: "طوارئ" }),
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(renameResponse.status, 200, await renameResponse.text());
  const afterRename = await DB.prepare(
    "SELECT specialties_json AS specialtiesJson FROM employees WHERE id='specialty-history-employee'",
  ).first<any>();
  assert.deepEqual(JSON.parse(afterRename?.specialtiesJson || "[]"), ["طوارئ"]);

  const deleteResponse = await app.fetch(
    new Request("https://hadir.local/api/settings/specialties/delete", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "طوارئ" }),
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(deleteResponse.status, 200, await deleteResponse.text());
  const afterDelete = await DB.prepare(
    "SELECT specialties_json AS specialtiesJson FROM employees WHERE id='specialty-history-employee'",
  ).first<any>();
  assert.deepEqual(JSON.parse(afterDelete?.specialtiesJson || "[]"), []);

  const events = await DB.prepare(
    "SELECT data_json AS data FROM employee_lifecycle_events WHERE employee_id='specialty-history-employee' AND event_type='TRANSFER' ORDER BY created_at,id",
  ).all<any>();
  assert.equal(events.results.length, 2);
  const renameData = JSON.parse(events.results[0].data);
  const deleteData = JSON.parse(events.results[1].data);
  assert.deepEqual(renameData.transferChanges.specialties_json, {
    from: JSON.stringify(["تمريض"]),
    to: JSON.stringify(["طوارئ"]),
  });
  assert.equal(renameData.source, "specialty-rename");
  assert.deepEqual(deleteData.transferChanges.specialties_json, {
    from: JSON.stringify(["طوارئ"]),
    to: JSON.stringify([]),
  });
  assert.equal(deleteData.source, "specialty-delete");

  const audits = await DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='specialty-history-employee' AND action='employee:lifecycle:transfer'",
  ).first<any>();
  assert.equal(Number(audits?.count || 0), 2);
});

test("location rename and deletion preserve history, reassign employees, and merge color changes safely", async () => {
  const { DB, d1 } = createTestDb();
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
    CREATE TABLE locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius_meters REAL NOT NULL
    );
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,created_at
    ) VALUES(
      'location-history-owner',
      'location-history-owner',
      'hash',
      'مالك الموقع',
      'owner',
      1,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO locations(id,name,lat,lng,radius_meters)
    VALUES
      ('main','المقر الرئيسي',36.2,37.1,100),
      ('site-history','الموقع القديم',36.3,37.2,100),
      ('site-other','موقع آخر',36.4,37.3,100);
    INSERT INTO employees(id,job_number,name,status,location_id)
    VALUES
      ('location-history-employee','8201','موظف الموقع','active','site-history'),
      ('location-history-employee-2','8202','موظف آخر','active','site-history');
    INSERT INTO settings(key,value)
    VALUES('locationColors','{"site-history":"#112233","other-site":"#abcdef"}');
  `);

  const token = "location-history-owner-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "location-history-session",
    "location-history-owner",
    "admin",
    "owner",
    await tokenHash(token),
    now,
    now,
  ).run();

  const updateLocation = (body: Record<string, unknown>) =>
    app.fetch(
      new Request("https://hadir.local/api/locations", {
        method: "PUT",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
      {} as ExecutionContext,
    );

  const [renameResponse, concurrentColorResponse] = await Promise.all([
    updateLocation({
      id: "site-history",
      name: "الموقع الجديد",
      lat: 36.3,
      lng: 37.2,
      radiusMeters: 100,
      color: "#dc2626",
    }),
    updateLocation({
      id: "site-other",
      name: "موقع آخر",
      lat: 36.4,
      lng: 37.3,
      radiusMeters: 100,
      color: "#16a34a",
    }),
  ]);

  assert.equal(renameResponse.status, 200, await renameResponse.text());
  assert.equal(
    concurrentColorResponse.status,
    200,
    await concurrentColorResponse.text(),
  );

  const preserveColorResponse = await updateLocation({
    id: "site-other",
    name: "موقع آخر",
    lat: 36.4,
    lng: 37.3,
    radiusMeters: 100,
  });
  assert.equal(
    preserveColorResponse.status,
    200,
    await preserveColorResponse.text(),
  );

  const renameEvent = await DB.prepare(
    "SELECT data_json AS data FROM employee_lifecycle_events WHERE employee_id='location-history-employee' AND event_type='TRANSFER' ORDER BY created_at,id LIMIT 1",
  ).first<any>();
  const renameData = JSON.parse(renameEvent?.data || "{}");
  assert.deepEqual(renameData.transferChanges.location_id, {
    from: "site-history",
    to: "site-history",
  });
  assert.deepEqual(renameData.locationNames, {
    from: "الموقع القديم",
    to: "الموقع الجديد",
  });

  const colorsAfterRename = await DB.prepare(
    "SELECT value FROM settings WHERE key='locationColors'",
  ).first<any>();
  assert.deepEqual(JSON.parse(colorsAfterRename?.value || "{}"), {
    "site-history": "#dc2626",
    "site-other": "#16a34a",
    "other-site": "#abcdef",
  });

  const deleteResponse = await app.fetch(
    new Request("https://hadir.local/api/locations/site-history", {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(deleteResponse.status, 200, await deleteResponse.text());
  const employees = await DB.prepare(
    "SELECT id,location_id AS locationId FROM employees WHERE id LIKE 'location-history-employee%' ORDER BY id",
  ).all<any>();
  assert.deepEqual(
    employees.results.map((row: any) => row.locationId),
    ["main", "main"],
  );

  const deleteEvents = await DB.prepare(
    "SELECT data_json AS data FROM employee_lifecycle_events WHERE employee_id='location-history-employee' AND event_type='TRANSFER' ORDER BY created_at DESC,id DESC",
  ).all<any>();
  assert.equal(deleteEvents.results.length, 2);
  const deleteData = JSON.parse(deleteEvents.results[0].data);
  assert.deepEqual(deleteData.transferChanges.location_id, {
    from: "site-history",
    to: "main",
  });
  assert.deepEqual(deleteData.locationNames, {
    from: "الموقع الجديد",
    to: "المقر الرئيسي",
  });

  const colorsAfterDelete = await DB.prepare(
    "SELECT value FROM settings WHERE key='locationColors'",
  ).first<any>();
  assert.deepEqual(JSON.parse(colorsAfterDelete?.value || "{}"), {
    "site-other": "#16a34a",
    "other-site": "#abcdef",
  });

  const deletedLocation = await DB.prepare(
    "SELECT id FROM locations WHERE id='site-history'",
  ).first<any>();
  assert.equal(deletedLocation, null);
});

test("active employee PATCH route records location and specialty changes atomically", async () => {
  const { DB, d1 } = createTestDb();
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
    CREATE TABLE locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius_meters REAL NOT NULL
    );

    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,created_at
    ) VALUES(
      'active-update-owner',
      'active-update-owner',
      'hash',
      'مالك التحديث',
      'owner',
      1,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO locations(id,name,lat,lng,radius_meters)
    VALUES
      ('main','المقر الرئيسي',36.2,37.1,100),
      ('site-before','الموقع السابق',36.3,37.2,100);
    INSERT INTO employees(id,job_number,name,status,location_id,specialties_json)
    VALUES(
      'active-update-employee',
      '8301',
      'موظف التحديث',
      'active',
      'site-before',
      '["تمريض"]'
    );
  `);

  const token = "active-update-owner-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "active-update-session",
    "active-update-owner",
    "admin",
    "owner",
    await tokenHash(token),
    now,
    now,
  ).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/employees/active-update-employee", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        locationId: "  main  ",
        specialties: ["طوارئ"],
      }),
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const employee = await DB.prepare(
    "SELECT location_id AS locationId,specialties_json AS specialtiesJson FROM employees WHERE id='active-update-employee'",
  ).first<any>();
  assert.equal(employee?.locationId, "main");
  assert.deepEqual(JSON.parse(employee?.specialtiesJson || "[]"), ["طوارئ"]);

  const event = await DB.prepare(
    "SELECT event_type AS eventType,data_json AS data FROM employee_lifecycle_events WHERE employee_id='active-update-employee' AND event_type='TRANSFER' ORDER BY created_at DESC,id DESC LIMIT 1",
  ).first<any>();
  assert.equal(event?.eventType, "TRANSFER");
  const data = JSON.parse(event?.data || "{}");
  assert.deepEqual(data.transferChanges.location_id, {
    from: "site-before",
    to: "main",
  });
  assert.deepEqual(data.transferChanges.specialties_json, {
    from: JSON.stringify(["تمريض"]),
    to: JSON.stringify(["طوارئ"]),
  });
  assert.deepEqual(data.locationNames, {
    from: "الموقع السابق",
    to: "المقر الرئيسي",
  });

  const audit = await DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='active-update-employee' AND action='employee:lifecycle:transfer'",
  ).first<any>();
  assert.equal(Number(audit?.count || 0), 1);
});

test("manager settings audit history is limited to entries authored by that manager", async () => {
  const { DB, d1 } = createTestDb();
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
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at)
      VALUES
        ('audit-manager','audit-manager','hash','مدير النطاق','manager',1,'org-a','2026-01-01T00:00:00.000Z'),
        ('other-manager','other-manager','hash','مدير آخر','manager',1,'org-b','2026-01-01T00:00:00.000Z'),
        ('audit-owner','audit-owner','hash','المالك','owner',1,'org-a','2026-01-01T00:00:00.000Z');
    INSERT INTO settings_audit_log
      (id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at)
      VALUES
        ('audit-row-manager','workStartTime','"08:00"','"09:00"','audit-manager','manager','تغيير المدير',0,'2026-12-20T08:00:00.000Z'),
        ('audit-row-other','workStartTime','"08:00"','"10:00"','other-manager','manager','تغيير مؤسسة أخرى',0,'2026-12-20T09:00:00.000Z'),
        ('audit-row-owner','workEndTime','"16:00"','"17:00"','audit-owner','owner','تغيير المالك',0,'2026-12-20T10:00:00.000Z');
  `);
  const now = new Date().toISOString();
  const managerToken = "manager-settings-history-token";
  const ownerToken = "owner-settings-history-token";
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("manager-history-session", "audit-manager", "admin", "manager", await tokenHash(managerToken), now, now).run();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("owner-history-session", "audit-owner", "admin", "owner", await tokenHash(ownerToken), now, now).run();

  const managerResponse = await app.fetch(
    new Request("https://hadir.local/api/settings/history?key=workStartTime", {
      headers: { authorization: `Bearer ${managerToken}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(managerResponse.status, 200);
  const managerRows = await managerResponse.json() as Array<{ actorId: string }>;
  assert.deepEqual(managerRows.map((row) => row.actorId), ["audit-manager"]);

  const ownerResponse = await app.fetch(
    new Request("https://hadir.local/api/settings/history", {
      headers: { authorization: `Bearer ${ownerToken}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(ownerResponse.status, 200);
  const ownerRows = await ownerResponse.json() as Array<{ actorId: string }>;
  assert.deepEqual(new Set(ownerRows.map((row) => row.actorId)), new Set(["audit-manager", "other-manager", "audit-owner"]));
});

test("manager specialty rename and deletion mutate only employees inside persisted organization and branch scope", async () => {
  const { DB, d1 } = createTestDb();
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
      id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at
    ) VALUES(
      'scoped-specialty-manager','scoped-specialty-manager','hash','مدير الفرع','manager',1,
      'organization-a','branch-a',NULL,'2026-01-01T00:00:00.000Z'
    );
    INSERT INTO employees(
      id,job_number,name,status,specialties_json,organization_id,branch_id,department_id
    ) VALUES
      ('specialty-in-scope','9301','موظف ضمن النطاق','active','["تمريض"]','organization-a','branch-a',NULL),
      ('specialty-other-branch','9302','موظف فرع آخر','active','["تمريض"]','organization-a','branch-b',NULL),
      ('specialty-other-org','9303','موظف مؤسسة أخرى','active','["تمريض"]','organization-b','branch-c',NULL);
    INSERT INTO settings(key,value)
    VALUES('specialties','["تمريض","إدارة"]');
  `);

  const token = "scoped-specialty-manager-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "scoped-specialty-manager-session",
    "scoped-specialty-manager",
    "admin",
    "manager",
    await tokenHash(token),
    now,
    now,
  ).run();

  const request = (path: string, body: Record<string, unknown>) =>
    app.fetch(
      new Request(`https://hadir.local${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
      {} as ExecutionContext,
    );

  const renameResponse = await request("/api/settings/specialties/rename", {
    oldName: "تمريض",
    newName: "طوارئ",
  });
  const renameBody = await renameResponse.json();
  assert.equal(renameResponse.status, 200, JSON.stringify(renameBody));
  assert.deepEqual(renameBody, { ok: true, updatedEmployees: 1 });

  const afterRename = await DB.prepare(
    "SELECT id,specialties_json AS specialtiesJson FROM employees ORDER BY id",
  ).all<any>();
  assert.deepEqual(
    afterRename.results.map((row: any) => [row.id, JSON.parse(row.specialtiesJson)]),
    [
      ["specialty-in-scope", ["طوارئ"]],
      ["specialty-other-branch", ["تمريض"]],
      ["specialty-other-org", ["تمريض"]],
    ],
  );

  const deleteResponse = await request("/api/settings/specialties/delete", {
    name: "طوارئ",
  });
  const deleteBody = await deleteResponse.json();
  assert.equal(deleteResponse.status, 200, JSON.stringify(deleteBody));
  assert.deepEqual(deleteBody, { ok: true, updatedEmployees: 1 });

  const afterDelete = await DB.prepare(
    "SELECT id,specialties_json AS specialtiesJson FROM employees ORDER BY id",
  ).all<any>();
  assert.deepEqual(
    afterDelete.results.map((row: any) => [row.id, JSON.parse(row.specialtiesJson)]),
    [
      ["specialty-in-scope", []],
      ["specialty-other-branch", ["تمريض"]],
      ["specialty-other-org", ["تمريض"]],
    ],
  );

  const history = await DB.prepare(
    "SELECT employee_id AS employeeId FROM employee_lifecycle_events WHERE event_type='TRANSFER' ORDER BY employee_id,created_at,id",
  ).all<any>();
  assert.deepEqual(history.results.map((row: any) => row.employeeId), [
    "specialty-in-scope",
    "specialty-in-scope",
  ]);
});



test("global settings are read-only to managers and never expose secret settings", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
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
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL,
      lng REAL,
      radius_meters INTEGER
    );
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at)
      VALUES('settings-manager','settings-manager','hash','مدير الإعدادات','manager',1,'org-settings','2026-01-01T00:00:00.000Z');
    INSERT INTO settings(key,value) VALUES
      ('workStartTime','"08:00"'),
      ('weatherApiKey','"private-weather-key"'),
      ('ownerPasswordHash','"private-owner-hash"');
  `);
  const token = "manager-global-settings-readonly-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("manager-global-settings-session", "settings-manager", "admin", "manager", await tokenHash(token), now, now).run();

  const get = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(get.status, 200);
  const visible = await get.json() as Record<string, unknown>;
  assert.equal(visible.workStartTime, "08:00");
  assert.equal("weatherApiKey" in visible, false);
  assert.equal("ownerPasswordHash" in visible, false);

  const put = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ workStartTime: "09:00" }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(put.status, 403);
  const stored = await DB.prepare("SELECT value FROM settings WHERE key='workStartTime'").first<any>();
  assert.equal(stored?.value, '"08:00"');
});
