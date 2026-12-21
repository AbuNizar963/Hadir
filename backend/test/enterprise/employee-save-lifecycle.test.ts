import { test } from "node:test";
import assert from "node:assert/strict";
import employeeSaveGateway from "../../src/employee-save-production-gateway";
import { createTestDb } from "./d1";
import { addDays, dayKey } from "../../src/enterprise/time";
import { reconstructEmployeeAssignment } from "../../src/professional-attendance-fact-builder";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

test("manager form can edit an employee without an organization assignment", async () => {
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
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-unassigned','owner-unassigned','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('emp-unassigned','904','موظف دون مؤسسة','active')",
  );

  const token = "employee-save-unassigned-test-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      "session-unassigned",
      "owner-unassigned",
      "admin",
      "owner",
      hash,
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-unassigned", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: "موظف دون مؤسسة - تم التحديث",
        jobNumber: "904",
        phone: "",
        status: "active",
        scheduleType: "ADMIN",
        workStartTime: "08:00",
        workEndTime: "16:00",
        gracePeriodMinutes: 10,
        workDays: [0, 1, 2, 3, 4],
        rotationDaysOn: 7,
        rotationDaysOff: 7,
        rotationStartDate: null,
        rotationDailyAttendanceEnabled: false,
        rotationDailyAttendanceTime: null,
        rotationDailyAttendanceGraceMinutes: 0,
        earlyCheckoutGraceMinutes: 0,
        jobRole: null,
        locationId: null,
        organizationId: null,
        branchId: null,
        departmentId: null,
        specialties: ["general"],
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT name,organization_id,branch_id,department_id FROM employees WHERE id='emp-unassigned'",
  ).first<any>();
  assert.equal(employee?.name, "موظف دون مؤسسة - تم التحديث");
  assert.equal(employee?.organization_id, null);
  assert.equal(employee?.branch_id, null);
  assert.equal(employee?.department_id, null);

  const policy = await d1.DB.prepare(
    "SELECT early_checkout_minutes FROM employee_checkout_policies WHERE employee_id='emp-unassigned'",
  ).first<any>();
  assert.equal(policy?.early_checkout_minutes, 0);

  const invalidScopeResponse = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-unassigned", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ branchId: "branch-without-organization" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );
  assert.equal(invalidScopeResponse.status, 403);
});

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
  await d1.d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("session-1","owner-1","admin","owner",hash,new Date().toISOString(),new Date().toISOString()).run();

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

  const roleUpdated = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jobRole: "مقدم — مسؤول المناوبة" }),
    }),
    env as any,
    {} as ExecutionContext,
  );
  assert.equal(roleUpdated.status, 200);
  const roleUpdatedBody = await roleUpdated.json() as {
    employee?: { jobRole?: string | null };
  };
  assert.equal(roleUpdatedBody.employee?.jobRole, "مقدم — مسؤول المناوبة");
  const storedJobRole = await d1.DB.prepare(
    "SELECT job_role AS jobRole FROM employees WHERE id='emp-1'",
  ).first<any>();
  assert.equal(storedJobRole?.jobRole, "مقدم — مسؤول المناوبة");

  const events = await d1.DB.prepare(
    "SELECT event_type AS eventType,reason FROM employee_lifecycle_events WHERE employee_id='emp-1' ORDER BY created_at",
  ).all<any>();
  assert.deepEqual(events.results.map((row: any) => row.eventType), ["SUSPEND", "RESUME", "TRANSFER"]);
  assert.ok(events.results.every((row: any) => String(row.reason).trim().length > 0));
  const roleTransfer = await d1.DB.prepare(
    "SELECT data_json AS dataJson FROM employee_lifecycle_events WHERE employee_id='emp-1' AND event_type='TRANSFER' LIMIT 1",
  ).first<any>();
  const roleTransferData = JSON.parse(String(roleTransfer?.dataJson || "{}"));
  assert.deepEqual(roleTransferData.transferChanges.job_role, {
    from: null,
    to: "مقدم — مسؤول المناوبة",
  });

  const archived = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ status: "inactive" }),
    }),
    env as any,
    {} as ExecutionContext,
  );
  assert.equal(archived.status, 200);
  const archivedBody = await archived.json() as {
    employee?: { status?: string };
  };
  assert.equal(archivedBody.employee?.status, "inactive");
  const archivedStorageStatus = await d1.DB.prepare(
    "SELECT status FROM employees WHERE id='emp-1'",
  ).first<any>();
  assert.equal(archivedStorageStatus?.status, "suspended");

  const rehired = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        status: "active",
        lifecycleReason: "إعادة الموظف إلى العمل بعد عودته",
      }),
    }),
    env as any,
    {} as ExecutionContext,
  );
  assert.equal(rehired.status, 200);

  const finalStatus = await d1.DB.prepare("SELECT status FROM employees WHERE id='emp-1'").first<any>();
  assert.equal(finalStatus?.status, "active");
  const finalEvents = await d1.DB.prepare(
    "SELECT event_type AS eventType,reason FROM employee_lifecycle_events WHERE employee_id='emp-1' ORDER BY effective_date,created_at,id",
  ).all<any>();
  assert.deepEqual(
    finalEvents.results.map((row: any) => row.eventType),
    ["SUSPEND", "RESUME", "TRANSFER", "TERMINATE", "REHIRE"],
  );
  assert.ok(finalEvents.results.every((row: any) => String(row.reason).trim().length > 0));
});

