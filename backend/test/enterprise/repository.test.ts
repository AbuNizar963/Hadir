import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
  appendCorrection,
  appendTimeZoneChange,
  createScheduleAssignment,
  ingestTimeEvent,
  listCorrections,
  listTimeEvents,
  resolveTimeZoneAt,
  saveEvaluation,
  validateEventInput,
} from "../../src/enterprise/repository";
import { applyCorrections } from "../../src/enterprise/corrections";
import type { ShiftEvaluation } from "../../src/enterprise/types";

function seed(d1: ReturnType<typeof createTestDb>) {
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('emp-1','100','أحمد','active')",
  );
  d1.DB.exec("INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')");
}

test("event ingestion is idempotent per employee and key", async () => {
  const d1 = createTestDb();
  seed(d1);
  const input = {
    employeeId: "emp-1",
    type: "CHECK_IN" as const,
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB" as const,
    idempotencyKey: "web-request-0001",
    timezone: "Asia/Damascus",
  };
  const first = await ingestTimeEvent(d1.DB as any, input);
  const second = await ingestTimeEvent(d1.DB as any, input);
  assert.ok("inserted" in first && first.inserted);
  assert.ok("inserted" in second && !second.inserted);
  const rows = await listTimeEvents(d1.DB as any, { employeeId: "emp-1", from: "2026-03-01", to: "2026-03-03" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].eventId, first.event.eventId);
});

test("event validation rejects future, invalid and weak inputs", () => {
  const now = new Date("2026-03-02T10:00:00Z");
  const base = {
    employeeId: "emp-1",
    type: "CHECK_IN" as const,
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB" as const,
    idempotencyKey: "key-12345678",
    timezone: "Asia/Damascus",
  };
  assert.equal(validateEventInput(base, now).ok, true);
  assert.equal(validateEventInput({ ...base, occurredAt: "2026-03-02T12:00:00.000Z" }, now).ok, false);
  assert.equal(validateEventInput({ ...base, type: "CHECKIN" as any }, now).ok, false);
  assert.equal(validateEventInput({ ...base, idempotencyKey: "short" }, now).ok, false);
  assert.equal(validateEventInput({ ...base, timezone: "Mars/Base" }, now).ok, false);
});

test("raw events are immutable; corrections are appended", async () => {
  const d1 = createTestDb();
  seed(d1);
  const result = await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "key-12345678",
    timezone: "Asia/Damascus",
  });
  assert.ok("inserted" in result);
  assert.throws(
    () => d1.d1.db.exec(`UPDATE raw_time_events SET occurred_at='2026-03-02T07:00:00.000Z'`),
    /RAW_TIME_EVENTS_IMMUTABLE/,
  );
  assert.throws(() => d1.d1.db.exec("DELETE FROM raw_time_events"), /RAW_TIME_EVENTS_IMMUTABLE/);

  const missingReason = await appendCorrection(d1.DB as any, {
    eventId: result.event.eventId,
    action: "VOID",
    reason: "",
    actorId: "mgr-1",
    actorName: "مدير",
  });
  assert.ok("ok" in missingReason && missingReason.ok === false);

  await appendCorrection(d1.DB as any, {
    eventId: result.event.eventId,
    action: "AMEND",
    reason: "تصحيح وقت الدخول بعد مراجعة الكاميرا",
    replacement: { occurredAt: "2026-03-02T06:05:00.000Z" },
    actorId: "mgr-1",
    actorName: "مدير",
  });
  const corrections = await listCorrections(d1.DB as any, {
    employeeId: "emp-1",
    from: "2026-03-01",
    to: "2026-03-03",
  });
  const events = await listTimeEvents(d1.DB as any, { employeeId: "emp-1", from: "2026-03-01", to: "2026-03-03" });
  const effective = applyCorrections(events, corrections);
  assert.equal(effective[0].amended, true);
  assert.equal(effective[0].effectiveOccurredAt, "2026-03-02T06:05:00.000Z");
});

