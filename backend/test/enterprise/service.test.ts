import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { ingestTimeEvent } from "../../src/enterprise/repository";
import {
  buildActivityReport,
  buildDayStatus,
  buildHoursReportForRange,
  evaluateEmployee,
  systemTimeZone,
} from "../../src/enterprise/service";
import { createScheduleAssignment, saveEvaluation } from "../../src/enterprise/repository";

function seedEmployee(d1: ReturnType<typeof createTestDb>) {
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-1','100','أحمد','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
  d1.DB.exec("INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')");
}

async function seedDay(d1: ReturnType<typeof createTestDb>) {
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "seed-checkin-0001",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-02T14:00:00.000Z",
    source: "WEB",
    idempotencyKey: "seed-checkout-0001",
    timezone: "Asia/Damascus",
  });
}

test("system timezone follows settings and falls back safely", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  assert.equal(await systemTimeZone({ DB: d1.DB as any }), "Asia/Damascus");
  d1.DB.exec("UPDATE settings SET value='\"Europe/Berlin\"' WHERE key='timezone'");
  assert.equal(await systemTimeZone({ DB: d1.DB as any }), "Europe/Berlin");
  d1.DB.exec("UPDATE settings SET value='\"Bad/Zone\"' WHERE key='timezone'");
  assert.equal(await systemTimeZone({ DB: d1.DB as any, APP_TIMEZONE: "Asia/Riyadh" }), "Asia/Riyadh");
});

test("legacy employee columns are bridged into an effective schedule", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await seedDay(d1);
  const result = await evaluateEmployee({ DB: d1.DB as any }, "emp-1", "2026-03-02", "2026-03-02", {
    asOf: new Date("2026-03-02T20:00:00.000Z"),
  });
  assert.ok(result);
  assert.equal(result!.evaluations.length, 1);
  assert.equal(result!.evaluations[0].evaluation.status, "PRESENT");
  assert.equal(result!.evaluations[0].evaluation.minutes.actual, 480);
  assert.equal(result!.evaluations[0].evaluation.scheduleAssignmentId, "legacy:emp-1");
});

test("daily activity uses the real occurrence day across midnight", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-03T02:00:00.000Z",
    source: "WEB",
    idempotencyKey: "midnight-checkout-01",
    timezone: "Asia/Damascus",
  });
  const day2 = await buildActivityReport({ DB: d1.DB as any }, "2026-03-02");
  const day3 = await buildActivityReport({ DB: d1.DB as any }, "2026-03-03");
  assert.equal(day2.length, 0);
  assert.equal(day3.length, 1);
  assert.equal(day3[0].localTime, "05:00");
});

test("approved leave removes the absence but keeps the schedule visible", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date) VALUES('r1','emp-1','أحمد','100','leave','approved','2026-03-02T00:00:00.000Z','2026-03-03','2026-03-03')",
  );
  const result = await evaluateEmployee({ DB: d1.DB as any }, "emp-1", "2026-03-03", "2026-03-03", {
    asOf: new Date("2026-03-03T15:00:00.000Z"),
  });
  assert.ok(result);
  const evaluation = result!.evaluations[0].evaluation;
  assert.equal(evaluation.status, "LEAVE");
  assert.equal(evaluation.minutes.expected, 0);
  assert.equal(evaluation.exceptions.some((item) => item.code === "ABSENT_NO_APPROVED_REASON"), false);
});

test("day status combines multi-day shifts that overlap the requested day", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes,rotation_start_date,rotation_days_on,rotation_days_off) VALUES('emp-1','100','أحمد','active','ROTATION','08:00','08:00','[]',10,'2026-03-01',1,3)",
  );
  d1.DB.exec("INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')");
  await createScheduleAssignment(d1.DB as any, {
    id: "A1",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-01",
    effectiveTo: null,
    schedule: {
      kind: "ROTATION",
      workDays: [],
      segments: [{ start: "08:00" }],
      rotation: { anchorDate: "2026-03-01", onDays: 1, offDays: 3, startTime: "08:00", shiftDurationMinutes: 2880 },
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "مناوبة 48 ساعة",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-01T05:00:00.000Z",
    source: "DEVICE",
    idempotencyKey: "rotation-checkin-01",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-03T05:20:00.000Z",
    source: "DEVICE",
    idempotencyKey: "rotation-checkout-01",
    timezone: "Asia/Damascus",
  });
  const day2 = await buildDayStatus({ DB: d1.DB as any }, "2026-03-02", {
    employeeIds: ["emp-1"],
    asOf: new Date("2026-03-03T06:00:00.000Z"),
  });
  assert.equal(day2.length, 1);
  assert.equal(day2[0].status, "PRESENT");
  assert.equal(day2[0].scheduled, true);
  assert.ok(day2[0].minutes.actual > 0);
});

test("hours report aggregates persisted evaluation versions", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await seedDay(d1);
  const result = await evaluateEmployee({ DB: d1.DB as any }, "emp-1", "2026-03-02", "2026-03-02", {
    asOf: new Date("2026-03-02T20:00:00.000Z"),
    persist: true,
    reason: "اختبار",
  });
  assert.ok(result);
  assert.equal(result!.saved.length, 1);
  const hours = await buildHoursReportForRange({ DB: d1.DB as any }, "2026-03-02", "2026-03-02");
  assert.equal(hours.length, 1);
  assert.equal(hours[0].minutes.actual, 480);
  assert.equal(hours[0].shifts, 1);
  void saveEvaluation;
});