test("employee save clears explicitly removed branch and department assignments", async () => {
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
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,
      early_checkout_minutes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `);
  d1.d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-scope-clear','owner-scope-clear','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(
    "INSERT INTO organizations(id,name,active) VALUES('org-clear','المؤسسة التجريبية',1)",
  );
  d1.d1.exec(
    "INSERT INTO branches(id,organization_id,name,active) VALUES('branch-clear','org-clear','الفرع التجريبي',1)",
  );
  d1.d1.exec(
    "INSERT INTO departments(id,organization_id,branch_id,name,active) VALUES('department-clear','org-clear','branch-clear','القسم التجريبي',1)",
  );
  d1.d1.exec(
    "INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id) VALUES('emp-scope-clear','903','موظف اختبار النطاق','active','org-clear','branch-clear','department-clear')",
  );

  const token = "employee-save-scope-clear-test-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      "session-scope-clear",
      "owner-scope-clear",
      "admin",
      "owner",
      hash,
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-scope-clear", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ branchId: null, departmentId: null }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM employees WHERE id='emp-scope-clear'",
  ).first<any>();
  assert.equal(employee?.organizationId, "org-clear");
  assert.equal(employee?.branchId, null);
  assert.equal(employee?.departmentId, null);

  const transfer = await d1.DB.prepare(
    "SELECT event_type AS eventType,data_json AS data FROM employee_lifecycle_events WHERE employee_id='emp-scope-clear'",
  ).first<any>();
  assert.equal(transfer?.eventType, "TRANSFER");
  const changes = JSON.parse(transfer.data).transferChanges;
  assert.equal(changes.branch_id.to, null);
  assert.equal(changes.department_id.to, null);
  const scopeNames = JSON.parse(transfer.data).organizationalScopeNames;
  assert.equal(scopeNames.branch.from, "الفرع التجريبي");
  assert.equal(scopeNames.department.from, "القسم التجريبي");
});

test("employee schedule changes are effective-dated and preserve the previous assignment", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
  `);
  d1.d1.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-1','owner-2','x','مالك النظام','owner',1,'2026-01-01T00:00:00.000Z')");
  d1.d1.exec("INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,rotation_days_on,rotation_days_off) VALUES('emp-schedule','102','جدول الاختبار','active','ADMIN','09:00','16:00','[0,1,2,3,4]',4,4)");
  const token = "employee-schedule-history-test-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare("INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)").bind("session-schedule","owner-1","admin","owner",hash,new Date().toISOString(),new Date().toISOString()).run();
  const env = { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const response = await employeeSaveGateway.fetch(new Request("https://hadir.test/api/employees/emp-schedule", {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ scheduleType: "ROTATION", rotationStartDate: "2026-01-01", workStartTime: "08:00", workEndTime: "15:00", workDays: [0, 2, 4], rotationDaysOn: 5, rotationDaysOff: 2 }),
  }), env as any, {} as ExecutionContext);
  assert.equal(response.status, 200);
  const rows = await d1.DB.prepare("SELECT effective_from AS effectiveFrom,effective_to AS effectiveTo,schedule_json AS schedule FROM schedule_assignments WHERE employee_id='emp-schedule' ORDER BY effective_from").all<any>();
  assert.equal(rows.results.length, 2);
  assert.equal(rows.results[0].effectiveFrom, "2000-01-01");
  assert.ok(rows.results[0].effectiveTo < rows.results[1].effectiveFrom);
  assert.deepEqual(JSON.parse(rows.results[0].schedule).workDays, [0, 1, 2, 3, 4]);
  assert.deepEqual(JSON.parse(rows.results[1].schedule).workDays, [0, 2, 4]);
  assert.equal(JSON.parse(rows.results[1].schedule).segments[0].start, "08:00");
  assert.equal(JSON.parse(rows.results[1].schedule).rotation.onDays, 5);
});

