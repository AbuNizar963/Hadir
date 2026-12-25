import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleEnterpriseApi } from "../../src/enterprise/api";
import { getNotificationRecipients } from "../../src/notification-settings-api";
import { handleHrLeaveApi } from "../../src/hr-leaves";
import {
  resolveEffectiveAttendancePolicies,
  resolveEffectiveAttendancePolicy,
} from "../../src/enterprise/policies";
import { handleDailyStatus } from "../../src/attendance-engine";
import { runAutomaticAttendance } from "../../src/attendance-engine-automatic-commands";
import {
  getRequestNotificationRecipients,
  handleRequests,
  transitionPendingRequest,
} from "../../src/requests";

function seed(d1: ReturnType<typeof createTestDb>) {
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-1','100','أحمد','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-2','101','سارة','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
  d1.DB.exec("UPDATE employees SET organization_id='org-1' WHERE id IN ('emp-1','emp-2')");
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-1','mgr','hash','مدير','manager',1,'org-1','2026-01-01')");
  d1.DB.exec("INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')");
}

const staff = { id: "emp-1", name: "أحمد", role: "staff" as const };
const manager = { id: "mgr-1", name: "مدير", role: "manager" as const };
const owner = { id: "own-1", name: "مالك", role: "owner" as const };

function request(path: string, init: RequestInit = {}) {
  return new Request(`https://hadir.local${path}`, {
    headers: { "content-type": "application/json" },
    ...init,
  });
}

test("schedule assignment API commits its audit record with the schedule", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleEnterpriseApi(
    request("/api/enterprise/schedules", {
      method: "PUT",
      body: JSON.stringify({
        employeeId: "emp-1",
        effectiveFrom: "2026-03-01",
        effectiveTo: null,
        schedule: {
          kind: "FIXED",
          workDays: [0, 1, 2, 3, 4, 5, 6],
          segments: [{ start: "09:00", end: "17:00" }],
        },
        policyVersion: "p1",
        reason: "إسناد جدول اختباري",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );

  assert.equal(response?.status, 201);
  const assignment = await d1.DB.prepare(
    "SELECT id,employee_id AS employeeId FROM schedule_assignments WHERE employee_id='emp-1'",
  ).first<any>();
  const audit = await d1.DB.prepare(
    "SELECT action,subject,detail FROM enterprise_audit_log WHERE action='schedule:assign' AND subject='emp-1'",
  ).first<any>();
  assert.ok(assignment);
  assert.equal(audit?.action, "schedule:assign");
  assert.equal(audit?.subject, "emp-1");
  assert.match(audit?.detail || "", /2026-03-01/);
});

test("timezone change API commits its audit record with the history row", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleEnterpriseApi(
    request("/api/enterprise/timezones", {
      method: "POST",
      body: JSON.stringify({
        timezone: "Europe/Berlin",
        effectiveFrom: "2026-03-01T00:00:00.000Z",
        reason: "توحيد المنطقة الزمنية",
      }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );

  assert.equal(response?.status, 201);
  const history = await d1.DB.prepare(
    "SELECT timezone,reason FROM timezone_history WHERE timezone='Europe/Berlin'",
  ).first<any>();
  const audit = await d1.DB.prepare(
    "SELECT action,subject,detail FROM enterprise_audit_log WHERE action='timezone:change' AND subject='Europe/Berlin'",
  ).first<any>();
  assert.equal(history?.timezone, "Europe/Berlin");
  assert.equal(history?.reason, "توحيد المنطقة الزمنية");
  assert.equal(audit?.action, "timezone:change");
  assert.equal(audit?.subject, "Europe/Berlin");
  const setting = await d1.DB.prepare(
    "SELECT value FROM settings WHERE key='timezone' LIMIT 1",
  ).first<any>();
  assert.equal(JSON.parse(setting?.value || "null"), "Europe/Berlin");
  const settingsAudit = await d1.DB.prepare(
    "SELECT previous_value,new_value,actor_id,actor_role,reason FROM settings_audit_log WHERE setting_key='timezone' ORDER BY changed_at DESC LIMIT 1",
  ).first<any>();
  assert.equal(settingsAudit?.new_value, JSON.stringify("Europe/Berlin"));
  assert.equal(settingsAudit?.actor_id, owner.id);
  assert.equal(settingsAudit?.actor_role, "owner");
});

test("daily attendance uses the schedule assignment effective on the report date", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES('emp-1-hire-history','emp-1','HIRE','2026-01-01','{}','hire','owner','2026-01-01T00:00:00.000Z');
  `);
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason) VALUES(?,?,?,?,?,?,?,?,?)",
  ).bind(
    "emp-1-schedule-2026",
    "emp-1",
    "2026-01-01",
    null,
    JSON.stringify({
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [{ start: "07:30", end: "15:30" }],
      graceMinutes: 5,
    }),
    "p1",
    "2026-01-01T00:00:00.000Z",
    "owner",
    "historical schedule regression",
  ).run();

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-03T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  const employee = payload.employees.find((row: any) => row.employeeId === "emp-1");
  assert.ok(employee, "the employee should remain in the historical daily roster");
  assert.equal(employee.scheduledStart, "2026-03-02T04:30:00.000Z");
  assert.equal(employee.scheduledEnd, "2026-03-02T12:30:00.000Z");
});

test("daily attendance resolves the report timezone effective on the historical date", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    INSERT INTO settings(key,value) VALUES('timezone','Europe/Berlin')
      ON CONFLICT(key) DO UPDATE SET value=excluded.value;
    INSERT INTO timezone_history(
      id,timezone,effective_from,effective_to,reason,changed_by,created_at
    ) VALUES(
      'historical-report-zone','Asia/Damascus','2026-01-01T00:00:00.000Z',
      NULL,'historical report timezone regression','owner','2026-01-01T00:00:00.000Z'
    );
    INSERT INTO timezone_history(
      id,timezone,effective_from,effective_to,reason,changed_by,created_at
    ) VALUES(
      'current-report-zone','Europe/Berlin','2026-03-02T15:00:00.000Z',
      NULL,'current day timezone regression','owner','2026-03-02T15:00:00.000Z'
    );
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES(
      'emp-1-zone-hire','emp-1','HIRE','2026-01-01','{}','hire','owner',
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,policy_version,
      created_at,created_by,reason
    ) VALUES(
      'emp-1-zone-schedule','emp-1','2026-01-01',NULL,
      '{"kind":"FIXED","workDays":[0,1,2,3,4,5,6],"segments":[{"start":"07:30","end":"15:30"}],"graceMinutes":5}',
      'p1','2026-01-01T00:00:00.000Z','owner','historical timezone regression'
    );
  `);

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any, APP_TIMEZONE: "Europe/Berlin" },
    owner,
    false,
    undefined,
    new Date("2026-03-03T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  const employee = payload.employees.find((row: any) => row.employeeId === "emp-1");
  assert.equal(payload.timezone, "Asia/Damascus");
  assert.equal(employee.scheduledStart, "2026-03-02T04:30:00.000Z");

  const currentResponse = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-03"),
    { DB: d1.DB as any, APP_TIMEZONE: "Europe/Berlin" },
    owner,
    false,
    undefined,
    new Date("2026-03-03T12:00:00.000Z"),
  );
  assert.equal(currentResponse.status, 200);
  const currentPayload = await currentResponse.json() as any;
  assert.equal(currentPayload.timezone, "Europe/Berlin");
  const currentEmployee = currentPayload.employees.find((row: any) => row.employeeId === "emp-1");
  assert.equal(currentEmployee.scheduledStart, "2026-03-03T06:30:00.000Z");
});

test("daily attendance includes employees active on the report date despite current termination", async () => {
  const d1 = createTestDb({ allowInactiveEmployeeStatus: true });
  seed(d1);
  d1.DB.exec(`
    UPDATE employees SET status='inactive' WHERE id='emp-1';
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES
      ('emp-1-start','emp-1','START','2026-01-01','{}','start','owner','2026-01-01T00:00:00.000Z'),
      ('emp-1-terminate','emp-1','TERMINATE','2026-03-10','{}','termination','owner','2026-03-10T00:00:00.000Z');
  `);

  const historical = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-12T12:00:00.000Z"),
  );
  assert.equal(historical.status, 200);
  const historicalPayload = await historical.json() as any;
  assert.ok(
    historicalPayload.employees.some((row: any) => row.employeeId === "emp-1"),
    "employee should be included while the lifecycle ledger says active",
  );

  const afterTermination = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-11"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-12T12:00:00.000Z"),
  );
  assert.equal(afterTermination.status, 200);
  const afterTerminationPayload = await afterTermination.json() as any;
  assert.ok(
    !afterTerminationPayload.employees.some((row: any) => row.employeeId === "emp-1"),
    "employee should be excluded after the effective termination date",
  );
});

test("daily attendance reconstructs employee name and job number before later identity changes", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    UPDATE employees SET name='الاسم الحالي',job_number='100' WHERE id='emp-1';
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES
      ('emp-1-start-identity','emp-1','START','2026-01-01','{}','start','owner','2026-01-01T00:00:00.000Z'),
      ('emp-1-identity-change','emp-1','TRANSFER','2026-03-05',
       '{"identityChanges":{"name":{"from":"الاسم السابق","to":"الاسم الحالي"},"job_number":{"from":"099","to":"100"},"phone":{"from":"0987654321","to":"0991234567"}}}',
       'identity update','owner','2026-03-05T00:00:00.000Z');
  `);

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-12T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  const employee = payload.employees.find((row: any) => row.employeeId === "emp-1");
  assert.ok(employee);
  assert.equal(employee.employeeName, "الاسم السابق");
  assert.equal(employee.jobNumber, "099");
  assert.equal(employee.nameHistoryQuality, "lifecycle-reconstructed");
  assert.equal(employee.jobNumberHistoryQuality, "lifecycle-reconstructed");
  assert.equal(employee.phone, "0987654321");
  assert.equal(employee.phoneHistoryQuality, "lifecycle-reconstructed");
});

test("historical daily status refuses to substitute today's schedule when no snapshot exists", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES('emp-1-hire-history','emp-1','HIRE','2026-01-01','{}','hire','owner','2026-01-01T00:00:00.000Z');
  `);
  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-12T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  const employee = payload.employees.find((row: any) => row.employeeId === "emp-1");
  assert.ok(employee, "keep the row visible so the missing evidence can be corrected");
  assert.equal(employee.scheduleHistoryQuality, "unverified");
  assert.equal(employee.nameHistoryQuality, "unverified");
  assert.equal(employee.jobNumberHistoryQuality, "unverified");
  assert.equal(employee.status, "INVALID");
  assert.equal(employee.scheduledStart, null);
});

test("enterprise API rejects anonymous access", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleEnterpriseApi(request("/api/enterprise/reports/day-status?date=2026-03-02"), { DB: d1.DB as any }, null, "*");
  assert.equal(response?.status, 401);
});

test("staff cannot write an event for another employee", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-2",
        type: "CHECK_IN",
        occurredAt: "2026-03-02T06:00:00.000Z",
        source: "WEB",
        idempotencyKey: "staff-other-0001",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(response?.status, 403);
});

