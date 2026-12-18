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

test("settings writes append immutable audit history and redact secret values", async () => {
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
        timezone: "Europe/Paris",
        weatherApiKey: "must-not-be-recorded",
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
  const timezone = auditRows.results.find((row: any) => row.setting_key === "timezone");
  assert.equal(timezone.new_value, JSON.stringify("Europe/Paris"));
  assert.equal(timezone.actor_id, "settings-owner");
  assert.equal(timezone.reason, "تحديث إعدادات الاختبار");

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
    ALTER TABLE employees ADD COLUMN device_id TEXT;
    ALTER TABLE employees ADD COLUMN device_label TEXT;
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
  d1.exec("ALTER TABLE employees ADD COLUMN specialties_json TEXT NOT NULL DEFAULT '[]'");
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


test("employee location history preserves assignment periods across transfers", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT OR IGNORE INTO locations(id,name,lat,lng,radius_meters)
      VALUES ('main','المقر الرئيسي',0,0,100),('history-branch','فرع الاختبار',1,1,100);
    INSERT INTO employees(id,job_number,name,status,location_id)
      VALUES ('history-employee','9901','موظف سجل المواقع','active','main');
  `);
  await DB.prepare("UPDATE employees SET location_id='history-branch' WHERE id='history-employee'").run();
  await DB.prepare("UPDATE employees SET location_id='main' WHERE id='history-employee'").run();
  await DB.prepare("UPDATE locations SET name='المقر المحدث' WHERE id='main'").run();
  const history = await DB.prepare(
    "SELECT location_id,location_name,effective_from,effective_to,source FROM employee_location_history WHERE employee_id=? ORDER BY rowid ASC",
  ).bind("history-employee").all<any>();
  assert.equal(history.results.length, 3);
  assert.equal(history.results[0].location_id, "main");
  assert.equal(history.results[0].location_name, "المقر المحدث");
  assert.ok(history.results[0].effective_to);
  assert.equal(history.results[1].location_id, "history-branch");
  assert.ok(history.results[1].effective_to);
  assert.equal(history.results[2].location_id, "main");
  assert.equal(history.results[2].location_name, "المقر المحدث");
  assert.equal(history.results[2].effective_to, null);
  assert.ok(history.results.every((row: any) => row.source === "employee-assignment"));
});

test("deleting a non-main location reassigns employees to headquarters and removes its pin color", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_type TEXT NOT NULL,
      role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, revoked_at TEXT
    );
    INSERT OR IGNORE INTO locations(id,name,lat,lng,radius_meters)
      VALUES ('main','المقر الرئيسي',0,0,100),('branch-delete','فرع للحذف',1,1,100);
    INSERT INTO employees(id,job_number,name,status,location_id)
      VALUES
        ('delete-location-employee','9902','موظف الفرع الأول','active','branch-delete'),
        ('delete-location-employee-2','9904','موظف الفرع الثاني','active','branch-delete');
    INSERT INTO settings(key,value) VALUES('locationColors','{"branch-delete":"#dc2626"}')
      ON CONFLICT(key) DO UPDATE SET value=excluded.value;
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('location-owner','location-owner','hash','مالك المواقع','owner',1,'2026-01-01');
  `);
  const token = "delete-location-integration-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("location-session", "location-owner", "admin", "owner", await tokenHash(token), now, now).run();

  const colorSave = await app.fetch(
    new Request("https://hadir.local/api/locations", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        id: "branch-delete",
        name: "فرع للحذف",
        lat: 1,
        lng: 1,
        radiusMeters: 100,
        color: "#0ea5e9",
      }),
    }),
    { DB: DB as any } as any, {} as ExecutionContext,
  );
  assert.equal(colorSave.status, 200);
  const locationsReload = await app.fetch(
    new Request("https://hadir.local/api/locations", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any, {} as ExecutionContext,
  );
  const reloadedLocations = await locationsReload.json() as Array<{ id: string; color?: string }>;
  assert.equal(reloadedLocations.find((location) => location.id === "branch-delete")?.color, "#0ea5e9");

  const response = await app.fetch(
    new Request("https://hadir.local/api/locations/branch-delete", {
      method: "DELETE", headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any, {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, reassignedTo: "main" });
  const employee = await DB.prepare(
    "SELECT location_id AS locationId FROM employees WHERE id='delete-location-employee'",
  ).first<any>();
  assert.equal(employee.locationId, "main");
  const reassignedCount = await DB.prepare(
    "SELECT COUNT(*) AS count FROM employees WHERE location_id='main' AND id IN ('delete-location-employee','delete-location-employee-2')",
  ).first<{ count: number }>();
  assert.equal(Number(reassignedCount?.count || 0), 2);
  const retainedHistory = await DB.prepare(
    "SELECT location_name FROM employee_location_history WHERE employee_id='delete-location-employee' AND location_id='branch-delete' ORDER BY rowid DESC LIMIT 1",
  ).first<{ location_name: string }>();
  assert.equal(retainedHistory?.location_name, "فرع للحذف");
  const deletedLocation = await DB.prepare(
    "SELECT id FROM locations WHERE id='branch-delete'",
  ).first<any>();
  assert.equal(deletedLocation, null);
  const colors = await DB.prepare(
    "SELECT value FROM settings WHERE key='locationColors'",
  ).first<{ value: string }>();
  assert.equal(JSON.parse(colors?.value || "{}")["branch-delete"], undefined);
  const mainDelete = await app.fetch(
    new Request("https://hadir.local/api/locations/main", {
      method: "DELETE", headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any, {} as ExecutionContext,
  );
  assert.equal(mainDelete.status, 400);
});


test("renaming a specialty removes duplicate normalized names from employee records", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_type TEXT NOT NULL,
      role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, revoked_at TEXT
    );
    ALTER TABLE employees ADD COLUMN specialties_json TEXT NOT NULL DEFAULT '[]';
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('rename-specialty-owner','rename-specialty-owner','hash','مالك الاختصاص','owner',1,'2026-01-01');
    INSERT INTO employees(id,job_number,name,status,specialties_json)
      VALUES('rename-specialty-employee','9903','موظف الاختصاص','active','["تمريض","تمريض طوارئ","إدارة"]');
    INSERT INTO settings(key,value) VALUES('specialties','["تمريض","إدارة"]');
  `);
  const token = "rename-specialty-integration-token";
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("rename-specialty-session", "rename-specialty-owner", "admin", "owner", await tokenHash(token), now, now).run();

  const response = await app.fetch(
    new Request("https://hadir.local/api/settings/specialties/rename", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ oldName: "تمريض", newName: "تمريض طوارئ" }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, updatedEmployees: 1 });
  const employee = await DB.prepare(
    "SELECT specialties_json FROM employees WHERE id='rename-specialty-employee'",
  ).first<{ specialties_json: string }>();
  assert.deepEqual(JSON.parse(employee?.specialties_json || "[]"), ["تمريض طوارئ", "إدارة"]);
});