test("employee grace-period edits preserve advanced multi-segment schedule history", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
    );
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-advanced-schedule','owner-advanced-schedule','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes)
      VALUES('emp-advanced-schedule','781','موظف جدول متقدم','active','ADMIN','08:00','17:00','[0,1,2,3,4]',10);
  `);
  const today = dayKey(new Date(), "Asia/Damascus");
  const originalSchedule = {
    kind: "SPLIT",
    workDays: [0, 1, 2, 3, 4],
    segments: [
      { start: "08:00", end: "12:00" },
      { start: "14:00", end: "17:00" },
    ],
    graceMinutes: 10,
  };
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason) VALUES(?,?,?,?,?,?,?,?,?)",
  ).bind(
    "advanced-current",
    "emp-advanced-schedule",
    "2020-01-01",
    null,
    JSON.stringify(originalSchedule),
    "p1",
    "2026-01-01T00:00:00.000Z",
    "owner-advanced-schedule",
    "جدول فترتين",
  ).run();

  const token = "employee-advanced-schedule-preserve-token";
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-advanced-schedule",
    "owner-advanced-schedule",
    "admin",
    "owner",
    await tokenHash(token),
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-advanced-schedule", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ gracePeriodMinutes: 15 }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const rows = await d1.DB.prepare(
    "SELECT schedule_json AS schedule FROM schedule_assignments WHERE employee_id='emp-advanced-schedule' AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",
  ).bind(today, today).all<any>();
  assert.equal(rows.results.length, 1);
  const savedSchedule = JSON.parse(rows.results[0].schedule);
  assert.equal(savedSchedule.kind, "SPLIT");
  assert.deepEqual(savedSchedule.segments, originalSchedule.segments);
  assert.equal(savedSchedule.graceMinutes, 15);
  const lifecycle = await d1.DB.prepare(
    `SELECT data_json AS dataJson
       FROM employee_lifecycle_events
      WHERE employee_id='emp-advanced-schedule'
        AND event_type='TRANSFER'
        AND data_json LIKE '%"source":"employee-save"%'
      ORDER BY created_at DESC
      LIMIT 1`,
  ).first<any>();
  assert.ok(lifecycle?.dataJson);
  const transferChanges = JSON.parse(lifecycle.dataJson).transferChanges;
  assert.deepEqual(JSON.parse(transferChanges.schedule_json.from).segments, originalSchedule.segments);
  assert.deepEqual(JSON.parse(transferChanges.schedule_json.to).segments, originalSchedule.segments);
});

test("employee editor rejects legacy time edits that would flatten an advanced schedule", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
    );
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-advanced-reject','owner-advanced-reject','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes)
      VALUES('emp-advanced-reject','782','موظف جدول متقدم','active','ADMIN','08:00','17:00','[0,1,2,3,4]',10);
  `);
  const today = dayKey(new Date(), "Asia/Damascus");
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason) VALUES(?,?,?,?,?,?,?,?,?)",
  ).bind(
    "advanced-reject-current",
    "emp-advanced-reject",
    "2020-01-01",
    null,
    JSON.stringify({
      kind: "SPLIT",
      workDays: [0, 1, 2, 3, 4],
      segments: [{ start: "08:00", end: "12:00" }, { start: "14:00", end: "17:00" }],
    }),
    "p1",
    "2026-01-01T00:00:00.000Z",
    "owner-advanced-reject",
    "جدول فترتين",
  ).run();

  const token = "employee-advanced-schedule-reject-token";
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-advanced-reject",
    "owner-advanced-reject",
    "admin",
    "owner",
    await tokenHash(token),
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-advanced-reject", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "يجب ألا يتغير", workStartTime: "09:00" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 409, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT name,work_start_time AS workStartTime FROM employees WHERE id='emp-advanced-reject'",
  ).first<any>();
  assert.equal(employee?.name, "موظف جدول متقدم");
  assert.equal(employee?.workStartTime, "08:00");
  const schedule = await d1.DB.prepare(
    "SELECT effective_from AS effectiveFrom,effective_to AS effectiveTo FROM schedule_assignments WHERE id='advanced-reject-current'",
  ).first<any>();
  assert.equal(schedule?.effectiveFrom, "2020-01-01");
  assert.equal(schedule?.effectiveTo, null);
});

test("editing employee details does not rewrite an unchanged schedule or collide with a future assignment", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
  `);
  d1.d1.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-edit','owner-edit','x','مالك النظام','owner',1,'2026-01-01T00:00:00.000Z')");
  d1.d1.exec("INSERT INTO employees(id,job_number,name,phone,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes,rotation_days_on,rotation_days_off) VALUES('emp-edit','201','قبل التعديل','111','active','ADMIN','09:00','16:00','[0,1,2,3,4]',10,NULL,NULL)");
  d1.d1.exec(`
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES(
      'identity-edit','emp-edit','TRANSFER','2020-01-01',
      '{"identityChanges":{"name":{"from":"قبل التعديل","to":"قبل التعديل"},"job_number":{"from":"201","to":"201"}}}',
      'initial identity snapshot','owner-edit','2020-01-01T00:00:00.000Z'
    );
  `);
  const today = dayKey(new Date(), "Asia/Damascus");
  const future = addDays(today, 30);
  const futureMinusOne = addDays(future, -1);
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).bind(
    "edit-current",
    "emp-edit",
    "2020-01-01",
    futureMinusOne,
    JSON.stringify({
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4],
      segments: [{ start: "09:00", end: "16:00" }],
      graceMinutes: 10,
    }),
    "p1",
    "2026-01-01T00:00:00.000Z",
    "owner-edit",
    "جدول قائم",
    null,
  ).run();
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).bind("edit-future", "emp-edit", future, null, JSON.stringify({ kind: "ROTATION" }), "p1", "2026-01-01T00:00:00.000Z", "owner-edit", "جدول مستقبلي", "edit-current").run();

  const token = "employee-edit-details-future-schedule-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("session-edit", "owner-edit", "admin", "owner", hash, new Date().toISOString(), new Date().toISOString()).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-edit", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "بعد التعديل",
        jobNumber: "201",
        phone: "222",
        status: "active",
        scheduleType: "ADMIN",
        rotationStartDate: null,
        workStartTime: "09:00",
        workEndTime: "16:00",
        gracePeriodMinutes: 10,
        workDays: [0, 1, 2, 3, 4],
        rotationDaysOn: 7,
        rotationDaysOff: 7,
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const employee = await d1.DB.prepare("SELECT name,phone FROM employees WHERE id='emp-edit'").first<any>();
  assert.equal(employee?.name, "بعد التعديل");
  assert.equal(employee?.phone, "222");
  const schedules = await d1.DB.prepare(
    "SELECT id,effective_from AS effectiveFrom,effective_to AS effectiveTo FROM schedule_assignments WHERE employee_id='emp-edit' ORDER BY effective_from",
  ).all<any>();
  assert.deepEqual(
    schedules.results.map((row: any) => ({
      id: row.id,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
    })),
    [
      { id: "edit-current", effectiveFrom: "2020-01-01", effectiveTo: futureMinusOne },
      { id: "edit-future", effectiveFrom: future, effectiveTo: null },
    ],
  );
});

test("a real schedule change ends before the next future assignment instead of overlapping it", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
  `);
  d1.d1.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-schedule-future','owner-schedule-future','x','مالك النظام','owner',1,'2026-01-01T00:00:00.000Z')");
  d1.d1.exec("INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes,rotation_days_on,rotation_days_off) VALUES('emp-schedule-future','202','جدول مستقبلي','active','ADMIN','09:00','16:00','[0,1,2,3,4]',10,4,4)");
  const today = dayKey(new Date(), "Asia/Damascus");
  const yesterday = addDays(today, -1);
  const future = addDays(today, 30);
  const futureMinusOne = addDays(future, -1);
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).bind("schedule-current", "emp-schedule-future", "2020-01-01", futureMinusOne, JSON.stringify({ kind: "FIXED" }), "p1", "2026-01-01T00:00:00.000Z", "owner-schedule-future", "جدول قائم", null).run();
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).bind("schedule-next", "emp-schedule-future", future, null, JSON.stringify({ kind: "ROTATION" }), "p1", "2026-01-01T00:00:00.000Z", "owner-schedule-future", "جدول مستقبلي", "schedule-current").run();

  const token = "employee-schedule-future-update-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("session-schedule-future", "owner-schedule-future", "admin", "owner", hash, new Date().toISOString(), new Date().toISOString()).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-schedule-future", {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        scheduleType: "ADMIN",
        rotationStartDate: null,
        workStartTime: "08:00",
        workEndTime: "16:00",
        gracePeriodMinutes: 10,
        workDays: [0, 1, 2, 3, 4],
        rotationDaysOn: 4,
        rotationDaysOff: 4,
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const schedules = await d1.DB.prepare(
    "SELECT id,effective_from AS effectiveFrom,effective_to AS effectiveTo,schedule_json AS schedule FROM schedule_assignments WHERE employee_id='emp-schedule-future' ORDER BY effective_from",
  ).all<any>();
  assert.equal(schedules.results.length, 3);
  assert.equal(schedules.results[0].effectiveTo, yesterday);
  assert.equal(schedules.results[1].effectiveFrom, today);
  assert.equal(schedules.results[1].effectiveTo, futureMinusOne);
  assert.equal(JSON.parse(schedules.results[1].schedule).segments[0].start, "08:00");
  assert.equal(schedules.results[2].id, "schedule-next");
  assert.equal(schedules.results[2].effectiveFrom, future);
  assert.equal(schedules.results[2].effectiveTo, null);
});

