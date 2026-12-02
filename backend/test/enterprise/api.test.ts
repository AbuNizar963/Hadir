import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleEnterpriseApi } from "../../src/enterprise/api";

function seed(d1: ReturnType<typeof createTestDb>) {
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-1','100','أحمد','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-2','101','سارة','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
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
    occurredAt: "2026-03-02T06:00:00.000Z",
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
  assert.equal(data.history.length, 1);
  assert.equal(data.history[0].timezone, "Europe/Istanbul");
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
        occurredAt: "2026-03-02T06:00:00.000Z",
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
      body: JSON.stringify({ date: "2026-03-02", employeeIds: ["emp-1"], reason: "مراجعة شهرية" }),
    }),
    { DB: d1.DB as any },
    manager,
    "*",
  );
  assert.equal(ok?.status, 200);
  const data = await ok!.json();
  assert.equal(data.saved, 1);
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
    request("/api/enterprise/evaluations?from=2026-03-02&to=2026-03-02"),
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