test("event ingestion returns 201 then 200 for a retried idempotency key", async () => {
  const d1 = createTestDb();
  seed(d1);
  const payload = {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T09:00:00.000+03:00",
    source: "MOBILE",
    idempotencyKey: "mobile-retry-0001",
  };
  const first = await handleEnterpriseApi(
    request("/api/enterprise/events", { method: "POST", body: JSON.stringify(payload) }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  const second = await handleEnterpriseApi(
    request("/api/enterprise/events", { method: "POST", body: JSON.stringify(payload) }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(first?.status, 201);
  assert.equal(second?.status, 200);
  const data = await second!.json();
  assert.equal(data.inserted, false);
});

test("offset event timestamps resolve timezone history by absolute instant", async () => {
  const d1 = createTestDb();
  seed(d1);
  const timezoneChange = await handleEnterpriseApi(
    request("/api/enterprise/timezones", {
      method: "POST",
      body: JSON.stringify({
        timezone: "Europe/Istanbul",
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        reason: "اختبار حدّ سريان المنطقة الزمنية",
      }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(timezoneChange?.status, 201);

  const response = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-06-01T02:00:00.000+03:00",
        source: "WEB",
        idempotencyKey: "offset-zone-history-01",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(response?.status, 201);
  const stored = await d1.DB
    .prepare("SELECT timezone,occurred_at AS occurredAt FROM raw_time_events WHERE idempotency_key=?")
    .bind("offset-zone-history-01")
    .first<{ timezone: string; occurredAt: string }>();
  assert.equal(stored?.timezone, "Asia/Damascus");
  assert.equal(stored?.occurredAt, "2026-05-31T23:00:00.000Z");
});

test("event listing uses the configured local-day boundaries", async () => {
  const d1 = createTestDb();
  seed(d1);
  for (const [idempotencyKey, occurredAt] of [
    ["local-day-before", "2026-03-01T20:59:59.000Z"],
    ["local-day-inside", "2026-03-01T21:00:00.000Z"],
    ["local-day-after", "2026-03-02T20:59:59.000Z"],
  ] as const) {
    const response = await handleEnterpriseApi(
      request("/api/enterprise/events", {
        method: "POST",
        body: JSON.stringify({
          employeeId: "emp-1",
          type: "CHECK_IN",
          occurredAt,
          source: "WEB",
          idempotencyKey,
        }),
      }),
      { DB: d1.DB as any },
      manager,
      "*",
    );
    assert.equal(response?.status, 201);
  }
  const response = await handleEnterpriseApi(
    request("/api/enterprise/events?employeeId=emp-1&from=2026-03-02&to=2026-03-02"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  const data = await response!.json();
  assert.equal(response?.status, 200);
  assert.equal(data.timezone, "Asia/Damascus");
  assert.deepEqual(data.events.map((event: any) => event.occurredAt), [
    "2026-03-01T21:00:00.000Z",
    "2026-03-02T20:59:59.000Z",
  ]);
});

test("corrections require a manager and a reason", async () => {
  const d1 = createTestDb();
  seed(d1);
  const created = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-02T06:00:00.000Z",
        source: "WEB",
        idempotencyKey: "correction-source-01",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  const event = await created!.json();
  const path = `/api/enterprise/events/${event.event.eventId}/corrections`;
  const forbidden = await handleEnterpriseApi(
    request(path, { method: "POST", body: JSON.stringify({ action: "VOID", reason: "خطأ في التسجيل" }) }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(forbidden?.status, 403);
  const noReason = await handleEnterpriseApi(
    request(path, { method: "POST", body: JSON.stringify({ action: "VOID", reason: "" }) }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(noReason?.status, 400);
  const ok = await handleEnterpriseApi(
    request(path, { method: "POST", body: JSON.stringify({ action: "VOID", reason: "تسجيل خاطئ لموظف آخر" }) }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(ok?.status, 201);
});

test("time-zone changes are owner-only and append history", async () => {
  const d1 = createTestDb();
  seed(d1);
  const managerAttempt = await handleEnterpriseApi(
    request("/api/enterprise/timezones", {
      method: "POST",
      body: JSON.stringify({ timezone: "Europe/Istanbul", reason: "توحيد" }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(managerAttempt?.status, 403);
  const ownerAttempt = await handleEnterpriseApi(
    request("/api/enterprise/timezones", {
      method: "POST",
      body: JSON.stringify({ timezone: "Europe/Istanbul", effectiveFrom: "2026-06-01T00:00:00.000Z", reason: "توحيد" }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(ownerAttempt?.status, 201);
  const list = await handleEnterpriseApi(request("/api/enterprise/timezones"), { DB: d1.DB as any }, manager, "*");
  const data = await list!.json();
  assert.equal(data.history.length, 2);
  assert.equal(data.history[0].timezone, "Asia/Damascus");
  assert.equal(data.history[0].effectiveTo, "2026-06-01T00:00:00.000Z");
  assert.equal(data.history[1].timezone, "Europe/Istanbul");
  assert.equal(data.history[1].effectiveFrom, "2026-06-01T00:00:00.000Z");
});

test("recompute requires a reason and persists a new evaluation version", async () => {
  const d1 = createTestDb();
  seed(d1);
  await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-02T06:20:00.000Z",
        source: "WEB",
        idempotencyKey: "recompute-checkin-01",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_OUT",
        occurredAt: "2026-03-02T14:00:00.000Z",
        source: "WEB",
        idempotencyKey: "recompute-checkout-01",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  const noReason = await handleEnterpriseApi(
    request("/api/enterprise/evaluations/recompute", {
      method: "POST",
      body: JSON.stringify({ date: "2026-03-02", employeeIds: ["emp-1"] }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(noReason?.status, 400);
  const ok = await handleEnterpriseApi(
    request("/api/enterprise/evaluations/recompute", {
      method: "POST",
      body: JSON.stringify({ date: "2026-03-02", employeeIds: ["emp-1"], reason: "مراجعة شهرية", policy: { version: "client-forged", graceMinutes: 1000, autoApprove: false, maximumOvertimeMinutes: 999999, rounding: { mode: "NEAREST", stepMinutes: 999 } } }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(ok?.status, 200);
  const data = await ok!.json();
  assert.equal(data.saved, 1);
  assert.equal(data.results[0].evaluations[0].evaluation.policyVersion, "policy-default-1.0.0");
  assert.equal(data.results[0].evaluations[0].evaluation.minutes.late, 10);
  const second = await handleEnterpriseApi(
    request("/api/enterprise/evaluations/recompute", {
      method: "POST",
      body: JSON.stringify({ date: "2026-03-02", employeeIds: ["emp-1"], reason: "إعادة بعد تصحيح" }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  const secondData = await second!.json();
  assert.equal(secondData.saved, 1);
  const records = await handleEnterpriseApi(
    request("/api/enterprise/evaluations?employeeId=emp-1&from=2026-03-02&to=2026-03-02"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  const list = await records!.json();
  assert.equal(list.evaluations.length, 1);
  assert.equal(list.evaluations[0].version, 2);
});

test("activity report is scoped to the employee for staff", async () => {
  const d1 = createTestDb();
  seed(d1);
  for (const employeeId of ["emp-1", "emp-2"]) {
    await handleEnterpriseApi(
      request("/api/enterprise/events", {
        method: "POST",
        body: JSON.stringify({
          employeeId,
          type: "CHECK_IN",
          occurredAt: "2026-03-02T06:00:00.000Z",
          source: "WEB",
          idempotencyKey: `activity-${employeeId}-01`,
        }),
      }),
      { DB: d1.DB as any },
      manager,
      "*",
    );
  }
  const response = await handleEnterpriseApi(
    request("/api/enterprise/reports/activity?date=2026-03-02"),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  const data = await response!.json();
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].employeeId, "emp-1");
});

import { handleHrLeaveApi } from "../../src/hr-leaves";

test("leave API creates a type and an idempotent balance adjustment", async () => {
  const d1 = createTestDb();
  seed(d1);
  const type = await handleHrLeaveApi(
    request("/api/hr/leave-types", { method: "POST", body: JSON.stringify({ code: "annual", name: "سنوية", defaultEntitlementMinutes: 9600, effectiveFrom: "2026-01-01T00:00:00.000Z" }) }),
    { DB: d1.DB as any }, owner, "*",
  );
  assert.equal(type?.status, 201);
  const typeData = await type!.json() as { id: string };
  const adjustment = { employeeId: "emp-1", leaveTypeId: typeData.id, amountMinutes: 480, idempotencyKey: "annual-grant-emp1-01", reason: "استحقاق" };
  const first = await handleHrLeaveApi(request("/api/hr/leave-balances/adjust", { method: "POST", body: JSON.stringify(adjustment) }), { DB: d1.DB as any }, owner, "*");
  const second = await handleHrLeaveApi(request("/api/hr/leave-balances/adjust", { method: "POST", body: JSON.stringify(adjustment) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(first?.status, 201);
  assert.equal(second?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_ledger").first<any>())?.count, 1);
});

test("leave request approval consumes the ledger once and rejects a duplicate decision", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',480,480,'2026-01-01')");
  const payload = { leaveTypeId: "lt-annual", startAt: "2026-04-01T06:00:00.000Z", endAt: "2026-04-01T14:00:00.000Z", requestedMinutes: 480, reason: "إجازة", idempotencyKey: "leave-request-emp1-01" };
  const first = await handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify(payload) }), { DB: d1.DB as any }, staff, "*");
  const duplicate = await handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify(payload) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(first?.status, 201);
  assert.equal(duplicate?.status, 200);
  const created = await first!.json() as { id: string };
  const approved = await handleHrLeaveApi(request(`/api/hr/leave-requests/${created.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) }), { DB: d1.DB as any }, manager, "*");
  const repeated = await handleHrLeaveApi(request(`/api/hr/leave-requests/${created.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(approved?.status, 200);
  assert.equal(repeated?.status, 409);
  const decisionNotice = await d1.DB.prepare(
    "SELECT type,title FROM notifications WHERE recipient_id='emp-1' ORDER BY created_at DESC LIMIT 1",
  ).first<any>();
  assert.equal(decisionNotice?.type, "hr-leave-approved");
  assert.equal(decisionNotice?.title, "تمت الموافقة على طلب الإجازة");
  assert.equal(
    Number((await d1.DB.prepare("SELECT COUNT(*) AS count FROM notifications WHERE recipient_id='emp-1'").first<any>())?.count),
    1,
  );
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE event_type='consumption'").first<any>())?.count, 1);
  assert.equal((await d1.DB.prepare("SELECT closing_minutes AS closing FROM hr_leave_balances WHERE employee_id='emp-1'").first<any>())?.closing, 0);
});

test("staff cannot adjust another employee's leave balance", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleHrLeaveApi(request("/api/hr/leave-balances/adjust", { method: "POST", body: JSON.stringify({ employeeId: "emp-2", leaveTypeId: "lt-missing", amountMinutes: 60, idempotencyKey: "staff-adjust-emp2" }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(response?.status, 403);
});

test("leave requests enforce staff isolation and enrich manager rows", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('leave-1','emp-1','lt-annual','2026-04-01T08:00:00Z','2026-04-01T16:00:00Z',480,'موعد','pending','iso-1','emp-1','2026-03-01','2026-03-01'),('leave-2','emp-2','lt-annual','2026-04-02T08:00:00Z','2026-04-02T16:00:00Z',480,'موعد','pending','iso-2','emp-2','2026-03-01','2026-03-01')");
  const staffRows = await handleHrLeaveApi(request("/api/hr/leave-requests"), { DB: d1.DB as any }, staff, "*");
  const staffData = await staffRows!.json() as Array<{ id: string }>;
  assert.deepEqual(staffData.map((row) => row.id), ["leave-1"]);
  const managerRows = await handleHrLeaveApi(request("/api/hr/leave-requests"), { DB: d1.DB as any }, manager, "*");
  const managerData = await managerRows!.json() as Array<{ id: string; employee_name: string; job_number: string }>;
  assert.equal(managerData.length, 2);
  assert.equal(managerData.find((row) => row.id === "leave-2")?.employee_name, "سارة");
  assert.equal(managerData.find((row) => row.id === "leave-2")?.job_number, "101");
  const anonymous = await handleHrLeaveApi(request("/api/hr/leave-requests"), { DB: d1.DB as any }, null, "*");
  assert.equal(anonymous?.status, 401);
});

test("leave lifecycle supports cancellation extension and early return idempotently", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','hour','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',480,1440,'2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('life-cancel','emp-1','lt-annual','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'إلغاء','approved','life-cancel-key',1,'emp-1','2026-03-01','2026-03-01'),('life-extend','emp-1','lt-annual','2026-04-02T06:00:00Z','2026-04-02T14:00:00Z',480,'تمديد','approved','life-extend-key',1,'emp-1','2026-03-01','2026-03-01'),('life-return','emp-1','lt-annual','2026-04-04T06:00:00Z','2026-04-04T14:00:00Z',480,'عودة','approved','life-return-key',1,'emp-1','2026-03-01','2026-03-01')");
  const cancel = await handleHrLeaveApi(request("/api/hr/leave-requests/life-cancel", { method: "PATCH", body: JSON.stringify({ action: "cancel", idempotencyKey: "life-cancel-op-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(cancel?.status, 200);
  assert.equal((await cancel!.json()).status, "cancelled");
  const cancelAgain = await handleHrLeaveApi(request("/api/hr/leave-requests/life-cancel", { method: "PATCH", body: JSON.stringify({ action: "cancel", idempotencyKey: "life-cancel-op-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal((await cancelAgain!.json()).idempotent, true);
  const extend = await handleHrLeaveApi(request("/api/hr/leave-requests/life-extend", { method: "PATCH", body: JSON.stringify({ action: "extend", newEndAt: "2026-04-03T14:00:00Z", idempotencyKey: "life-extend-op-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(extend?.status, 200);
  assert.equal((await extend!.json()).additionalMinutes, 480);
  const early = await handleHrLeaveApi(request("/api/hr/leave-requests/life-return", { method: "PATCH", body: JSON.stringify({ action: "early_return", actualReturnAt: "2026-04-04T10:00:00Z", idempotencyKey: "life-return-op-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(early?.status, 200);
  assert.equal((await early!.json()).restoredMinutes, 240);
  assert.equal((await d1.DB.prepare("SELECT closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='lt-annual'").first<any>())?.closing_minutes, 1680);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE event_type IN ('restoration','consumption')").first<any>())?.count, 3);
  const attendanceResponse = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-04-04"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-04-04T12:00:00.000Z"),
  );
  const attendanceData = await attendanceResponse.json() as {
    employees: Array<{
      employeeId: string;
      expectedMinutes: number | null;
      hourlyLeaveMinutes: number;
    }>;
  };
  const employeeAttendance = attendanceData.employees.find(
    (row) => row.employeeId === "emp-1",
  );
  assert.equal(employeeAttendance?.hourlyLeaveMinutes, 240);
  assert.equal(employeeAttendance?.expectedMinutes, 240);
});

test("pending leave request can be edited with canonical duration and idempotency", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('life-edit','emp-1','lt-annual','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'قديم','pending','life-edit-key',1,'emp-1','2026-03-01','2026-03-01')");
  const edited = await handleHrLeaveApi(request("/api/hr/leave-requests/life-edit", { method: "PATCH", body: JSON.stringify({ action: "edit", leaveTypeId: "lt-annual", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-02T14:00:00Z", reason: "معدل", idempotencyKey: "life-edit-op-1" }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(edited?.status, 200);
  const editedData = await edited!.json() as { requestedMinutes: number; status: string };
  assert.equal(editedData.requestedMinutes, 960);
  assert.equal(editedData.status, "pending");
  const repeated = await handleHrLeaveApi(request("/api/hr/leave-requests/life-edit", { method: "PATCH", body: JSON.stringify({ action: "edit", leaveTypeId: "lt-annual", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-02T14:00:00Z", reason: "معدل", idempotencyKey: "life-edit-op-1" }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal((await repeated!.json()).idempotent, true);
});

test("leave approval workflow advances through multiple levels idempotently", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',960,960,'2026-01-01')");
  const created = await handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({ leaveTypeId: "lt-annual", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-01T14:00:00Z", reason: "موافقة متعددة", idempotencyKey: "multi-level-leave-1", approvalSteps: [{ role: "manager" }, { role: "owner" }] }) }), { DB: d1.DB as any }, staff, "*");
  const createdData = await created!.json() as { id: string };
  const first = await handleHrLeaveApi(request(`/api/hr/leave-requests/${createdData.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved", idempotencyKey: "multi-approve-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal((await first!.json()).awaitingNext, true);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_approvals WHERE request_id=? AND status='approved'").bind(createdData.id).first<any>())?.count, 1);
  const final = await handleHrLeaveApi(request(`/api/hr/leave-requests/${createdData.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved", idempotencyKey: "multi-approve-2" }) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(final?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_requests WHERE id=?").bind(createdData.id).first<any>())?.status, "approved");
});

test("concurrent leave rejection records exactly one terminal decision", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-reject','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const created = await handleHrLeaveApi(
    request("/api/hr/leave-requests", {
      method: "POST",
      body: JSON.stringify({
        leaveTypeId: "lt-reject",
        startAt: "2026-05-01T06:00:00Z",
        endAt: "2026-05-01T14:00:00Z",
        reason: "اختبار تنافس الرفض",
        idempotencyKey: "concurrent-reject-create",
        approvalSteps: [{ role: "manager" }, { role: "owner" }],
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(created?.status, 201);
  const createdData = await created!.json() as { id: string };
  const decide = () =>
    handleHrLeaveApi(
      request(`/api/hr/leave-requests/${createdData.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "rejected", reason: "رفض موثق" }),
      }),
      { DB: d1.DB as any },
      manager,
      "*",
    );
  const responses = await Promise.all([decide(), decide()]);
  assert.equal(responses.filter((response) => response?.status === 200).length, 1);
  assert.equal(responses.filter((response) => response?.status === 409).length, 1);
  const requestRow = await d1.DB.prepare(
    "SELECT status FROM hr_leave_requests WHERE id=?",
  ).bind(createdData.id).first<any>();
  assert.equal(requestRow?.status, "rejected");
  const approvalRows = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_approvals WHERE request_id=? AND status='rejected'",
  ).bind(createdData.id).first<any>();
  assert.equal(approvalRows?.count, 1);
  const eventRows = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_request_events WHERE request_id=? AND to_status='rejected'",
  ).bind(createdData.id).first<any>();
  assert.equal(eventRows?.count, 1);
});

test("approved leave can be split without changing total scheduled minutes and is idempotent", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at,approved_at) VALUES('split-parent','emp-1','lt-annual','2026-04-01T06:00:00Z','2026-04-02T14:00:00Z',960,'تقسيم','approved','split-parent-key',1,'emp-1','2026-03-01','2026-03-01','2026-03-01')");
  const split = await handleHrLeaveApi(request("/api/hr/leave-requests/split-parent", { method: "PATCH", body: JSON.stringify({ action: "split", splitAt: "2026-04-02T06:00:00Z", idempotencyKey: "split-operation-1" }) }), { DB: d1.DB as any }, manager, "*");
  const data = await split!.json() as { childId: string; firstMinutes: number; secondMinutes: number };
  assert.equal(split?.status, 200);
  assert.equal(data.firstMinutes + data.secondMinutes, 960);
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_requests WHERE id='split-parent'").first<any>())?.status, "partially_cancelled");
  const repeated = await handleHrLeaveApi(request("/api/hr/leave-requests/split-parent", { method: "PATCH", body: JSON.stringify({ action: "split", splitAt: "2026-04-02T06:00:00Z", idempotencyKey: "split-operation-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal((await repeated!.json()).idempotent, true);
});

test("staff leave types and requests are restricted to the employee scope", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET organization_id='org-1',department_id='sales' WHERE id='emp-1'");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,scope_type,scope_id,effective_from,created_by,created_at,updated_at) VALUES('lt-org','org','عامة','organization',NULL,'2026-01-01','own-1','2026-01-01','2026-01-01'),('lt-hr','hr','موارد بشرية','department','hr','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const visible = await handleHrLeaveApi(request("/api/hr/leave-types"), { DB: d1.DB as any }, staff, "*");
  const visibleTypes = await visible!.json() as Array<{ id: string }>;
  assert.deepEqual(visibleTypes.map((type) => type.id), ["lt-org"]);
  const denied = await handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({ leaveTypeId: "lt-hr", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-01T14:00:00Z", reason: "خارج النطاق", idempotencyKey: "out-of-scope-leave-1" }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(denied?.status, 400);
});

test("scoped manager cannot read or create leave requests outside assigned scope", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET organization_id='org-1',branch_id='branch-a',department_id='sales' WHERE id='emp-1'");
  d1.DB.exec("UPDATE employees SET organization_id='org-1',branch_id='branch-b',department_id='hr' WHERE id='emp-2'");
  d1.DB.exec("UPDATE admin_accounts SET branch_id='branch-a',department_id='sales' WHERE id='mgr-1'");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,scope_type,scope_id,effective_from,created_by,created_at,updated_at) VALUES('lt-sales','sales','مبيعات','department','sales','2026-01-01','own-1','2026-01-01','2026-01-01'),('lt-hr','hr','موارد بشرية','department','hr','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const types = await handleHrLeaveApi(request("/api/hr/leave-types"), { DB: d1.DB as any }, manager, "*");
  assert.deepEqual((await types!.json()).map((type: any) => type.id), ["lt-sales"]);
  const denied = await handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({ employeeId: "emp-2", leaveTypeId: "lt-hr", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-01T14:00:00Z", reason: "خارج نطاق المدير", idempotencyKey: "manager-outscope-1" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(denied?.status, 403);
});

test("leave accrual and annual rollover are idempotent and capped", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,carryover_limit_minutes,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية',600,'2026-01-01','own-1','2026-01-01','2026-01-01')");
  const accrualPayload = { employeeId: "emp-1", leaveTypeId: "lt-annual", periodStart: "2026-01-01", periodEnd: "2026-12-31", amountMinutes: 480, idempotencyKey: "accrual-2026-emp1-01" };
  const firstAccrual = await handleHrLeaveApi(request("/api/hr/leave-balances/accrue", { method: "POST", body: JSON.stringify(accrualPayload) }), { DB: d1.DB as any }, owner, "*");
  const repeatedAccrual = await handleHrLeaveApi(request("/api/hr/leave-balances/accrue", { method: "POST", body: JSON.stringify(accrualPayload) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(firstAccrual?.status, 201);
  assert.equal((await repeatedAccrual!.json()).idempotent, true);
  d1.DB.exec("UPDATE hr_leave_balances SET closing_minutes=1000 WHERE employee_id='emp-1' AND leave_type_id='lt-annual' AND period_start='2026-01-01'");
  const rolloverPayload = { employeeId: "emp-1", leaveTypeId: "lt-annual", fromPeriodStart: "2026-01-01", fromPeriodEnd: "2026-12-31", periodStart: "2027-01-01", periodEnd: "2027-12-31", idempotencyKey: "rollover-2026-emp1-01" };
  const rollover = await handleHrLeaveApi(request("/api/hr/leave-balances/rollover", { method: "POST", body: JSON.stringify(rolloverPayload) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(rollover?.status, 201);
  assert.equal((await rollover!.json()).amountMinutes, 600);
  const repeatedRollover = await handleHrLeaveApi(request("/api/hr/leave-balances/rollover", { method: "POST", body: JSON.stringify(rolloverPayload) }), { DB: d1.DB as any }, owner, "*");
  assert.equal((await repeatedRollover!.json()).idempotent, true);
  assert.equal((await d1.DB.prepare("SELECT closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='lt-annual' AND period_start='2027-01-01'").first<any>())?.closing_minutes, 600);
});

test("leave approval enforces the assigned approver identity and manager organization scope", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET organization_id='org-2' WHERE id='emp-2'");
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير ثانٍ','manager',1,'org-1','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const created = await handleHrLeaveApi(
    request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({
      leaveTypeId: "lt-annual",
      startAt: "2026-04-01T06:00:00Z",
      endAt: "2026-04-01T14:00:00Z",
      reason: "موافقة مخصصة",
      idempotencyKey: "assigned-approver-leave-1",
      approvalSteps: [{ role: "manager", approverId: "mgr-2" }],
    }) }),
    { DB: d1.DB as any }, staff, "*",
  );
  assert.equal(created?.status, 201);
  const createdData = await created!.json() as { id: string };
  const wrongApprover = await handleHrLeaveApi(
    request(`/api/hr/leave-requests/${createdData.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(wrongApprover?.status, 403);
  const managerRows = await handleHrLeaveApi(
    request("/api/hr/leave-requests"),
    { DB: d1.DB as any }, manager, "*",
  );
  const visible = await managerRows!.json() as Array<{ employee_id: string }>;
  assert.ok(visible.every((row) => row.employee_id === "emp-1"));
});

test("leave balance adjustments enforce policy caps, non-negative rules and ledger semantics", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,allow_negative,max_balance_minutes,effective_from,created_by,created_at,updated_at) VALUES('lt-capped','capped','محدودة',0,600,'2026-01-01','own-1','2026-01-01','2026-01-01')");
  const call = (employeeId: string, amountMinutes: number, idempotencyKey: string) =>
    handleHrLeaveApi(request("/api/hr/leave-balances/adjust", { method: "POST", body: JSON.stringify({
      employeeId, leaveTypeId: "lt-capped", amountMinutes, idempotencyKey, reason: "تسوية مدققة",
      periodStart: "2026-01-01", periodEnd: "2026-12-31",
    }) }), { DB: d1.DB as any }, owner, "*");
  const grant = await call("emp-1", 480, "capped-grant-emp1");
  assert.equal(grant?.status, 201);
  const overCap = await call("emp-1", 200, "capped-over-emp1");
  assert.equal(overCap?.status, 409);
  const belowZero = await call("emp-1", -600, "capped-negative-emp1");
  assert.equal(belowZero?.status, 409);
  const validDebit = await call("emp-1", -120, "capped-debit-emp1");
  assert.equal(validDebit?.status, 201);
  const balance = await d1.DB.prepare("SELECT closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='lt-capped' AND period_start='2026-01-01'").first<any>();
  assert.equal(balance?.closing_minutes, 360);
  const ledger = await d1.DB.prepare("SELECT amount_minutes,event_type,reason FROM hr_leave_ledger WHERE idempotency_key='capped-debit-emp1'").first<any>();
  assert.equal(ledger?.amount_minutes, -120);
  assert.equal(ledger?.event_type, "adjustment");
  assert.equal(ledger?.reason, "تسوية مدققة");
  const leakedReplay = await call("emp-2", 10, "capped-grant-emp1");
  assert.equal(leakedReplay?.status, 409);
});

test("staff cannot self-assign leave approval or forge an approver role", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const attempt = (approvalSteps: unknown[], key: string) => handleHrLeaveApi(
    request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({
      leaveTypeId: "lt-annual", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-01T14:00:00Z",
      reason: "طلب", idempotencyKey: key, approvalSteps,
    }) }), { DB: d1.DB as any }, staff, "*",
  );
  const selfAssigned = await attempt([{ role: "manager", approverId: "emp-1" }], "self-approve-leave-1");
  assert.equal(selfAssigned?.status, 400);
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير ثانٍ','manager',1,'org-1','2026-01-01')");
  const forgedRole = await attempt([{ role: "owner", approverId: "mgr-2" }], "forged-approval-role-1");
  assert.equal(forgedRole?.status, 400);
});

test("leave accrual enforces employee scope, period identity and maximum balance", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,max_balance_minutes,effective_from,created_by,created_at,updated_at) VALUES('lt-cap','cap','محدودة',600,'2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-cap','2026-01-01','2026-12-31',480,480,'2026-01-01')");
  const accrual = await handleHrLeaveApi(request("/api/hr/leave-balances/accrue", { method: "POST", body: JSON.stringify({
    employeeId: "emp-1", leaveTypeId: "lt-cap", periodStart: "2026-01-01", periodEnd: "2026-12-31",
    amountMinutes: 200, idempotencyKey: "cap-accrual-emp1", reason: "استحقاق",
  }) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(accrual?.status, 409);
  assert.equal((await d1.DB.prepare("SELECT closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='lt-cap'").first<any>())?.closing_minutes, 480);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,scope_type,scope_id,effective_from,created_by,created_at,updated_at) VALUES('lt-branch','branch','فرعية','branch','branch-9','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const wrongScope = await handleHrLeaveApi(request("/api/hr/leave-balances/accrue", { method: "POST", body: JSON.stringify({
    employeeId: "emp-1", leaveTypeId: "lt-branch", periodStart: "2026-01-01", periodEnd: "2026-12-31",
    amountMinutes: 60, idempotencyKey: "branch-accrual-emp1", reason: "استحقاق",
  }) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(wrongScope?.status, 404);
});

test("leave request creation prevents cross-employee idempotency replay and overlapping requests", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const create = (employeeId: string, idempotencyKey: string, startAt = "2026-04-01T06:00:00Z", endAt = "2026-04-01T14:00:00Z") =>
    handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({
      employeeId, leaveTypeId: "lt-annual", startAt, endAt, reason: "طلب إجازة", idempotencyKey,
    }) }), { DB: d1.DB as any }, owner, "*");
  const first = await create("emp-1", "leave-create-emp1-01");
  assert.equal(first?.status, 201);
  const replayForOtherEmployee = await create("emp-2", "leave-create-emp1-01");
  assert.equal(replayForOtherEmployee?.status, 409);
  const overlap = await create("emp-1", "leave-create-overlap-02");
  assert.equal(overlap?.status, 409);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_requests").first<any>())?.count, 1);
});

test("staff cannot directly mutate an approved leave balance through lifecycle actions", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',480,0,'2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('protected-leave','emp-1','lt-annual','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'إجازة','approved','protected-leave-key',1,'emp-1','2026-03-01','2026-03-01')");
  const response = await handleHrLeaveApi(request("/api/hr/leave-requests/protected-leave", { method: "PATCH", body: JSON.stringify({ action: "cancel", idempotencyKey: "staff-cancel-protected" }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(response?.status, 403);
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_requests WHERE id='protected-leave'").first<any>())?.status, "approved");
  assert.equal((await d1.DB.prepare("SELECT closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='lt-annual'").first<any>())?.closing_minutes, 0);
});

test("pending leave edits cannot switch to a leave type outside employee scope", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET organization_id='org-1',department_id='sales' WHERE id='emp-1'");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,scope_type,scope_id,effective_from,created_by,created_at,updated_at) VALUES('lt-org','org','عامة','organization',NULL,'2026-01-01','own-1','2026-01-01','2026-01-01'),('lt-hr','hr','موارد بشرية','department','hr','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('scope-edit','emp-1','lt-org','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'طلب','pending','scope-edit-key',1,'emp-1','2026-03-01','2026-03-01')");
  const response = await handleHrLeaveApi(request("/api/hr/leave-requests/scope-edit", { method: "PATCH", body: JSON.stringify({
    action: "edit", leaveTypeId: "lt-hr", startAt: "2026-04-01T06:00:00Z", endAt: "2026-04-01T14:00:00Z",
    reason: "تغيير النوع", idempotencyKey: "scope-edit-attempt",
  }) }), { DB: d1.DB as any }, staff, "*");
  assert.equal(response?.status, 400);
  assert.equal((await d1.DB.prepare("SELECT leave_type_id FROM hr_leave_requests WHERE id='scope-edit'").first<any>())?.leave_type_id, "lt-org");
});

test("leave lifecycle idempotency keys cannot be replayed against another request", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',960,960,'2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('life-one','emp-1','lt-annual','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'أول','approved','life-one-key',1,'emp-1','2026-03-01','2026-03-01'),('life-two','emp-1','lt-annual','2026-04-02T06:00:00Z','2026-04-02T14:00:00Z',480,'ثانٍ','approved','life-two-key',1,'emp-1','2026-03-01','2026-03-01')");
  const first = await handleHrLeaveApi(request("/api/hr/leave-requests/life-one", { method: "PATCH", body: JSON.stringify({ action: "cancel", idempotencyKey: "shared-life-key-001" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(first?.status, 200);
  const replay = await handleHrLeaveApi(request("/api/hr/leave-requests/life-two", { method: "PATCH", body: JSON.stringify({ action: "cancel", idempotencyKey: "shared-life-key-001" }) }), { DB: d1.DB as any }, manager, "*");
  assert.equal(replay?.status, 409);
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_requests WHERE id='life-two'").first<any>())?.status, "approved");
});

test("leave ledger is append-only and concurrent overlapping requests admit only one", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  const granted = await handleHrLeaveApi(request("/api/hr/leave-balances/adjust", { method: "POST", body: JSON.stringify({
    employeeId: "emp-1", leaveTypeId: "lt-annual", amountMinutes: 960,
    idempotencyKey: "ledger-append-only-grant", reason: "رصيد اختبار",
    periodStart: "2026-01-01", periodEnd: "2026-12-31",
  }) }), { DB: d1.DB as any }, owner, "*");
  assert.equal(granted?.status, 201);
  const ledger = await d1.DB.prepare("SELECT id FROM hr_leave_ledger LIMIT 1").first<any>();
  assert.ok(ledger?.id);
  assert.throws(() => d1.d1.db.exec(`UPDATE hr_leave_ledger SET reason='تعديل غير مسموح' WHERE id='${ledger.id}'`), /HR_LEAVE_LEDGER_APPEND_ONLY/);
  assert.throws(() => d1.d1.db.exec(`DELETE FROM hr_leave_ledger WHERE id='${ledger.id}'`), /HR_LEAVE_LEDGER_APPEND_ONLY/);

  const create = (key: string) => handleHrLeaveApi(request("/api/hr/leave-requests", { method: "POST", body: JSON.stringify({
    employeeId: "emp-1", leaveTypeId: "lt-annual", startAt: "2026-05-01T06:00:00Z",
    endAt: "2026-05-01T14:00:00Z", reason: "طلب متزامن", idempotencyKey: key,
  }) }), { DB: d1.DB as any }, owner, "*");
  const [first, second] = await Promise.all([create("concurrent-leave-01"), create("concurrent-leave-02")]);
  assert.deepEqual([first?.status, second?.status].sort(), [201, 409]);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_requests WHERE employee_id='emp-1'").first<any>())?.count, 1);
});

test("staff cannot read another employee's leave attachments", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('other-employee-leave','emp-2','lt-annual','2026-04-01T06:00:00Z','2026-04-01T14:00:00Z',480,'طلب','pending','other-employee-leave-key','emp-2','2026-03-01','2026-03-01')");
  const bucket = { get: async () => null, put: async () => undefined, delete: async () => undefined };
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/other-employee-leave/attachments"),
    { DB: d1.DB as any, LEAVE_ATTACHMENTS: bucket as any },
    staff,
    "*",
  );
  assert.equal(response?.status, 403);
});

test("leave approval delegation enforces its active window and restores the original approver after expiry", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير ثان','manager',1,'org-1','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('delegate-expired','emp-1','lt-annual','2026-12-10T06:00:00Z','2026-12-10T14:00:00Z',480,'تفويض منتهي','pending','delegate-expired-key','emp-1','2026-12-01','2026-12-01')");
  d1.DB.exec("INSERT INTO hr_leave_approvals(id,request_id,sequence,approver_role,approver_id,status,created_at) VALUES('delegate-expired-step','delegate-expired',1,'manager','mgr-1','pending','2026-12-01')");
  const delegated = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegate-expired", { method: "PATCH", body: JSON.stringify({
      action: "delegate", toApproverId: "mgr-2", reason: "تغطية الإجازة",
      startsAt: "2026-01-01T00:00:00Z", endsAt: "2026-01-02T00:00:00Z",
    }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(delegated?.status, 200);
  const expiredApprover = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegate-expired", { method: "PATCH", body: JSON.stringify({ status: "approved" }) }),
    { DB: d1.DB as any }, { id: "mgr-2", name: "مدير ثان", role: "manager" }, "*",
  );
  assert.equal(expiredApprover?.status, 403);
  const delegation = await d1.DB.prepare("SELECT status FROM hr_leave_approval_delegations WHERE id=(SELECT id FROM hr_leave_approval_delegations WHERE request_id='delegate-expired')").first<any>();
  const approval = await d1.DB.prepare("SELECT approver_id FROM hr_leave_approvals WHERE request_id='delegate-expired'").first<any>();
  assert.equal(delegation?.status, "expired");
  assert.equal(approval?.approver_id, "mgr-1");
});

test("leave approval workflow supports delegation, escalation, and return-for-edit", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير ثان','manager',1,'org-1','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','lt-annual','2026-01-01','2026-12-31',1440,1440,'2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('delegate-active','emp-1','lt-annual','2026-12-10T06:00:00Z','2026-12-10T14:00:00Z',480,'تفويض فعال','pending','delegate-active-key','emp-1','2026-12-01','2026-12-01'),('escalate-1','emp-1','lt-annual','2026-12-11T06:00:00Z','2026-12-11T14:00:00Z',480,'تصعيد','pending','escalate-key','emp-1','2026-12-01','2026-12-01'),('return-edit-1','emp-1','lt-annual','2026-12-12T06:00:00Z','2026-12-12T14:00:00Z',480,'إعادة للتعديل','pending','return-edit-key','emp-1','2026-12-01','2026-12-01')");
  d1.DB.exec("INSERT INTO hr_leave_approvals(id,request_id,sequence,approver_role,approver_id,status,created_at) VALUES('delegate-active-step','delegate-active',1,'manager','mgr-1','pending','2026-12-01'),('escalate-step','escalate-1',1,'manager','mgr-1','pending','2026-12-01'),('return-edit-step','return-edit-1',1,'manager','mgr-1','pending','2026-12-01')");
  const delegated = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegate-active", { method: "PATCH", body: JSON.stringify({
      action: "delegate", toApproverId: "mgr-2", reason: "تغطية مؤقتة",
      startsAt: "2026-01-01T00:00:00Z", endsAt: "2027-01-01T00:00:00Z",
    }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(delegated?.status, 200);
  const originalDenied = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegate-active", { method: "PATCH", body: JSON.stringify({ status: "approved" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(originalDenied?.status, 403);
  const delegateApproved = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegate-active", { method: "PATCH", body: JSON.stringify({ status: "approved" }) }),
    { DB: d1.DB as any }, { id: "mgr-2", name: "مدير ثان", role: "manager" }, "*",
  );
  assert.equal(delegateApproved?.status, 200);

  const escalated = await handleHrLeaveApi(
    request("/api/hr/leave-requests/escalate-1", { method: "PATCH", body: JSON.stringify({ action: "escalate", toRole: "owner", reason: "تجاوز المهلة" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(escalated?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT approver_role FROM hr_leave_approvals WHERE request_id='escalate-1'").first<any>())?.approver_role, "owner");
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_approval_escalations WHERE request_id='escalate-1'").first<any>())?.count, 1);

  const returned = await handleHrLeaveApi(
    request("/api/hr/leave-requests/return-edit-1", { method: "PATCH", body: JSON.stringify({ action: "return_for_edit", reason: "يرجى إرفاق المستند المطلوب" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(returned?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_requests WHERE id='return-edit-1'").first<any>())?.status, "returned");
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_approvals WHERE request_id='return-edit-1'").first<any>())?.status, "returned");
});

test("leave approval delegation can be revoked repeatedly by its original approver with audit", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير ثان','manager',1,'org-1','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('delegation-revoke','emp-1','lt-annual','2026-12-10T06:00:00Z','2026-12-10T14:00:00Z',480,'طلب إجازة','pending','delegation-revoke-key','emp-1','2026-12-01','2026-12-01')");
  d1.DB.exec("INSERT INTO hr_leave_approvals(id,request_id,sequence,approver_role,approver_id,status,created_at) VALUES('delegation-revoke-step','delegation-revoke',1,'manager','mgr-1','pending','2026-12-01')");

  const delegate = () => handleHrLeaveApi(
    request("/api/hr/leave-requests/delegation-revoke", { method: "PATCH", body: JSON.stringify({
      action: "delegate", toApproverId: "mgr-2", reason: "تغطية مؤقتة",
      startsAt: "2026-01-01T00:00:00Z", endsAt: "2027-01-01T00:00:00Z",
    }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal((await delegate())?.status, 200);

  const noReason = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegation-revoke", { method: "PATCH", body: JSON.stringify({ action: "cancel_delegation" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal(noReason?.status, 400);
  const wrongActor = await handleHrLeaveApi(
    request("/api/hr/leave-requests/delegation-revoke", { method: "PATCH", body: JSON.stringify({ action: "cancel_delegation", reason: "إلغاء" }) }),
    { DB: d1.DB as any }, { id: "mgr-2", name: "مدير ثان", role: "manager" }, "*",
  );
  assert.equal(wrongActor?.status, 403);

  const revoke = () => handleHrLeaveApi(
    request("/api/hr/leave-requests/delegation-revoke", { method: "PATCH", body: JSON.stringify({ action: "cancel_delegation", reason: "انتهت الحاجة للتفويض" }) }),
    { DB: d1.DB as any }, manager, "*",
  );
  assert.equal((await revoke())?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT approver_id FROM hr_leave_approvals WHERE request_id='delegation-revoke'").first<any>())?.approver_id, "mgr-1");
  assert.equal((await d1.DB.prepare("SELECT status FROM hr_leave_approval_delegations WHERE request_id='delegation-revoke'").first<any>())?.status, "revoked");
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='HR_LEAVE_APPROVAL_DELEGATION_REVOKED'").first<any>())?.count, 1);

  assert.equal((await delegate())?.status, 200);
  assert.equal((await revoke())?.status, 200);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM hr_leave_approval_delegations WHERE request_id='delegation-revoke' AND status='revoked'").first<any>())?.count, 2);
  assert.equal((await d1.DB.prepare("SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='HR_LEAVE_APPROVAL_DELEGATION_REVOKED'").first<any>())?.count, 2);
});

test("leave attachments require their dedicated R2 binding and never fall back to profile images", async () => {
  const d1 = createTestDb();
  seed(d1);
  let profileBucketUsed = 0;
  const profileBucket = {
    put: async () => { profileBucketUsed += 1; },
    get: async () => { profileBucketUsed += 1; return null; },
    delete: async () => { profileBucketUsed += 1; },
  };
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/missing/attachments"),
    { DB: d1.DB as any, PROFILE_IMAGES: profileBucket as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 503);
  assert.equal(profileBucketUsed, 0);
});

test("employee lifecycle API is scoped, audited, and append-only", async () => {
  const d1 = createTestDb();
  seed(d1);
  const forbidden = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "SUSPEND",
        effectiveDate: "2026-03-10",
        reason: "إيقاف مؤقت",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(forbidden?.status, 403);

  const invalid = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "SUSPEND",
        effectiveDate: "2026-03-10",
        reason: " ",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(invalid?.status, 400);

  const created = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "SUSPEND",
        effectiveDate: "2026-03-10",
        reason: "إيقاف مؤقت بعد مراجعة إدارية",
        data: { reference: "HR-100" },
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(created?.status, 201);
  const createdData = await created!.json();
  assert.equal(createdData.value.eventType, "SUSPEND");

  const listed = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle?from=2026-03-01&to=2026-03-31"),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(listed?.status, 200);
  const history = await listed!.json();
  assert.equal(history.events.length, 1);
  assert.equal(history.events[0].data.reference, "HR-100");

  const audit = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='employee:lifecycle:suspend'",
  ).first<any>();
  assert.equal(Number(audit?.count), 1);
});

test("employee lifecycle API rolls back its event and status when audit insertion fails", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    CREATE TRIGGER fail_lifecycle_audit
    BEFORE INSERT ON enterprise_audit_log
    WHEN NEW.action = 'employee:lifecycle:suspend'
    BEGIN
      SELECT RAISE(ABORT, 'forced lifecycle audit failure');
    END;
  `);

  await assert.rejects(
    () =>
      handleEnterpriseApi(
        request("/api/enterprise/employees/emp-1/lifecycle", {
          method: "POST",
          body: JSON.stringify({
            eventType: "SUSPEND",
            effectiveDate: "2026-03-10",
            reason: "اختبار ذرّية سجل التدقيق",
          }),
        }),
        { DB: d1.DB as any },
        manager,
        "*",
      ),
    /forced lifecycle audit failure/,
  );

  const eventCount = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_lifecycle_events WHERE employee_id='emp-1'",
  ).first<any>();
  const auditCount = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='employee:lifecycle:suspend'",
  ).first<any>();
  const employee = await d1.DB.prepare(
    "SELECT status FROM employees WHERE id='emp-1'",
  ).first<any>();
  assert.equal(Number(eventCount?.count), 0);
  assert.equal(Number(auditCount?.count), 0);
  assert.equal(employee?.status, "active");
});

test("employee lifecycle API rejects employees outside the manager scope", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET organization_id='org-2' WHERE id='emp-2'");
  const response = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-2/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "TERMINATE",
        effectiveDate: "2026-03-10",
        reason: "إنهاء خدمة",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 403);
});

test("live staff attendance respects effective-dated suspension and return", async () => {
  const d1 = createTestDb();
  seed(d1);
  const suspend = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "SUSPEND",
        effectiveDate: "2026-03-02",
        reason: "إيقاف مؤقت",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(suspend?.status, 201);

  const blocked = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-03T06:00:00.000Z",
        source: "MOBILE",
        idempotencyKey: "suspended-checkin-001",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(blocked?.status, 403);

  const returned = await handleEnterpriseApi(
    request("/api/enterprise/employees/emp-1/lifecycle", {
      method: "POST",
      body: JSON.stringify({
        eventType: "RETURN",
        effectiveDate: "2026-03-04",
        reason: "عودة إلى العمل",
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(returned?.status, 201);

  const allowed = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-04T06:00:00.000Z",
        source: "MOBILE",
        idempotencyKey: "returned-checkin-001",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(allowed?.status, 201);
});

test("attendance event timezone comes from server history, not the client device", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-02T06:00:00.000Z",
        timezone: "Europe/Berlin",
        source: "MOBILE",
        idempotencyKey: "server-zone-authority-001",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(response?.status, 201);
  const data = await response!.json();
  assert.equal(data.event.timezone, "Asia/Damascus");
  assert.equal(data.event.provenance.actorId, staff.id);
  assert.equal(data.event.provenance.actorName, staff.name);
  assert.equal(data.event.provenance.actorRole, staff.role);
  assert.equal(data.event.provenance.timezoneChangeId, null);

  d1.DB.exec(
    "INSERT INTO timezone_history(id,timezone,effective_from,effective_to,reason,changed_by,created_at) VALUES('tz-history-1','Europe/Istanbul','2026-01-01T00:00:00.000Z',NULL,'منطقة تاريخية','owner','2026-01-01T00:00:00.000Z')",
  );
  const historical = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-03-03T06:00:00.000Z",
        timezone: "Europe/Berlin",
        source: "MOBILE",
        idempotencyKey: "server-zone-history-002",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(historical?.status, 201);
  const historicalData = await historical!.json();
  assert.equal(historicalData.event.timezone, "Europe/Istanbul");
  assert.equal(historicalData.event.provenance.timezoneChangeId, "tz-history-1");
});

test("employee directory reports the lifecycle status effective today", async () => {
  const d1 = createTestDb();
  seed(d1);
  const postLifecycle = async (eventType: string, effectiveDate: string) =>
    handleEnterpriseApi(
      request("/api/enterprise/employees/emp-1/lifecycle", {
        method: "POST",
        body: JSON.stringify({ eventType, effectiveDate, reason: "اختبار حالة الموظف" }),
      }),
      { DB: d1.DB as any },
      manager,
      "*",
    );

  const suspended = await postLifecycle("SUSPEND", "2026-03-01");
  assert.equal(suspended?.status, 201);
  const suspendedSnapshot = await d1.DB.prepare("SELECT status FROM employees WHERE id='emp-1'").first<any>();
  assert.equal(suspendedSnapshot?.status, "suspended");
  const suspendedDirectory = await handleEnterpriseApi(
    request("/api/enterprise/employees"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(suspendedDirectory?.status, 200);
  const suspendedData = await suspendedDirectory!.json();
  assert.equal(suspendedData.employees.find((item: any) => item.id === "emp-1")?.status, "suspended");

  const returned = await postLifecycle("RETURN", "2026-04-01");
  assert.equal(returned?.status, 201);
  const returnedSnapshot = await d1.DB.prepare("SELECT status FROM employees WHERE id='emp-1'").first<any>();
  assert.equal(returnedSnapshot?.status, "active");
  const returnedDirectory = await handleEnterpriseApi(
    request("/api/enterprise/employees"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  const returnedData = await returnedDirectory!.json();
  assert.equal(returnedData.employees.find((item: any) => item.id === "emp-1")?.status, "active");
});

test("automatic VIP attendance respects retained partially cancelled hourly HR leave", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "UPDATE employees SET is_vip=1,auto_check_in=0,auto_check_out=0,work_start_time='09:00',work_end_time='17:00',work_days_json='[0,1,2,3,4,5,6]' WHERE id='emp-1'",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('lt-auto','hourly','ساعية','hour','2026-01-01','own-1','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,effective_end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('leave-auto','emp-1','lt-auto','2026-04-04T06:00:00Z','2026-04-04T14:00:00Z','2026-04-04T08:00:00Z',480,'إجازة مقسمة','partially_cancelled','leave-auto-key',2,'mgr-1','2026-04-01','2026-04-01')",
  );

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-04T06:30:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, []);
  assert.deepEqual(result.created, []);
});

test("daily status includes scheduled employees and rest-day attendance activity only", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET work_days_json='[0,2,3,4,5,6]' WHERE id='emp-2'");
  d1.DB.exec("INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json) VALUES('emp-3','102','مها','active','ADMIN','09:00','17:00','[0,2,3,4,5,6]'),('emp-4','103','خالد','active','ADMIN','09:00','17:00','[0,2,3,4,5,6]'),('emp-5','104','ليلى','active','ADMIN','22:00','06:00','[0]')");
  d1.DB.exec("INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('rest-in','emp-3','102','مها','check-in','2026-03-02T07:00:00.000Z',0,0,0,'device','127.0.0.1','test'),('rest-out','emp-3','102','مها','check-out','2026-03-02T15:00:00.000Z',0,0,0,'device','127.0.0.1','test'),('checkout-only','emp-4','103','خالد','check-out','2026-03-02T14:30:00.000Z',0,0,0,'device','127.0.0.1','test')");

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-03-02"),
    { DB: d1.DB as any },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T16:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      checkInAt: string | null;
      checkOutAt: string | null;
    }>;
  };
  const byId = new Map(data.employees.map((employee) => [employee.employeeId, employee]));
  assert.equal(byId.get("emp-1")?.status, "ABSENT");
  assert.equal(byId.has("emp-2"), false);
  assert.equal(byId.get("emp-3")?.status, "PRESENT");
  assert.equal(byId.get("emp-3")?.checkInAt, "2026-03-02T07:00:00.000Z");
  assert.equal(byId.get("emp-3")?.checkOutAt, "2026-03-02T15:00:00.000Z");
  assert.equal(byId.get("emp-4")?.status, "PRESENT");
  assert.equal(byId.get("emp-4")?.checkOutAt, "2026-03-02T14:30:00.000Z");
  assert.equal(byId.get("emp-5")?.status, "ABSENT");
});

test("VIP automatic checkout honors VIP status even when the standalone checkout flag is off", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET is_vip=1,auto_check_in=0,auto_check_out=0,work_start_time='09:00',work_end_time='17:00',work_days_json='[0,1,2,3,4,5,6]' WHERE id='emp-1'");
  d1.DB.exec("INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('vip-in','emp-1','100','أحمد','check-in','2026-04-04T06:00:00.000Z',0,0,0,'device','127.0.0.1','test')");

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-04T15:00:00.000Z"),
    async (_env, employee, type, timestamp) => {
      writes.push({ type, timestamp });
      d1.DB.exec(`INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('vip-auto-out','${employee.id}','${employee.jobNumber}','${employee.name}','${type}','${timestamp}',0,0,0,'device','127.0.0.1','test')`);
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, [{ type: "check-out", timestamp: "2026-04-04T14:00:00.000Z" }]);
  const repeated = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-04T15:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );
  assert.deepEqual(repeated.created, []);
  assert.equal(writes.length, 1);
});

test("VIP with a recorded check-in is not marked missing checkout when the scheduled checkout is computed", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET is_vip=1,auto_check_in=0,auto_check_out=0,work_start_time='09:00',work_end_time='17:00',work_days_json='[0,1,2,3,4,5,6]' WHERE id='emp-1'");
  d1.DB.exec("INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('vip-in-no-out','emp-1','100','أحمد','check-in','2026-04-04T06:00:00.000Z',0,0,0,'device','127.0.0.1','test')");

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-04-04"),
    { DB: d1.DB as any },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-04-04T15:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      checkInAt: string | null;
      checkOutAt: string | null;
      open: number;
      exceptionCode: string | null;
      notes: string;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.checkInAt, "2026-04-04T06:00:00.000Z");
  assert.equal(employee?.checkOutAt, "2026-04-04T14:00:00.000Z");
  assert.equal(employee?.open, 0);
  assert.notEqual(employee?.exceptionCode, "MISSING_CHECKOUT");
  assert.equal(employee?.notes, "انصراف تلقائي محتسب حسب نهاية الدوام");
});

test("daily status reflects both VIP automatic events when standalone flags are off", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET is_vip=1,auto_check_in=0,auto_check_out=0,work_start_time='09:00',work_end_time='17:00',work_days_json='[0,1,2,3,4,5,6]' WHERE id='emp-1'");

  const response = await handleDailyStatus(
    request("/api/manager/daily-status?date=2026-04-04"),
    { DB: d1.DB as any },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-04-04T15:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      checkInAt: string | null;
      checkOutAt: string | null;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "PRESENT");
  assert.equal(employee?.checkInAt, "2026-04-04T06:00:00.000Z");
  assert.equal(employee?.checkOutAt, "2026-04-04T14:00:00.000Z");
});

test("approved and normally completed full-day HR leave suppress daily absence", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('leave-day','annual','إجازة سنوية','day','2026-01-01','own-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at) VALUES('leave-approved','emp-1','leave-day','2026-03-02T06:00:00.000Z','2026-03-02T14:00:00.000Z',480,'اختبار','approved','hr-leave-approved-001','emp-1','2026-03-01T00:00:00.000Z','2026-03-01T00:00:00.000Z','2026-03-01T00:00:00.000Z')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at,completed_at) VALUES('leave-completed','emp-2','leave-day','2026-03-02T06:00:00.000Z','2026-03-02T14:00:00.000Z',480,'اختبار','returned','hr-leave-completed-001','emp-2','2026-03-01T00:00:00.000Z','2026-03-03T00:00:00.000Z','2026-03-01T00:00:00.000Z','2026-03-03T00:00:00.000Z')");
  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as any },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as { employees: Array<{ employeeId: string; status: string }> };
  assert.equal(data.employees.find((row) => row.employeeId === "emp-1")?.status, "LEAVE");
  assert.equal(data.employees.find((row) => row.employeeId === "emp-2")?.status, "LEAVE");
});

test("full-day HR leave ending exactly at local midnight does not excuse the next day", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('leave-midnight','annual','سنوية','day','2026-01-01','own-1','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at) VALUES('leave-midnight-end','emp-1','leave-midnight','2026-03-02T06:00:00.000Z','2026-03-02T21:00:00.000Z',480,'ينتهي عند منتصف الليل','approved','leave-midnight-end-key','emp-1','2026-03-01','2026-03-01','2026-03-01')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-03"),
    { DB: d1.DB as any },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-03T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as {
    employees: Array<{ employeeId: string; status: string }>;
  };
  assert.equal(data.employees.find((row) => row.employeeId === "emp-1")?.status, "ABSENT");
});

test("partial internal permission does not suppress absence or erase its remaining shift", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('permission-internal','emp-1','أحمد','100','permission','موعد','approved','2026-03-01T00:00:00.000Z','2026-03-02','2026-03-02')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-interval-1','permission-internal','emp-1','2026-03-02T07:00:00.000Z','2026-03-02T08:00:00.000Z','Asia/Damascus','2026-03-01T00:00:00.000Z')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T12:00:00.000Z"),
  );
  assert.equal(response.status, 200);
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      permissionMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "ABSENT");
  assert.equal(employee?.expectedMinutes, 420);
  assert.equal(employee?.permissionMinutes, 60);
});

test("approved and normally completed hourly HR leave adjusts only its covered shift interval", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('leave-hour','medical-hour','إذن طبي بالساعات','hour','2026-01-01','own-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at,completed_at) VALUES('leave-hour-completed','emp-1','leave-hour','2026-03-02T07:00:00.000Z','2026-03-02T08:00:00.000Z',60,'مراجعة طبية','returned','hr-leave-hour-completed-001','emp-1','2026-03-01T00:00:00.000Z','2026-03-03T00:00:00.000Z','2026-03-01T00:00:00.000Z','2026-03-03T00:00:00.000Z')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T12:00:00.000Z"),
  );
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      hourlyLeaveMinutes: number;
      approvedExcusedMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "ABSENT");
  assert.equal(employee?.expectedMinutes, 420);
  assert.equal(employee?.hourlyLeaveMinutes, 60);
  assert.equal(employee?.approvedExcusedMinutes, 60);
});

test("combined timed permission and hourly HR leave covering a full shift suppress absence", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('permission-combined','emp-1','أحمد','100','permission','موعد','approved','2026-03-01T00:00:00.000Z','2026-03-02','2026-03-02')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-combined-interval','permission-combined','emp-1','2026-03-02T06:00:00.000Z','2026-03-02T10:00:00.000Z','Asia/Damascus','2026-03-01T00:00:00.000Z')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('leave-hour-combined','medical-hour','إجازة طبية بالساعات','hour','2026-01-01','own-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at) VALUES('leave-hour-combined','emp-1','leave-hour-combined','2026-03-02T10:00:00.000Z','2026-03-02T14:00:00.000Z',240,'إجازة طبية','approved','hr-leave-hour-combined-001','emp-1','2026-03-01T00:00:00.000Z','2026-03-01T00:00:00.000Z','2026-03-01T00:00:00.000Z')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T15:00:00.000Z"),
  );
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      permissionMinutes: number;
      hourlyLeaveMinutes: number;
      approvedExcusedMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "LEAVE");
  assert.equal(employee?.expectedMinutes, 0);
  assert.equal(employee?.permissionMinutes, 240);
  assert.equal(employee?.hourlyLeaveMinutes, 240);
  assert.equal(employee?.approvedExcusedMinutes, 480);
});

test("retained first segment of a split HR hourly leave remains excused", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,effective_from,created_by,created_at,updated_at) VALUES('leave-hour-split','medical-hour','إجازة طبية بالساعات','hour','2026-01-01','own-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,effective_end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at) VALUES('leave-hour-split-parent','emp-1','leave-hour-split','2026-03-02T07:00:00.000Z','2026-03-02T08:00:00.000Z','2026-03-02T08:00:00.000Z',60,'إجازة مقسمة','partially_cancelled','hr-leave-hour-split-001','emp-1','2026-03-01T00:00:00.000Z','2026-03-03T00:00:00.000Z','2026-03-01T00:00:00.000Z')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T12:00:00.000Z"),
  );
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      hourlyLeaveMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "ABSENT");
  assert.equal(employee?.expectedMinutes, 420);
  assert.equal(employee?.hourlyLeaveMinutes, 60);
});

test("permission at shift end prevents false early-leave minutes", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('permission-end','emp-1','أحمد','100','permission','موعد','approved','2026-03-01T00:00:00.000Z','2026-03-02','2026-03-02')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-end-interval','permission-end','emp-1','2026-03-02T13:00:00.000Z','2026-03-02T14:00:00.000Z','Asia/Damascus','2026-03-01T00:00:00.000Z')",
  );
  d1.DB.exec(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('checkin-end','emp-1','100','أحمد','check-in','2026-03-02T06:00:00.000Z',0,0,0,'test','127.0.0.1','test')",
  );
  d1.DB.exec(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES('checkout-end','emp-1','100','أحمد','check-out','2026-03-02T13:00:00.000Z',0,0,0,'test','127.0.0.1','test')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T15:00:00.000Z"),
  );
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      workedMinutes: number | null;
      earlyLeaveMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "PRESENT");
  assert.equal(employee?.expectedMinutes, 420);
  assert.equal(employee?.workedMinutes, 420);
  assert.equal(employee?.earlyLeaveMinutes, 0);
});

test("permission covering the complete shift is the only timed permission that yields PERMISSION status", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('permission-full','emp-1','أحمد','100','permission','إعفاء كامل','approved','2026-03-01T00:00:00.000Z','2026-03-02','2026-03-02')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-full-interval','permission-full','emp-1','2026-03-02T05:30:00.000Z','2026-03-02T14:30:00.000Z','Asia/Damascus','2026-03-01T00:00:00.000Z')",
  );

  const response = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T15:00:00.000Z"),
  );
  const data = await response.json() as {
    employees: Array<{
      employeeId: string;
      status: string;
      expectedMinutes: number | null;
      permissionMinutes: number;
    }>;
  };
  const employee = data.employees.find((row) => row.employeeId === "emp-1");
  assert.equal(employee?.status, "PERMISSION");
  assert.equal(employee?.expectedMinutes, 0);
  assert.equal(employee?.permissionMinutes, 480);
});

test("permission covering shift start defers absence until the approved interval and grace end", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('permission-start','emp-1','أحمد','100','permission','موعد','approved','2026-03-01T00:00:00.000Z','2026-03-02','2026-03-02')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-start-interval','permission-start','emp-1','2026-03-02T06:00:00.000Z','2026-03-02T07:00:00.000Z','Asia/Damascus','2026-03-01T00:00:00.000Z')",
  );

  const beforeDeadline = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T07:05:00.000Z"),
  );
  const beforeData = await beforeDeadline.json() as {
    employees: Array<{ employeeId: string; status: string }>;
  };
  assert.equal(
    beforeData.employees.find((row) => row.employeeId === "emp-1")?.status,
    "NOT_STARTED",
  );

  const afterDeadline = await handleDailyStatus(
    request("/api/enterprise/reports/day-status?date=2026-03-02"),
    { DB: d1.DB as unknown as D1Database },
    owner,
    false,
    "Asia/Damascus",
    new Date("2026-03-02T07:11:00.000Z"),
  );
  const afterData = await afterDeadline.json() as {
    employees: Array<{ employeeId: string; status: string }>;
  };
  assert.equal(
    afterData.employees.find((row) => row.employeeId === "emp-1")?.status,
    "ABSENT",
  );
});

test("permission requests persist exact timezone-aware intervals without changing legacy dates", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleRequests(
    request("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        type: "permission",
        reason: "موعد طبي",
        startAt: "2026-03-02T09:00:00+03:00",
        endAt: "2026-03-02T10:30:00+03:00",
      }),
    }),
    { DB: d1.DB as unknown as D1Database },
    staff,
    "*",
  );

  assert.equal(response?.status, 201);
  const interval = await d1.DB.prepare(
    "SELECT r.start_date AS startDate,r.end_date AS endDate,p.start_at AS startAt,p.end_at AS endAt,p.timezone FROM requests r INNER JOIN request_time_intervals p ON p.request_id=r.id WHERE r.employee_id='emp-1' AND r.type='permission'",
  ).first<{
    startDate: string;
    endDate: string;
    startAt: string;
    endAt: string;
    timezone: string;
  }>();

  assert.ok(interval);
  assert.equal(interval.startDate, "2026-03-02");
  assert.equal(interval.endDate, "2026-03-02");
  assert.equal(interval.startAt, "2026-03-02T06:00:00.000Z");
  assert.equal(interval.endAt, "2026-03-02T07:30:00.000Z");
  assert.equal(interval.timezone, "Asia/Damascus");

  const listResponse = await handleRequests(
    request("/api/requests", { method: "GET" }),
    { DB: d1.DB as unknown as D1Database },
    staff,
    "*",
  );
  assert.equal(listResponse?.status, 200);
  const listed = await listResponse?.json() as Array<{
    startAt: string | null;
    endAt: string | null;
    timezone: string | null;
  }>;
  assert.equal(listed[0]?.startAt, interval.startAt);
  assert.equal(listed[0]?.endAt, interval.endAt);
  assert.equal(listed[0]?.timezone, interval.timezone);
});

test("manager-created timed permissions are approved and audited in the creation transaction", async () => {
  const d1 = createTestDb();
  seed(d1);
  const response = await handleRequests(
    request("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "permission",
        reason: "مراجعة إدارية",
        startDate: "2026-03-02",
        endDate: "2026-03-02",
        startAt: "2026-03-02T09:00:00+03:00",
        endAt: "2026-03-02T10:00:00+03:00",
        timezone: "Asia/Damascus",
      }),
    }),
    { DB: d1.DB as unknown as D1Database },
    manager,
    "*",
  );

  assert.equal(response?.status, 201);
  const requestRow = await d1.DB.prepare(
    "SELECT id,status FROM requests WHERE employee_id='emp-1' AND type='permission'",
  ).first<{ id: string; status: string }>();
  assert.ok(requestRow);
  assert.equal(requestRow.status, "approved");
  const audit = await d1.DB.prepare(
    "SELECT decision,reviewer_id FROM request_review_audit WHERE request_id=?",
  )
    .bind(requestRow.id)
    .first<{ decision: string; reviewer_id: string }>();
  assert.equal(audit?.decision, "approved");
  assert.equal(audit?.reviewer_id, "mgr-1");
});

test("permission API rejects incomplete or reversed time intervals", async () => {
  const d1 = createTestDb();
  seed(d1);
  const incomplete = await handleRequests(
    request("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        type: "permission",
        startAt: "2026-03-02T09:00:00+03:00",
      }),
    }),
    { DB: d1.DB as unknown as D1Database },
    staff,
    "*",
  );
  assert.equal(incomplete?.status, 400);

  const reversed = await handleRequests(
    request("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        type: "permission",
        startAt: "2026-03-02T10:00:00+03:00",
        endAt: "2026-03-02T09:00:00+03:00",
      }),
    }),
    { DB: d1.DB as unknown as D1Database },
    staff,
    "*",
  );
  assert.equal(reversed?.status, 400);

  const staleTimezone = await handleRequests(
    request("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        type: "permission",
        startAt: "2026-03-02T09:00:00+02:00",
        endAt: "2026-03-02T10:00:00+02:00",
        timezone: "Europe/Paris",
      }),
    }),
    { DB: d1.DB as unknown as D1Database },
    staff,
    "*",
  );
  assert.equal(staleTimezone?.status, 409);
});

test("request review audit migration supports both legacy requests table layouts", async () => {
  const schemas = [
    createTestDb(),
    createTestDb({ includeLegacyReviewColumns: true }),
  ];

  for (const fixture of schemas) {
    const columns = await fixture.DB.prepare(
      "PRAGMA table_info(requests)",
    ).all<{ name: string }>();
    const columnNames = new Set(columns.results.map((column) => column.name));
    const auditTable = await fixture.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='request_review_audit'",
    ).first<{ name: string }>();

    assert.ok(auditTable);
    assert.equal(
      columnNames.has("reviewed_at"),
      columnNames.has("reviewed_by"),
    );
  }
});

test("concurrent request reviewers cannot both transition the same pending request", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('request-review-race','emp-1','أحمد','100','permission','اختبار التزامن','pending','2026-03-02T08:00:00.000Z','2026-03-02','2026-03-02')",
  );

  const reviewedAt = "2026-03-02T09:00:00.000Z";
  const outcomes = await Promise.all([
    transitionPendingRequest(
      d1.DB as unknown as D1Database,
      "request-review-race",
      "approved",
      "manager-1",
      reviewedAt,
      "manager",
      "قرار مراجعة موثق",
    ),
    transitionPendingRequest(
      d1.DB as unknown as D1Database,
      "request-review-race",
      "rejected",
      "manager-2",
      reviewedAt,
      "manager",
      "قرار مراجعة موثق",
    ),
  ]);
  const requestRow = await d1.DB.prepare(
    "SELECT status FROM requests WHERE id='request-review-race'",
  ).first<{ status: string }>();
  const auditRows = await d1.DB.prepare(
    `SELECT a.request_id,a.decision,a.reviewer_id,a.reviewed_at,
            c.previous_status,c.next_status,c.reason,c.actor_role AS reviewer_role
       FROM request_review_audit a
       LEFT JOIN request_review_audit_context c ON c.request_id=a.request_id
      WHERE a.request_id='request-review-race'`,
  ).all<{
    request_id: string;
    decision: string;
    reviewer_id: string;
    reviewed_at: string;
    previous_status: string | null;
    next_status: string | null;
    reason: string | null;
    reviewer_role: string | null;
  }>();

  assert.equal(outcomes.filter(Boolean).length, 1);
  assert.equal(outcomes.filter((value) => !value).length, 1);
  assert.ok(requestRow);
  assert.ok(["approved", "rejected"].includes(requestRow.status));
  assert.equal(auditRows.results.length, 1);
  assert.equal(auditRows.results[0].decision, requestRow.status);
  assert.ok(["manager-1", "manager-2"].includes(auditRows.results[0].reviewer_id));
  assert.equal(auditRows.results[0].reviewed_at, reviewedAt);
  assert.equal(auditRows.results[0].previous_status, "pending");
  assert.equal(auditRows.results[0].next_status, requestRow.status);
  assert.equal(auditRows.results[0].reason, "قرار مراجعة موثق");
  assert.equal(auditRows.results[0].reviewer_role, "manager");
});

test("request notifications are limited to managers in the employee scope and global owners", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,organization_id,schedule_type,work_days_json) VALUES('emp-3','102','خالد','active','org-2','ADMIN','[0,1,2,3,4,5,6]')",
  );
  d1.DB.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير آخر','manager',1,'org-2','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('own-1','owner','hash','مالك','owner',1,'2026-01-01')",
  );

  const recipients = await getRequestNotificationRecipients(
    d1.DB as unknown as D1Database,
    "emp-1",
  );

  assert.deepEqual(recipients, ["own-1", "mgr-1"]);
});

test("HR leave report returns scoped leave balances, ledger movements, requests and permission intervals", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("INSERT INTO employees(id,job_number,name,status,organization_id,schedule_type,work_days_json) VALUES('emp-3','102','خالد','active','org-2','ADMIN','[0,1,2,3,4,5,6]')");
  d1.DB.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-2','mgr2','hash','مدير آخر','manager',1,'org-2','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,paid,effective_from,created_by,created_at,updated_at) VALUES('leave-annual','annual','سنوية',1,'2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,accrued_minutes,consumed_minutes,restored_minutes,closing_minutes,updated_at) VALUES('emp-1','leave-annual','2026-01-01','2026-12-31',0,9600,480,0,9120,'2026-06-01')");
  d1.DB.exec("INSERT INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) VALUES('ledger-1','emp-1','leave-annual',9600,9600,'accrual','annual-grant','report-ledger-key','استحقاق سنوي','mgr-1','2026-06-01T00:00:00.000Z','2026-06-01T00:00:00.000Z')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,approved_at) VALUES('leave-request-1','emp-1','leave-annual','2026-06-10T06:00:00.000Z','2026-06-12T14:00:00.000Z',1440,'إجازة سنوية','approved','report-leave-key','emp-1','2026-06-01','2026-06-02','2026-06-02')");
  d1.DB.exec("INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at,completed_at) VALUES('leave-request-completed','emp-1','leave-annual','2026-06-15T06:00:00.000Z','2026-06-15T14:00:00.000Z',480,'إجازة مكتملة','returned','report-completed-key','emp-1','2026-06-01','2026-06-16','2026-06-16')");

  d1.DB.exec("INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-interval-1','permission-request-1','emp-1','2026-06-11T07:00:00.000Z','2026-06-11T08:00:00.000Z','Asia/Damascus','2026-06-01')");
  d1.DB.exec("INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('permission-interval-2','permission-request-2','emp-1','2026-06-11T07:30:00.000Z','2026-06-11T08:30:00.000Z','Asia/Damascus','2026-06-01')");

  d1.DB.exec("INSERT INTO request_review_audit(id,request_id,decision,reviewer_id,reviewed_at) VALUES('permission-review-1','permission-request-1','approved','mgr-1','2026-06-01T09:00:00.000Z')");
  d1.DB.exec("INSERT INTO request_review_audit(id,request_id,decision,reviewer_id,reviewed_at) VALUES('permission-review-2','permission-request-2','approved','mgr-1','2026-06-01T09:30:00.000Z')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,paid,effective_from,created_by,created_at,updated_at) VALUES('leave-other','other','أخرى',1,'2026-01-01','own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_types(id,code,name,paid,scope_type,scope_id,effective_from,active,created_by,created_at,updated_at) VALUES('leave-type-outside','outside','نوع خارج النطاق',1,'organization','org-2','2026-01-01',1,'own-1','2026-01-01','2026-01-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-3','leave-other','2026-01-01','2026-12-31',0,500,'2026-06-01')");
  d1.DB.exec("INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES('emp-1','leave-other','2026-01-01','2026-12-31',0,250,'2026-06-01')");
  d1.DB.exec(`
    INSERT INTO hr_leave_requests (
      id, employee_id, leave_type_id, start_at, end_at, requested_minutes,
      reason, status, idempotency_key, created_by, created_at, updated_at
    ) VALUES (
      'leave-request-org-2', 'emp-3', 'leave-other',
      '2026-06-20T06:00:00.000Z', '2026-06-20T14:00:00.000Z', 480,
      'خارج نطاق المدير', 'approved', 'report-org-2-leave-key',
      'emp-3', '2026-06-01', '2026-06-02'
    )
  `);
  d1.DB.exec(`
    INSERT INTO hr_leave_ledger (
      id, employee_id, leave_type_id, amount_minutes, balance_after_minutes,
      event_type, source_id, idempotency_key, reason, actor_id, occurred_at,
      created_at
    ) VALUES (
      'ledger-org-2', 'emp-3', 'leave-other', 500, 500,
      'accrual', 'org-2-grant', 'report-org-2-ledger-key',
      'بيانات خارج النطاق', 'mgr-2',
      '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z'
    )
  `);
  d1.DB.exec(`
    INSERT INTO request_time_intervals (
      id, request_id, employee_id, start_at, end_at, timezone, created_at
    ) VALUES (
      'permission-interval-org-2', 'permission-org-2', 'emp-3',
      '2026-06-21T07:00:00.000Z', '2026-06-21T08:00:00.000Z',
      'Asia/Damascus', '2026-06-01'
    )
  `);
  d1.DB.exec(`
    INSERT INTO request_review_audit (
      id, request_id, decision, reviewer_id, reviewed_at
    ) VALUES (
      'permission-review-org-2', 'permission-org-2', 'approved', 'mgr-2',
      '2026-06-01T10:00:00.000Z'
    )
  `);

  const response = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 200);
  const report = await response!.json() as any;
  assert.equal(report.summary.requests, 2);
  assert.equal(report.summary.approved, 1);
  assert.equal(report.summary.completed, 1);
  assert.equal(report.summary.closingBalanceMinutes, 9370);
  assert.equal(report.summary.permissionIntervals, 2);
  assert.equal(report.summary.approvedPermissionIntervals, 2);
  assert.equal(report.summary.permissionMinutes, 90);
  assert.deepEqual(report.requests.map((row: any) => row.id), ["leave-request-completed", "leave-request-1"]);
  assert.equal("idempotency_key" in report.requests[0], false);
  assert.equal("created_by" in report.requests[0], false);
  assert.deepEqual(report.movements.map((row: any) => row.id), ["ledger-1"]);
  assert.deepEqual(report.permissions.map((row: any) => row.requestId), ["permission-request-2", "permission-request-1"]);
  assert.equal(report.requests.some((row: any) => row.id === "leave-request-org-2"), false);
  assert.equal(report.balances.some((row: any) => row.employeeId === "emp-3"), false);
  assert.equal(report.movements.some((row: any) => row.id === "ledger-org-2"), false);
  assert.equal(report.permissions.some((row: any) => row.requestId === "permission-org-2"), false);

  const forbiddenEmployee = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30&employeeId=emp-3"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(forbiddenEmployee?.status, 403);

  const forbidden = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30"),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(forbidden?.status, 403);

  const invalidRange = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-02-30&to=2026-06-30"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(invalidRange?.status, 400);

  const employeeFiltered = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30&employeeId=emp-1"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(employeeFiltered?.status, 200);
  const employeeReport = await employeeFiltered!.json() as any;
  assert.equal(employeeReport.requests.length, 2);
  assert.equal(employeeReport.balances.length, 2);
  assert.equal(employeeReport.permissions.length, 2);

  const typeFiltered = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30&leaveTypeId=leave-other"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(typeFiltered?.status, 200);
  const typeReport = await typeFiltered!.json() as any;
  assert.equal(typeReport.requests.length, 0);
  assert.equal(typeReport.balances.length, 1);

  const outOfScopeType = await handleHrLeaveApi(
    request("/api/hr/reports/leave?from=2026-06-01&to=2026-06-30&leaveTypeId=leave-type-outside"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(outOfScopeType?.status, 403);
});

test("effective attendance policies resolve by business date and organizational specificity", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`CREATE TABLE enterprise_policies (
    id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, branch_id TEXT, department_id TEXT,
    version TEXT NOT NULL, policy_json TEXT NOT NULL, effective_from TEXT NOT NULL,
    effective_to TEXT, active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  d1.DB.exec("UPDATE employees SET branch_id='branch-1' WHERE id='emp-1'");
  const insertPolicy = async (id: string, branchId: string | null, version: string, from: string, grace: number) => {
    await d1.DB.prepare(
      "INSERT INTO enterprise_policies(id,organization_id,branch_id,version,policy_json,effective_from,active,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,1,'own-1','2026-01-01','2026-01-01')",
    ).bind(id, "org-1", branchId, version, JSON.stringify({ graceMinutes: grace }), from).run();
  };
  await insertPolicy("policy-org", null, "org-policy-v1", "2026-01-01", 20);
  await insertPolicy("policy-branch", "branch-1", "branch-policy-v1", "2026-01-01", 35);
  await insertPolicy("policy-branch-future", "branch-1", "branch-policy-v2", "2026-07-01", 45);

  const branchJune = await resolveEffectiveAttendancePolicy(d1.DB as any, "emp-1", "2026-06-30");
  const branchJuly = await resolveEffectiveAttendancePolicy(d1.DB as any, "emp-1", "2026-07-01");
  const organizationJune = await resolveEffectiveAttendancePolicy(d1.DB as any, "emp-2", "2026-06-30");
  assert.equal(branchJune.version, "branch-policy-v1");
  assert.equal(branchJune.graceMinutes, 35);
  assert.equal(branchJuly.version, "branch-policy-v2");
  assert.equal(branchJuly.graceMinutes, 45);
  assert.equal(organizationJune.version, "org-policy-v1");
  assert.equal(organizationJune.graceMinutes, 20);
});

test("bulk attendance policy resolution preserves specificity, effective dates and tie-break ordering", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`CREATE TABLE enterprise_policies (
    id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, branch_id TEXT, department_id TEXT,
    version TEXT NOT NULL, policy_json TEXT NOT NULL, effective_from TEXT NOT NULL,
    effective_to TEXT, active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  d1.DB.exec(
    "UPDATE employees SET branch_id='branch-1',department_id='department-1' WHERE id='emp-1'",
  );

  const insertPolicy = async (
    id: string,
    branchId: string | null,
    departmentId: string | null,
    version: string,
    from: string,
    to: string | null,
    grace: number,
    createdAt: string,
    active = 1,
  ) => {
    await d1.DB.prepare(
      "INSERT INTO enterprise_policies(id,organization_id,branch_id,department_id,version,policy_json,effective_from,effective_to,active,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'own-1',?,?)",
    ).bind(
      id,
      "org-1",
      branchId,
      departmentId,
      version,
      JSON.stringify({ graceMinutes: grace }),
      from,
      to,
      active,
      createdAt,
      createdAt,
    ).run();
  };

  await insertPolicy("org-v1", null, null, "org-v1", "2026-01-01", null, 10, "2026-01-01");
  await insertPolicy("branch-v1", "branch-1", null, "branch-v1", "2026-01-01", null, 20, "2026-01-01");
  await insertPolicy("branch-v2", "branch-1", null, "branch-v2", "2026-06-01", "2026-06-30", 25, "2026-05-01");
  await insertPolicy("dept-v1", "branch-1", "department-1", "dept-v1", "2026-03-01", "2026-05-31", 30, "2026-03-01");
  await insertPolicy("dept-v2", "branch-1", "department-1", "dept-v2", "2026-03-01", "2026-05-31", 35, "2026-03-02");
  await insertPolicy("dept-v3", "branch-1", "department-1", "dept-v3", "2026-03-01", "2026-05-31", 40, "2026-03-02");
  await insertPolicy("dept-v4", "branch-1", "department-1", "dept-v4", "2026-07-01", null, 45, "2026-06-01");
  await insertPolicy("dept-inactive", "branch-1", "department-1", "dept-inactive", "2026-01-01", null, 99, "2026-01-01", 0);

  const dates = [
    "2026-02-28",
    "2026-03-01",
    "2026-05-31",
    "2026-06-30",
    "2026-07-01",
    "2026-08-01",
  ];
  const statements: string[] = [];
  const originalPrepare = d1.DB.prepare.bind(d1.DB);
  const countedDb = {
    prepare(sql: string) {
      statements.push(sql);
      return originalPrepare(sql);
    },
  };
  const bulk = await resolveEffectiveAttendancePolicies(
    countedDb as any,
    {
      organizationId: "org-1",
      branchId: "branch-1",
      departmentId: "department-1",
    },
    dates,
  );

  assert.equal(
    statements.filter((sql) => /FROM enterprise_policies/i.test(sql)).length,
    1,
  );
  assert.equal(bulk.size, dates.length);
  assert.equal(bulk.get("2026-02-28")?.version, "branch-v1");
  assert.equal(bulk.get("2026-03-01")?.version, "dept-v3");
  assert.equal(bulk.get("2026-05-31")?.version, "dept-v3");
  assert.equal(bulk.get("2026-06-30")?.version, "branch-v2");
  assert.equal(bulk.get("2026-07-01")?.version, "dept-v4");

  for (const date of dates) {
    const reference = await resolveEffectiveAttendancePolicy(
      d1.DB as any,
      "emp-1",
      date,
    );
    assert.deepEqual(bulk.get(date), reference);
  }
});

test("enterprise policy API versions validated policies by organization and effective date", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    CREATE TABLE organizations(id TEXT PRIMARY KEY,code TEXT,name TEXT,timezone TEXT,active INTEGER,created_at TEXT,updated_at TEXT);
    CREATE TABLE branches(id TEXT PRIMARY KEY,organization_id TEXT,code TEXT,name TEXT,active INTEGER,created_at TEXT,updated_at TEXT);
    CREATE TABLE departments(id TEXT PRIMARY KEY,organization_id TEXT,branch_id TEXT,code TEXT,name TEXT,active INTEGER,created_at TEXT,updated_at TEXT);
    CREATE TABLE enterprise_policies(id TEXT PRIMARY KEY,organization_id TEXT,branch_id TEXT,department_id TEXT,version TEXT,policy_json TEXT,effective_from TEXT,effective_to TEXT,active INTEGER,created_by TEXT,created_at TEXT,updated_at TEXT,UNIQUE(organization_id,branch_id,department_id,version));
    INSERT INTO organizations(id,code,name,timezone,active,created_at,updated_at) VALUES('org-1','org-1','المؤسسة','Asia/Damascus',1,'2026-01-01','2026-01-01');
  `);
  const create = (version: string, effectiveFrom: string, graceMinutes: number) => handleEnterpriseApi(
    request("/api/enterprise/policies", {
      method: "POST",
      body: JSON.stringify({
        organizationId: "org-1",
        version,
        effectiveFrom,
        reason: "اعتماد سياسة الحضور",
        policy: { graceMinutes, maximumOvertimeMinutes: 240 },
      }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  const references = await handleEnterpriseApi(
    request("/api/organizational-reference"),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(references?.status, 200);
  const referenceData = await references!.json() as any;
  assert.equal(referenceData.organizations[0].id, "org-1");

  const branchCreated = await handleEnterpriseApi(
    request("/api/organizational-reference", {
      method: "POST",
      body: JSON.stringify({ entity: "branch", organizationId: "org-1", code: "branch-new", name: "فرع جديد" }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(branchCreated?.status, 201);
  const branchData = await branchCreated!.json() as any;
  const departmentCreated = await handleEnterpriseApi(
    request("/api/organizational-reference", {
      method: "POST",
      body: JSON.stringify({ entity: "department", organizationId: "org-1", branchId: branchData.id, code: "dept-new", name: "قسم جديد" }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(departmentCreated?.status, 201);

  const renamedBranch = await handleEnterpriseApi(
    request(`/api/organizational-reference/branch/${branchData.id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: "الفرع بعد التعديل" }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(renamedBranch?.status, 200);
  const unsafeBranchArchive = await handleEnterpriseApi(
    request(`/api/organizational-reference/branch/${branchData.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: false }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(unsafeBranchArchive?.status, 409);
  const departmentData = await departmentCreated!.json() as any;
  const departmentArchive = await handleEnterpriseApi(
    request(`/api/organizational-reference/department/${departmentData.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: false }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(departmentArchive?.status, 200);
  const branchArchive = await handleEnterpriseApi(
    request(`/api/organizational-reference/branch/${branchData.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: false }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(branchArchive?.status, 200);
  const organizationArchive = await handleEnterpriseApi(
    request("/api/organizational-reference/organization/org-1", {
      method: "PATCH",
      body: JSON.stringify({ active: false }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(organizationArchive?.status, 409);

  const managerStructureWrite = await handleEnterpriseApi(
    request("/api/organizational-reference", {
      method: "POST",
      body: JSON.stringify({ entity: "branch", organizationId: "org-1", code: "branch-denied", name: "غير مسموح" }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(managerStructureWrite?.status, 403);

  const first = await create("policy-2027-1", "2027-01-01", 20);
  assert.equal(first?.status, 201);
  const second = await create("policy-2027-2", "2027-06-01", 35);
  assert.equal(second?.status, 201);
  const secondData = await second!.json() as any;
  assert.equal(secondData.supersededPolicies, 1);
  const rows = await d1.DB.prepare(
    "SELECT version,effective_from AS effectiveFrom,effective_to AS effectiveTo FROM enterprise_policies ORDER BY effective_from",
  ).all<any>();
  assert.deepEqual(rows.results.map((row: any) => ({ ...row })), [
    { version: "policy-2027-1", effectiveFrom: "2027-01-01", effectiveTo: "2027-05-31" },
    { version: "policy-2027-2", effectiveFrom: "2027-06-01", effectiveTo: null },
  ]);

  const managerRead = await handleEnterpriseApi(
    request("/api/enterprise/policies?date=2027-06-01"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(managerRead?.status, 200);
  const data = await managerRead!.json() as any;
  assert.equal(data.policies.length, 1);
  assert.equal(data.policies[0].version, "policy-2027-2");
  assert.equal(data.policies[0].policy.graceMinutes, 35);

  const managerWrite = await handleEnterpriseApi(
    request("/api/enterprise/policies", {
      method: "POST",
      body: JSON.stringify({ organizationId: "org-1", version: "manager-policy", effectiveFrom: "2028-01-01", reason: "محاولة", policy: {} }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(managerWrite?.status, 403);

  const invalid = await create("policy-invalid", "2028-01-01", -1);
  assert.equal(invalid?.status, 400);
});

test("attendance preview applies the effective organizational policy for the shift date", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(`
    CREATE TABLE enterprise_policies (
      id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, branch_id TEXT, department_id TEXT,
      version TEXT NOT NULL, policy_json TEXT NOT NULL, effective_from TEXT NOT NULL,
      effective_to TEXT, active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    UPDATE employees SET branch_id='branch-policy' WHERE id='emp-1';
    INSERT INTO enterprise_policies(id,organization_id,branch_id,version,policy_json,effective_from,active,created_by,created_at,updated_at)
    VALUES('branch-policy-1','org-1','branch-policy','branch-policy-v1','{"graceMinutes":35}','2026-01-01',1,'own-1','2026-01-01','2026-01-01');
  `);
  for (const [type, occurredAt, idempotencyKey] of [
    ["CHECK_IN", "2026-06-30T06:20:00.000Z", "policy-checkin-001"],
    ["CHECK_OUT", "2026-06-30T14:00:00.000Z", "policy-checkout-001"],
  ]) {
    const ingested = await handleEnterpriseApi(
      request("/api/enterprise/events", {
        method: "POST",
        body: JSON.stringify({ employeeId: "emp-1", type, occurredAt, source: "WEB", idempotencyKey }),
      }),
      { DB: d1.DB as any },
      staff,
      "*",
    );
    assert.equal(ingested?.status, 201);
  }
  const preview = await handleEnterpriseApi(
    request("/api/enterprise/evaluations/preview?employeeId=emp-1&from=2026-06-30&to=2026-06-30"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(preview?.status, 200);
  const data = await preview!.json() as any;
  assert.equal(data.evaluations.length, 1);
  assert.equal(data.evaluations[0].evaluation.policyVersion, "branch-policy-v1");
  assert.equal(data.evaluations[0].evaluation.minutes.late, 0);
});

test("event listing respects the timezone stored on events across a historical timezone change", async () => {
  const d1 = createTestDb();
  seed(d1);

  const changed = await handleEnterpriseApi(
    request("/api/enterprise/timezones", {
      method: "POST",
      body: JSON.stringify({
        timezone: "America/Los_Angeles",
        effectiveFrom: "2026-03-02T00:00:00.000Z",
        reason: "اختبار المنطقة الزمنية التاريخية",
      }),
    }),
    { DB: d1.DB as any },
    owner,
    "*",
  );
  assert.equal(changed?.status, 201);

  for (const [idempotencyKey, occurredAt] of [
    ["historical-zone-before", "2026-03-01T21:30:00.000Z"],
    ["historical-zone-after", "2026-03-03T07:30:00.000Z"],
  ] as const) {
    const inserted = await handleEnterpriseApi(
      request("/api/enterprise/events", {
        method: "POST",
        body: JSON.stringify({
          employeeId: "emp-1",
          type: "CHECK_IN",
          occurredAt,
          source: "WEB",
          idempotencyKey,
        }),
      }),
      { DB: d1.DB as any },
      staff,
      "*",
    );
    assert.equal(inserted?.status, 201);
  }

  const response = await handleEnterpriseApi(
    request("/api/enterprise/events?employeeId=emp-1&from=2026-03-02&to=2026-03-02"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 200);
  const data = await response!.json() as any;
  assert.equal(data.timezonePolicy, "event-effective-iana");
  assert.deepEqual(
    data.events.map((event: any) => event.idempotencyKey),
    ["historical-zone-before", "historical-zone-after"],
  );
});

test("event listing includes an event amended into the requested historical local day", async () => {
  const d1 = createTestDb();
  seed(d1);

  const created = await handleEnterpriseApi(
    request("/api/enterprise/events", {
      method: "POST",
      body: JSON.stringify({
        employeeId: "emp-1",
        type: "CHECK_IN",
        occurredAt: "2026-02-20T09:00:00.000Z",
        source: "WEB",
        idempotencyKey: "amended-event-source-01",
      }),
    }),
    { DB: d1.DB as any },
    staff,
    "*",
  );
  assert.equal(created?.status, 201);
  const eventData = await created!.json() as any;

  const amended = await handleEnterpriseApi(
    request(`/api/enterprise/events/${eventData.event.eventId}/corrections`, {
      method: "POST",
      body: JSON.stringify({
        action: "AMEND",
        reason: "تصحيح تاريخ الحدث",
        replacement: { occurredAt: "2026-03-02T09:00:00.000Z" },
      }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(amended?.status, 201);

  const response = await handleEnterpriseApi(
    request("/api/enterprise/events?employeeId=emp-1&from=2026-03-02&to=2026-03-02"),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 200);
  const data = await response!.json() as any;
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].idempotencyKey, "amended-event-source-01");
  assert.equal(data.events[0].effectiveOccurredAt, "2026-03-02T09:00:00.000Z");
});

test("notification recipients use one scoped join and preserve owner and manager eligibility", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec("UPDATE employees SET branch_id='branch-a',department_id='sales' WHERE id='emp-1'");
  d1.DB.exec("UPDATE admin_accounts SET branch_id='branch-a',department_id='sales' WHERE id='mgr-1'");
  d1.DB.exec(
    `
      INSERT INTO admin_accounts (
        id, username, password_hash, name, role, active,
        organization_id, branch_id, department_id, created_at
      )
      VALUES
        ('own-1', 'owner', 'hash', 'مالك', 'owner', 1, NULL, NULL, NULL, '2026-01-01'),
        ('mgr-2', 'other-mgr', 'hash', 'مدير آخر', 'manager', 1,
         'org-1', 'branch-b', 'sales', '2026-01-01')
    `,
  );

  let recipientScopeQueries = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (/FROM admin_accounts a\s+LEFT JOIN employees e ON e\.id=\?/i.test(sql)) {
      recipientScopeQueries += 1;
    }
    return originalPrepare(sql);
  };

  const recipients = await getNotificationRecipients(
    db,
    "emp-1",
    ["manager", "owner", "manager"],
  );
  assert.deepEqual(
    recipients,
    [
      { id: "own-1", role: "owner" },
      { id: "mgr-1", role: "manager" },
    ],
  );
  assert.equal(recipientScopeQueries, 1);

  const missingEmployeeRecipients = await getNotificationRecipients(
    db,
    "missing-employee-id",
    ["manager", "owner"],
  );
  assert.deepEqual(missingEmployeeRecipients, [
    { id: "own-1", role: "owner" },
  ]);
  assert.equal(recipientScopeQueries, 2);
});

test("manager request listing filters employee scope in one SQL query", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "UPDATE employees SET branch_id='branch-a' WHERE id='emp-1'",
  );
  d1.DB.exec(
    "UPDATE employees SET branch_id='branch-b' WHERE id='emp-2'",
  );
  d1.DB.exec(
    "UPDATE admin_accounts SET branch_id='branch-a' WHERE id='mgr-1'",
  );
  d1.DB.exec(
    `
      INSERT INTO requests (
        id, employee_id, employee_name, job_number, type, reason, status, created_at
      )
      VALUES
        ('request-in', 'emp-1', 'أحمد', '100', 'permission', 'ضمن النطاق', 'pending', '2026-04-01'),
        ('request-out', 'emp-2', 'سارة', '101', 'permission', 'خارج النطاق', 'pending', '2026-04-02')
    `,
  );

  let scopedRequestQueries = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (/FROM requests r\s+LEFT JOIN request_time_intervals p ON p\.request_id=r\.id\s+WHERE EXISTS/i.test(sql)) {
      scopedRequestQueries += 1;
    }
    return originalPrepare(sql);
  };

  const response = await handleRequests(
    request("/api/requests"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.equal(response.status, 200);
  const rows = await response.json() as Array<{ id: string }>;
  assert.deepEqual(rows.map((row) => row.id), ["request-in"]);
  assert.equal(scopedRequestQueries, 1);
});

test("manager request listing reports a database failure instead of returning an empty success", async () => {
  const d1 = createTestDb();
  seed(d1);
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (/FROM requests r\s+LEFT JOIN request_time_intervals p ON p\.request_id=r\.id\s+WHERE EXISTS/i.test(sql)) {
      throw new Error("forced scoped request query failure");
    }
    return originalPrepare(sql);
  };

  const response = await handleRequests(
    request("/api/requests"),
    { DB: db as any },
    manager,
    "*",
  );

  assert.equal(response.status, 500);
  const body = await response.json() as { error?: string };
  assert.equal(body.error, "تعذر تحميل الطلبات");
  assert.equal(JSON.stringify(body).includes("forced scoped request query failure"), false);
});

test("manager HR leave listing filters scope in one SQL query", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "UPDATE employees SET branch_id='branch-a' WHERE id='emp-1'",
  );
  d1.DB.exec(
    "UPDATE employees SET branch_id='branch-b' WHERE id='emp-2'",
  );
  d1.DB.exec(
    "UPDATE admin_accounts SET branch_id='branch-a' WHERE id='mgr-1'",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,effective_from,created_by,created_at,updated_at) VALUES('lt-annual','annual','سنوية','2026-01-01','own-1','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,organization_id) VALUES('emp-unassigned','102','موظف دون مؤسسة','active',NULL)",
  );
  d1.DB.exec(`
    INSERT INTO hr_leave_requests (
      id, employee_id, leave_type_id, start_at, end_at, requested_minutes,
      reason, status, idempotency_key, created_by, created_at, updated_at
    )
    VALUES
      ('leave-in', 'emp-1', 'lt-annual', '2026-04-01T08:00:00Z',
       '2026-04-01T16:00:00Z', 480, 'ضمن النطاق', 'pending',
       'leave-in-scope-key', 'emp-1', '2026-03-01', '2026-03-01'),
      ('leave-out', 'emp-2', 'lt-annual', '2026-04-02T08:00:00Z',
       '2026-04-02T16:00:00Z', 480, 'خارج النطاق', 'pending',
       'leave-out-scope-key', 'emp-2', '2026-03-01', '2026-03-01'),
      ('leave-unassigned', 'emp-unassigned', 'lt-annual', '2026-04-03T08:00:00Z',
       '2026-04-03T16:00:00Z', 480, 'موظف بلا مؤسسة', 'pending',
       'leave-unassigned-key', 'emp-unassigned', '2026-03-01', '2026-03-01');
  `);

  let scopedLeaveQueries = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (
      /FROM hr_leave_requests r\s+INNER JOIN employees e ON e\.id=r\.employee_id/i.test(sql) &&
      /FROM admin_accounts a/i.test(sql)
    ) {
      scopedLeaveQueries += 1;
    }
    return originalPrepare(sql);
  };

  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 200);
  const rows = await response!.json() as Array<{ id: string }>;
  assert.deepEqual(rows.map((row) => row.id), ["leave-in"]);
  assert.equal(scopedLeaveQueries, 1);

  const outOfScope = await handleHrLeaveApi(
    request("/api/hr/leave-requests?employeeId=emp-2"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.equal(outOfScope?.status, 403);

  d1.DB.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-empty-scope','mgr-empty-scope','hash','مدير بنطاق فارغ','manager',1,'','2026-01-01')",
  );
  d1.DB.exec(
    "UPDATE employees SET organization_id='',branch_id=NULL,department_id=NULL WHERE id='emp-2'",
  );
  const emptyScopeResponse = await handleHrLeaveApi(
    request("/api/hr/leave-requests"),
    { DB: db as any },
    { id: "mgr-empty-scope", name: "مدير بنطاق فارغ", role: "manager" },
    "*",
  );
  assert.equal(emptyScopeResponse?.status, 200);
  assert.deepEqual(await emptyScopeResponse!.json(), []);
  assert.equal(scopedLeaveQueries, 2);
});

test("manager HR leave listing reports a database failure instead of returning an empty success", async () => {
  const d1 = createTestDb();
  seed(d1);
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (
      /FROM hr_leave_requests r\s+INNER JOIN employees e ON e\.id=r\.employee_id/i.test(sql) &&
      /FROM admin_accounts a/i.test(sql)
    ) {
      throw new Error("forced scoped leave query failure");
    }
    return originalPrepare(sql);
  };

  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests"),
    { DB: db as any },
    manager,
    "*",
  );

  assert.equal(response?.status, 500);
  const body = await response!.json() as { error?: string };
  assert.equal(body.error, "تعذر تحميل طلبات الإجازات");
  assert.equal(JSON.stringify(body).includes("forced scoped leave query failure"), false);
});



test("employee confirmation is an atomic, auditable request status transition", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('request-confirm-audit','emp-1','أحمد','100','permission','موعد','approved','2026-12-01T08:00:00.000Z','2026-12-01','2026-12-01')",
  );

  const response = await handleRequests(
    new Request("https://hadir.local/api/requests/request-confirm-audit/confirm", { method: "POST" }),
    { DB: d1.DB as any } as any,
    { id: "emp-1", role: "staff" },
    "https://hadir.local",
  );
  assert.equal(response?.status, 200);
  const requestRow = await d1.DB.prepare(
    "SELECT status FROM requests WHERE id='request-confirm-audit'",
  ).first<{ status: string }>();
  assert.equal(requestRow?.status, "confirmed");
  const event = await d1.DB.prepare(
    "SELECT previous_status,next_status,actor_id,actor_role FROM request_review_audit_context WHERE request_id='request-confirm-audit' ORDER BY created_at DESC,id DESC LIMIT 1",
  ).first<any>();
  assert.equal(event?.previous_status, "approved");
  assert.equal(event?.next_status, "confirmed");
  assert.equal(event?.actor_id, "emp-1");
  assert.equal(event?.actor_role, "staff");
});