test("rotation schedule updates reject missing or invalid start times and invalid dates", async () => {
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
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-rotation','owner-rotation','x','مالك النظام','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,rotation_start_date,work_start_time,work_end_time,rotation_days_on,rotation_days_off) VALUES('emp-rotation','103','مناوبة الاختبار','active','ROTATION','2026-01-01',NULL,NULL,4,4)",
  );
  const token = "employee-rotation-validation-test-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-rotation",
    "owner-rotation",
    "admin",
    "owner",
    hash,
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const env = { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const request = (body: Record<string, unknown>) =>
    employeeSaveGateway.fetch(
      new Request("https://hadir.test/api/employees/emp-rotation", {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      env as any,
      {} as ExecutionContext,
    );

  const missingStart = await request({
    scheduleType: "ROTATION",
    rotationStartDate: "2026-01-01",
    rotationDaysOn: 5,
    rotationDaysOff: 4,
  });
  assert.equal(missingStart.status, 400);

  const invalidStart = await request({
    scheduleType: "ROTATION",
    rotationStartDate: "2026-01-01",
    workStartTime: "25:90",
  });
  assert.equal(invalidStart.status, 400);

  const missingEnd = await request({
    scheduleType: "ROTATION",
    rotationStartDate: "2026-01-01",
    workStartTime: "08:00",
  });
  assert.equal(missingEnd.status, 400);

  const invalidDate = await request({
    scheduleType: "ROTATION",
    rotationStartDate: "2026-02-30",
    workStartTime: "08:00",
    workEndTime: "16:00",
  });
  assert.equal(invalidDate.status, 400);

  const unchanged = await d1.DB.prepare(
    "SELECT work_start_time AS workStartTime,rotation_start_date AS rotationStartDate FROM employees WHERE id='emp-rotation'",
  ).first<any>();
  assert.equal(unchanged?.workStartTime, null);
  assert.equal(unchanged?.rotationStartDate, "2026-01-01");

  const normalized = await request({
    scheduleType: "ROTATION",
    workStartTime: "8:00",
    workEndTime: "16:00",
  });
  assert.equal(normalized.status, 200);
  const saved = await d1.DB.prepare(
    "SELECT work_start_time AS workStartTime,work_end_time AS workEndTime FROM employees WHERE id='emp-rotation'",
  ).first<any>();
  assert.equal(saved?.workStartTime, "08:00");
  assert.equal(saved?.workEndTime, "16:00");
});

test("employee save reports a safe request ID and rolls back the full batch on a database failure", async () => {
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
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('owner-failure','owner-failure','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('emp-failure','901','موظف قبل الفشل','active')",
  );

  // Force the final audit statement in the transactional batch to fail,
  // after the employee update and lifecycle-event insert have been attempted.
  d1.d1.exec(`
    CREATE TRIGGER reject_employee_save_audit
    BEFORE INSERT ON enterprise_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'forced employee-save test failure');
    END;
  `);

  const token = "employee-save-failure-path-test-token";
  const hash = await tokenHash(token);
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      "session-failure",
      "owner-failure",
      "admin",
      "owner",
      hash,
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();

  const requestId = "employee-save-test-request-901";
  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-failure", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-request-id": requestId,
      },
      body: JSON.stringify({ status: "suspended" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 500);
  const body = await response.json() as { error?: string; requestId?: string };
  assert.equal(body.error, "تعذر تحديث بيانات الموظف");
  assert.equal(body.requestId, requestId);
  assert.equal(JSON.stringify(body).includes("forced employee-save test failure"), false);

  const employee = await d1.DB.prepare(
    "SELECT status FROM employees WHERE id='emp-failure'",
  ).first<any>();
  assert.equal(employee?.status, "active");

  const lifecycleEvents = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-failure'",
  ).first<any>();
  assert.equal(Number(lifecycleEvents?.count || 0), 0);

  const auditEvents = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='emp-failure'",
  ).first<any>();
  assert.equal(Number(auditEvents?.count || 0), 0);
});