test("effective-dated schedules reject overlaps at validation and in SQL", async () => {
  const d1 = createTestDb();
  seed(d1);
  const schedule = {
    kind: "FIXED" as const,
    workDays: [0, 1, 2, 3, 4],
    segments: [{ start: "09:00", end: "17:00" }],
  };
  const first = await createScheduleAssignment(d1.DB as any, {
    id: "A1",
    employeeId: "emp-1",
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-02-15",
    schedule,
    policyVersion: "p1",
    createdBy: "owner",
    reason: "الجدول الأساسي",
  });
  assert.ok("assignment" in first);
  const overlapping = await createScheduleAssignment(d1.DB as any, {
    id: "A2",
    employeeId: "emp-1",
    effectiveFrom: "2026-02-10",
    effectiveTo: null,
    schedule,
    policyVersion: "p1",
    createdBy: "owner",
    reason: "محاولة تعارض",
  });
  assert.ok("ok" in overlapping && overlapping.ok === false);
  assert.throws(
    () =>
      d1.d1.db.exec(
        `INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason) VALUES('A3','emp-1','2026-02-01',NULL,'{}','p1','2026-01-01','owner','x')`,
      ),
    /SCHEDULE_OVERLAP/,
  );
  const second = await createScheduleAssignment(d1.DB as any, {
    id: "A2",
    employeeId: "emp-1",
    effectiveFrom: "2026-02-16",
    effectiveTo: null,
    schedule,
    policyVersion: "p1",
    createdBy: "owner",
    reason: "الجدول الجديد",
  });
  assert.ok("assignment" in second);
});

test("timezone history resolves the zone effective at each instant", async () => {
  const d1 = createTestDb();
  seed(d1);
  await appendTimeZoneChange(d1.DB as any, {
    timezone: "Asia/Damascus",
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    reason: "المنطقة الافتراضية",
    changedBy: "owner",
  });
  await appendTimeZoneChange(d1.DB as any, {
    timezone: "Europe/Istanbul",
    effectiveFrom: "2026-06-01T00:00:00.000Z",
    reason: "توحيد المنطقة مع الفروع",
    changedBy: "owner",
  });
  assert.equal((await resolveTimeZoneAt(d1.DB as any, "2026-03-01T00:00:00.000Z", "UTC")).timezone, "Asia/Damascus");
  assert.equal((await resolveTimeZoneAt(d1.DB as any, "2026-07-01T00:00:00.000Z", "UTC")).timezone, "Europe/Istanbul");
  const invalid = await appendTimeZoneChange(d1.DB as any, {
    timezone: "UTC+3",
    effectiveFrom: "2026-08-01T00:00:00.000Z",
    reason: "خطأ",
    changedBy: "owner",
  });
  assert.ok("ok" in invalid && invalid.ok === false);
});

function fakeEvaluation(minutes: number): ShiftEvaluation {
  return {
    contractVersion: "hadir.attendance.v1",
    engineVersion: "enterprise-attendance-1.0.0",
    policyVersion: "p1",
    employeeId: "emp-1",
    shiftId: "emp-1:A1:2026-03-02:0",
    scheduleAssignmentId: "A1",
    timezone: "Asia/Damascus",
    evaluatedAsOf: "2026-03-02T20:00:00.000Z",
    scheduledStart: "2026-03-02T06:00:00.000Z",
    scheduledEnd: "2026-03-02T14:00:00.000Z",
    actualStart: "2026-03-02T06:00:00.000Z",
    actualEnd: "2026-03-02T14:00:00.000Z",
    status: "PRESENT",
    shiftStatus: "COMPLETE",
    minutes: {
      scheduled: 480,
      actual: minutes,
      expected: 480,
      estimated: minutes,
      approved: minutes,
      payable: minutes,
      late: 0,
      earlyLeave: 0,
      overtime: 0,
      night: 0,
      holiday: 0,
    },
    exceptions: [],
    provenance: {
      eventIds: ["e1", "e2"],
      correctionIds: [],
      timezoneChangeId: null,
      inputsHash: "abc12345",
      computedAt: "2026-03-02T20:00:00.000Z",
    },
    reasons: [],
  };
}

test("evaluation versions are appended with a diff, never overwritten", async () => {
  const d1 = createTestDb();
  seed(d1);
  const first = await saveEvaluation(d1.DB as any, fakeEvaluation(480), "2026-03-02", "التقييم الأول");
  const second = await saveEvaluation(d1.DB as any, fakeEvaluation(495), "2026-03-02", "تصحيح حدث");
  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal(second.supersedesId, first.id);
  assert.equal(second.diff?.minutesDelta.actual, 15);
  assert.throws(
    () => d1.d1.db.exec("UPDATE attendance_evaluations SET reason='x'"),
    /ATTENDANCE_EVALUATIONS_IMMUTABLE/,
  );
  const count = d1.d1.db.prepare("SELECT COUNT(*) AS count FROM attendance_evaluations").get() as any;
  assert.equal(Number(count.count), 2);
});