test("production employee save rejects device binding changes outside the approved rebind flow", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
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

    ALTER TABLE employees ADD COLUMN device_fingerprint TEXT;
    ALTER TABLE employees ADD COLUMN device_bound_at TEXT;
    ALTER TABLE employees ADD COLUMN device_last_seen_at TEXT;
    ALTER TABLE employees ADD COLUMN device_binding_reset_at TEXT;
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,created_at
    ) VALUES(
      'device-edit-owner','device-edit-owner','hash','مالك الاختبار','owner',1,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO employees(
      id,job_number,name,status,device_id,device_label,device_fingerprint
    ) VALUES(
      'device-edit-employee','905','موظف الجهاز','active',
      'trusted-device-905','الهاتف الموثوق','trusted-fingerprint-905'
    );
  `);

  const token = "production-device-edit-protection-token";
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "device-edit-session",
    "device-edit-owner",
    "admin",
    "owner",
    await tokenHash(token),
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/device-edit-employee", {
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
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 400);
  const data = await response.json() as { code?: string };
  assert.equal(data.code, "DEVICE_CHANGE_REQUIRES_APPROVAL");

  const employee = await d1.DB.prepare(
    "SELECT device_id AS deviceId,device_label AS deviceLabel,device_fingerprint AS fingerprint FROM employees WHERE id='device-edit-employee'",
  ).first<any>();
  assert.equal(employee?.deviceId, "trusted-device-905");
  assert.equal(employee?.deviceLabel, "الهاتف الموثوق");
  assert.equal(employee?.fingerprint, "trusted-fingerprint-905");
});

test("employee location and specialty changes are captured together in immutable lifecycle history", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL
    );

    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-assignment-history','owner-assignment-history','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO locations(id,name,lat,lng,radius_meters)
      VALUES('main','المقر الرئيسي',0,0,100),('site-old','الموقع السابق',1,1,100);
    INSERT INTO employees(id,job_number,name,status,location_id,specialties_json)
      VALUES('emp-assignment-history','777','موظف التاريخ','active','site-old','["تمريض"]');
  `);
  const hireDate = addDays(dayKey(new Date(), "Asia/Damascus"), -30);
  await d1.DB.prepare(
    "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
  ).bind(
    "hire-assignment-history",
    "emp-assignment-history",
    "HIRE",
    hireDate,
    JSON.stringify({
      assignment: {
        locationId: "site-old",
        locationName: "الموقع السابق",
        specialties: ["تمريض"],
      },
    }),
    "خط أساس اختبار سجل التعيين",
    "owner-assignment-history",
    new Date().toISOString(),
  ).run();
  const token = "employee-assignment-history-test-token";
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-assignment-history",
    "owner-assignment-history",
    "admin",
    "owner",
    await tokenHash(token),
    new Date().toISOString(),
    new Date().toISOString(),
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-assignment-history", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        locationId: "main",
        specialties: [" طوارئ ", "طوارئ"],
        name: "موظف التاريخ بعد التعديل",
        jobNumber: "7788",
        phone: "0991234567",
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT location_id AS locationId,specialties_json AS specialtiesJson FROM employees WHERE id='emp-assignment-history'",
  ).first<any>();
  assert.equal(employee?.locationId, "main");
  assert.deepEqual(JSON.parse(employee?.specialtiesJson || "[]"), ["طوارئ"]);

  const event = await d1.DB.prepare(
    "SELECT event_type AS eventType,data_json AS data FROM employee_lifecycle_events WHERE employee_id='emp-assignment-history' AND event_type='TRANSFER' ORDER BY created_at DESC LIMIT 1",
  ).first<any>();
  assert.equal(event?.eventType, "TRANSFER");
  const transferEventCount = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-assignment-history' AND event_type='TRANSFER'",
  ).first<any>();
  assert.equal(Number(transferEventCount?.count || 0), 1, "one save must create one combined TRANSFER event");
  const transferAuditCount = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='emp-assignment-history' AND action='employee:lifecycle:transfer'",
  ).first<any>();
  assert.equal(Number(transferAuditCount?.count || 0), 1, "one save must create one matching transfer audit entry");
  const data = JSON.parse(event?.data || "{}");
  assert.deepEqual(data.transferChanges.location_id, { from: "site-old", to: "main" });
  assert.deepEqual(data.transferChanges.specialties_json, {
    from: JSON.stringify(["تمريض"]),
    to: JSON.stringify(["طوارئ"]),
  });
  assert.deepEqual(data.locationNames, {
    from: "الموقع السابق",
    to: "المقر الرئيسي",
  });
  assert.deepEqual(data.identityChanges.name, {
    from: "موظف التاريخ",
    to: "موظف التاريخ بعد التعديل",
  });
  assert.deepEqual(data.identityChanges.job_number, {
    from: "777",
    to: "7788",
  });
  assert.deepEqual(data.identityChanges.phone, {
    from: "",
    to: "0991234567",
  });
  const identityAudit = await d1.DB.prepare(
    "SELECT detail FROM enterprise_audit_log WHERE action='employee:lifecycle:transfer' AND subject='emp-assignment-history' ORDER BY timestamp DESC LIMIT 1",
  ).first<{ detail: string }>();
  assert.deepEqual(
    JSON.parse(identityAudit?.detail || "{}").identityChanges,
    data.identityChanges,
  );

  // Verify the persisted employee-save event can be consumed by the same
  // reconstruction path used by attendance reporting.
  const lifecycleRows = await d1.DB.prepare(
    "SELECT event_type AS eventType,effective_date AS effectiveDate,data_json AS dataJson,created_at AS createdAt FROM employee_lifecycle_events WHERE employee_id='emp-assignment-history' ORDER BY effective_date,created_at,id",
  ).all<any>();
  const transferDay = String(
    lifecycleRows.results?.find((row: any) => row.eventType === "TRANSFER")?.effectiveDate || "",
  );
  assert.match(transferDay, /^\d{4}-\d{2}-\d{2}$/);
  const historicalAssignment = reconstructEmployeeAssignment(
    {
      locationId: "main",
      locationName: "المقر الرئيسي",
      specialties: ["طوارئ"],
    },
    lifecycleRows.results || [],
    addDays(transferDay, -1),
    addDays(transferDay, 1),
  );
  assert.equal(historicalAssignment.locationId, "site-old");
  assert.equal(historicalAssignment.locationName, "الموقع السابق");
  assert.deepEqual(historicalAssignment.specialties, ["تمريض"]);
  assert.equal(historicalAssignment.locationHistoryQuality, "lifecycle-reconstructed");
  assert.equal(historicalAssignment.specialtyHistoryQuality, "lifecycle-reconstructed");

  const invalidLocationResponse = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-assignment-history", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ locationId: "missing-location" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );
  assert.equal(invalidLocationResponse.status, 400, await invalidLocationResponse.text());
  const unchangedEmployee = await d1.DB.prepare(
    "SELECT location_id AS locationId FROM employees WHERE id='emp-assignment-history'",
  ).first<any>();
  assert.equal(unchangedEmployee?.locationId, "main");
});

test("employee assignment changes fail closed when immutable lifecycle history is unavailable", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
    );
    CREATE TABLE locations (
      id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL
    );

    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-no-history','owner-no-history','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO locations(id,name,lat,lng,radius_meters)
      VALUES('main','المقر الرئيسي',0,0,100);
    INSERT INTO employees(id,job_number,name,status,location_id,specialties_json)
      VALUES('emp-no-history','778','موظف بلا سجل','active',NULL,'[]');
    DROP TABLE employee_lifecycle_events;
  `);

  const token = "employee-assignment-no-history-test-token";
  const now = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-no-history",
    "owner-no-history",
    "admin",
    "owner",
    await tokenHash(token),
    now,
    now,
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-no-history", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ locationId: "main" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 503, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT location_id AS locationId FROM employees WHERE id='emp-no-history'",
  ).first<any>();
  assert.equal(employee?.locationId, null);
});

test("schedule edits fail closed when effective-dated schedule history is unavailable", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL,role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS employee_checkout_policies (
      employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
    );
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-no-schedule-history','owner-no-schedule-history','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status,work_start_time,work_end_time)
      VALUES('emp-no-schedule-history','779','موظف بلا سجل دوام','active','08:00','16:00');
    DROP TABLE schedule_assignments;
  `);

  const token = "employee-schedule-history-unavailable-test-token";
  const timestamp = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-no-schedule-history",
    "owner-no-schedule-history",
    "admin",
    "owner",
    await tokenHash(token),
    timestamp,
    timestamp,
  ).run();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-no-schedule-history", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ workStartTime: "09:00", workEndTime: "17:00" }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 503, await response.text());
  const employee = await d1.DB.prepare(
    "SELECT work_start_time AS workStartTime,work_end_time AS workEndTime FROM employees WHERE id='emp-no-schedule-history'",
  ).first<any>();
  assert.equal(employee?.workStartTime, "08:00");
  assert.equal(employee?.workEndTime, "16:00");
});

test("employee save reports a job-number conflict when a concurrent save wins after preflight", async () => {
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
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-job-race','owner-job-race','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status)
      VALUES('emp-job-race','910','الموظف الأصلي','active');
  `);

  const token = "employee-job-number-race-test-token";
  const timestamp = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-job-race",
    "owner-job-race",
    "admin",
    "owner",
    await tokenHash(token),
    timestamp,
    timestamp,
  ).run();

  const originalBatch = d1.DB.batch.bind(d1.DB);
  let competingSaveApplied = false;
  (d1.DB as any).batch = async (statements: any[]) => {
    // Simulate another request committing the same job number after this
    // request's preflight duplicate query but before its own D1 batch.
    await d1.DB.prepare(
      "INSERT INTO employees(id,job_number,name,status) VALUES(?,?,?,?)",
    ).bind(
      "emp-job-race-winner",
      "911",
      "موظف آخر",
      "active",
    ).run();
    competingSaveApplied = true;
    return originalBatch(statements);
  };

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-job-race", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jobNumber: "911",
        name: "اسم يجب ألا يُحفظ",
        status: "suspended",
        earlyCheckoutGraceMinutes: 20,
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(competingSaveApplied, true);
  assert.equal(response.status, 409);
  const body = await response.json() as { code?: string; error?: string };
  assert.equal(body.code, "EMPLOYEE_JOB_NUMBER_CONFLICT");
  assert.equal(body.error, "الرقم الوظيفي مستخدم من موظف آخر");

  const originalEmployee = await d1.DB.prepare(
    "SELECT job_number,name,status FROM employees WHERE id='emp-job-race'",
  ).first<any>();
  assert.equal(originalEmployee?.job_number, "910");
  assert.notEqual(originalEmployee?.name, "اسم يجب ألا يُحفظ");
  assert.equal(originalEmployee?.status, "active");

  const lifecycleEvents = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-job-race'",
  ).first<any>();
  assert.equal(Number(lifecycleEvents?.count || 0), 0);

  const auditEvents = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='emp-job-race'",
  ).first<any>();
  assert.equal(Number(auditEvents?.count || 0), 0);

  const checkoutPolicy = await d1.DB.prepare(
    "SELECT early_checkout_minutes FROM employee_checkout_policies WHERE employee_id='emp-job-race'",
  ).first<any>();
  assert.equal(checkoutPolicy, null);
});

test("employee save rejects a stale profile version and leaves all dependent writes untouched", async () => {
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
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-stale-profile','owner-stale-profile','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status,work_start_time,work_end_time,work_days_json)
      VALUES('emp-stale-profile','920','الاسم الأصلي','active','08:00','16:00','[0,1,2,3,4]');
  `);

  const token = "employee-stale-profile-test-token";
  const timestamp = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-stale-profile",
    "owner-stale-profile",
    "admin",
    "owner",
    await tokenHash(token),
    timestamp,
    timestamp,
  ).run();

  const original = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-stale-profile'",
  ).first<any>();
  assert.ok(original?.profileVersion);
  assert.ok(original?.scheduleVersion);

  const originalBatch = d1.DB.batch.bind(d1.DB);
  let competingSaveApplied = false;
  (d1.DB as any).batch = async (statements: any[]) => {
    await d1.DB.prepare(
      "UPDATE employees SET name=? WHERE id=?",
    ).bind("اسم أحدث من مستخدم آخر", "emp-stale-profile").run();
    competingSaveApplied = true;
    return originalBatch(statements);
  };

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-stale-profile", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        expectedProfileVersion: original.profileVersion,
        expectedScheduleVersion: original.scheduleVersion,
        jobNumber: "920",
        name: "تعديل قديم يجب ألا يُحفظ",
        status: "suspended",
        workStartTime: "09:00",
        workEndTime: "17:00",
        gracePeriodMinutes: 15,
        earlyCheckoutGraceMinutes: 25,
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(competingSaveApplied, true);
  assert.equal(response.status, 409);
  const body = await response.json() as { code?: string };
  assert.equal(body.code, "EMPLOYEE_EDIT_CONFLICT");

  const employee = await d1.DB.prepare(
    "SELECT name,status,work_start_time AS workStartTime,profile_version AS profileVersion FROM employees WHERE id='emp-stale-profile'",
  ).first<any>();
  assert.equal(employee?.name, "اسم أحدث من مستخدم آخر");
  assert.equal(employee?.status, "active");
  assert.equal(employee?.workStartTime, "08:00");
  assert.notEqual(employee?.profileVersion, original.profileVersion);

  const schedules = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM schedule_assignments WHERE employee_id='emp-stale-profile'",
  ).first<any>();
  assert.equal(Number(schedules?.count || 0), 0);
  const lifecycle = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-stale-profile'",
  ).first<any>();
  assert.equal(Number(lifecycle?.count || 0), 0);
  const audit = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE subject='emp-stale-profile'",
  ).first<any>();
  assert.equal(Number(audit?.count || 0), 0);
  const policy = await d1.DB.prepare(
    "SELECT early_checkout_minutes FROM employee_checkout_policies WHERE employee_id='emp-stale-profile'",
  ).first<any>();
  assert.equal(policy, null);
});

test("employee save rejects a stale schedule assignment version even when profile fields did not change", async () => {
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
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-stale-schedule','owner-stale-schedule','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status,work_start_time,work_end_time,work_days_json)
      VALUES('emp-stale-schedule','921','موظف الجدول','active','08:00','16:00','[0,1,2,3,4]');
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason
    ) VALUES(
      'schedule-stale-schedule','emp-stale-schedule','2000-01-01',NULL,
      '{"kind":"FIXED","start":"08:00","end":"16:00","workDays":[0,1,2,3,4]}',
      'p1','2026-01-01T00:00:00.000Z','owner-stale-schedule','initial'
    );
  `);

  const token = "employee-stale-schedule-test-token";
  const timestamp = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-stale-schedule",
    "owner-stale-schedule",
    "admin",
    "owner",
    await tokenHash(token),
    timestamp,
    timestamp,
  ).run();

  const original = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-stale-schedule'",
  ).first<any>();
  const originalSchedule = await d1.DB.prepare(
    "SELECT schedule_json AS scheduleJson FROM schedule_assignments WHERE id='schedule-stale-schedule'",
  ).first<any>();

  const originalBatch = d1.DB.batch.bind(d1.DB);
  let competingScheduleApplied = false;
  (d1.DB as any).batch = async (statements: any[]) => {
    await d1.DB.prepare(
      "UPDATE schedule_assignments SET schedule_json=? WHERE id=?",
    ).bind(
      '{"kind":"FIXED","start":"07:00","end":"15:00","workDays":[0,1,2,3,4]}',
      "schedule-stale-schedule",
    ).run();
    competingScheduleApplied = true;
    return originalBatch(statements);
  };

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-stale-schedule", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        expectedProfileVersion: original.profileVersion,
        expectedScheduleVersion: original.scheduleVersion,
        jobNumber: "921",
        name: "موظف الجدول",
        workStartTime: "09:00",
        workEndTime: "17:00",
        workDays: [0,1,2,3,4],
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(competingScheduleApplied, true);
  assert.equal(response.status, 409);
  const body = await response.json() as { code?: string };
  assert.equal(body.code, "EMPLOYEE_EDIT_CONFLICT");

  const employee = await d1.DB.prepare(
    "SELECT work_start_time AS workStartTime,work_end_time AS workEndTime,profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-stale-schedule'",
  ).first<any>();
  assert.equal(employee?.workStartTime, "08:00");
  assert.equal(employee?.workEndTime, "16:00");
  assert.equal(employee?.profileVersion, original.profileVersion);
  assert.notEqual(employee?.scheduleVersion, original.scheduleVersion);

  const schedule = await d1.DB.prepare(
    "SELECT schedule_json AS scheduleJson FROM schedule_assignments WHERE id='schedule-stale-schedule'",
  ).first<any>();
  assert.notEqual(schedule?.scheduleJson, originalSchedule?.scheduleJson);
  assert.match(String(schedule?.scheduleJson || ""), /07:00/);
  const schedules = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM schedule_assignments WHERE employee_id='emp-stale-schedule'",
  ).first<any>();
  assert.equal(Number(schedules?.count || 0), 1);
  const lifecycle = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-stale-schedule'",
  ).first<any>();
  assert.equal(Number(lifecycle?.count || 0), 0);
  const policy = await d1.DB.prepare(
    "SELECT early_checkout_minutes FROM employee_checkout_policies WHERE employee_id='emp-stale-schedule'",
  ).first<any>();
  assert.equal(policy, null);
});

test("employee profile versions advance for profile edits but not technical device updates", async () => {
  const d1 = createTestDb();
  d1.d1.exec(`
    INSERT INTO employees(id,job_number,name,status)
      VALUES('emp-profile-version','922','موظف النسخة','active');
  `);

  const initial = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-profile-version'",
  ).first<any>();

  await d1.DB.prepare(
    "UPDATE employees SET device_id=?,device_label=? WHERE id=?",
  ).bind("device-profile-version", "هاتف الاختبار", "emp-profile-version").run();

  const afterDevice = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-profile-version'",
  ).first<any>();
  assert.equal(afterDevice?.profileVersion, initial?.profileVersion);
  assert.equal(afterDevice?.scheduleVersion, initial?.scheduleVersion);

  await d1.DB.prepare(
    "UPDATE employees SET name=? WHERE id=?",
  ).bind("اسم جديد", "emp-profile-version").run();

  const afterProfile = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion FROM employees WHERE id='emp-profile-version'",
  ).first<any>();
  assert.notEqual(afterProfile?.profileVersion, initial?.profileVersion);
  await d1.DB.prepare(
    "INSERT INTO employee_checkout_policies(employee_id,early_checkout_minutes,updated_at) VALUES(?,?,?)",
  ).bind("emp-profile-version", 20, new Date().toISOString()).run();
  const afterPolicy = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion FROM employees WHERE id='emp-profile-version'",
  ).first<any>();
  assert.notEqual(afterPolicy?.profileVersion, afterProfile?.profileVersion);
});

test("employee save accepts the current profile version and returns the advanced version", async () => {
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
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at)
      VALUES('owner-profile-version-success','owner-profile-version-success','x','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees(id,job_number,name,status)
      VALUES('emp-profile-version-success','923','الاسم السابق','active');
  `);

  const token = "employee-profile-version-success-token";
  const timestamp = new Date().toISOString();
  await d1.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "session-profile-version-success",
    "owner-profile-version-success",
    "admin",
    "owner",
    await tokenHash(token),
    timestamp,
    timestamp,
  ).run();

  const initial = await d1.DB.prepare(
    "SELECT profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-profile-version-success'",
  ).first<any>();

  const response = await employeeSaveGateway.fetch(
    new Request("https://hadir.test/api/employees/emp-profile-version-success", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        expectedProfileVersion: initial?.profileVersion,
        expectedScheduleVersion: initial?.scheduleVersion,
        jobNumber: "923",
        name: "الاسم بعد التحديث",
        scheduleType: "ADMIN",
        workStartTime: "09:00",
        workEndTime: "17:00",
        workDays: [0, 1, 2, 3, 4],
        earlyCheckoutGraceMinutes: 12,
      }),
    }),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 200);
  const body = await response.json() as {
    employee?: {
      name?: string;
      profileVersion?: string;
      scheduleVersion?: string;
    };
  };
  assert.equal(body.employee?.name, "الاسم بعد التحديث");
  assert.ok(body.employee?.profileVersion);
  assert.ok(body.employee?.scheduleVersion);
  assert.notEqual(body.employee?.profileVersion, initial?.profileVersion);
  assert.notEqual(body.employee?.scheduleVersion, initial?.scheduleVersion);

  const saved = await d1.DB.prepare(
    "SELECT name,work_start_time AS workStartTime,profile_version AS profileVersion,schedule_version AS scheduleVersion FROM employees WHERE id='emp-profile-version-success'",
  ).first<any>();
  assert.equal(saved?.name, "الاسم بعد التحديث");
  assert.equal(saved?.workStartTime, "09:00");
  assert.equal(saved?.profileVersion, body.employee?.profileVersion);
  assert.equal(saved?.scheduleVersion, body.employee?.scheduleVersion);

  const scheduleCount = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM schedule_assignments WHERE employee_id='emp-profile-version-success'",
  ).first<any>();
  assert.equal(Number(scheduleCount?.count || 0), 2);
  const policy = await d1.DB.prepare(
    "SELECT early_checkout_minutes AS minutes FROM employee_checkout_policies WHERE employee_id='emp-profile-version-success'",
  ).first<any>();
  assert.equal(Number(policy?.minutes), 12);
});
