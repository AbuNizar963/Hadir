import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
  appendCorrection,
  appendEmployeeLifecycleEvent,
  employeeStatusFromLifecycle,
  listEmployeeLifecycleEvents,
  listEmployeeLifecycleEventsForEmployees,
  resolveEmployeeStatusAt,
  appendTimeZoneChange,
  createScheduleAssignment,
  ingestTimeEvent,
  getEmployee,
  listEmployees,
  listEvaluations,
  listScheduleAssignmentsForEmployees,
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
  assert.equal(validateEventInput({ ...base, occurredAt: "2026-03-02T06:00:00" }, now).ok, false);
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

test("schedule assignment and audit entry roll back together when audit persistence fails", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.d1.db.exec(`
    CREATE TRIGGER reject_schedule_assignment_audit
    BEFORE INSERT ON enterprise_audit_log
    WHEN NEW.action='schedule:assign'
    BEGIN
      SELECT RAISE(ABORT, 'forced schedule audit failure');
    END;
  `);

  const result = await createScheduleAssignment(d1.DB as any, {
    id: "A-audit-atomic",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-01",
    effectiveTo: null,
    schedule: {
      kind: "FIXED" as const,
      workDays: [0, 1, 2, 3, 4],
      segments: [{ start: "09:00", end: "17:00" }],
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار ذرية سجل التدقيق",
    audit: {
      actorId: "owner",
      actorName: "المالك",
      action: "schedule:assign",
      subject: "emp-1",
      detail: JSON.stringify({ effectiveFrom: "2026-03-01" }),
    },
  });

  assert.ok("ok" in result && result.ok === false);
  if ("ok" in result && !result.ok) {
    assert.equal(result.code, "SCHEDULE_INSERT_FAILED");
    assert.equal(result.error, "تعذر حفظ إسناد الجدول");
  }
  const assignmentCount = d1.d1.db.prepare(
    "SELECT COUNT(*) AS count FROM schedule_assignments WHERE id='A-audit-atomic'",
  ).get() as { count: number };
  const auditCount = d1.d1.db.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='schedule:assign' AND subject='emp-1'",
  ).get() as { count: number };
  assert.equal(Number(assignmentCount.count), 0);
  assert.equal(Number(auditCount.count), 0);
});

test("timezone history and audit entry roll back together when audit persistence fails", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.d1.db.exec(`
    CREATE TRIGGER reject_timezone_audit
    BEFORE INSERT ON enterprise_audit_log
    WHEN NEW.action='timezone:change'
    BEGIN
      SELECT RAISE(ABORT, 'forced timezone audit failure');
    END;
  `);

  const result = await appendTimeZoneChange(d1.DB as any, {
    timezone: "Europe/Berlin",
    effectiveFrom: "2026-03-01T00:00:00.000Z",
    reason: "اختبار ذرية سجل المنطقة الزمنية",
    changedBy: "owner",
    audit: {
      actorId: "owner",
      actorName: "المالك",
      action: "timezone:change",
      subject: "Europe/Berlin",
      detail: "اختبار ذرية سجل المنطقة الزمنية",
    },
  });

  assert.ok("ok" in result && result.ok === false);
  if ("ok" in result && !result.ok) {
    assert.equal(result.code, "TIMEZONE_INSERT_FAILED");
    assert.equal(result.error, "تعذر حفظ سجل المنطقة الزمنية");
  }
  const historyCount = d1.d1.db.prepare(
    "SELECT COUNT(*) AS count FROM timezone_history WHERE timezone='Europe/Berlin'",
  ).get() as { count: number };
  const auditCount = d1.d1.db.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='timezone:change' AND subject='Europe/Berlin'",
  ).get() as { count: number };
  assert.equal(Number(historyCount.count), 0);
  assert.equal(Number(auditCount.count), 0);
  const setting = d1.d1.db.prepare(
    "SELECT value FROM settings WHERE key='timezone' LIMIT 1",
  ).get() as { value: string } | undefined;
  assert.equal(setting?.value, JSON.stringify("Asia/Damascus"));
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

test("employee lifecycle is append-only and resolves status by effective date", async () => {
  const d1 = createTestDb();
  seed(d1);
  const append = async (
    eventType: "HIRE" | "START" | "SUSPEND" | "RESUME" | "LEAVE" | "RETURN" | "TRANSFER" | "TERMINATE" | "REHIRE",
    effectiveDate: string,
  ) => {
    const result = await appendEmployeeLifecycleEvent(d1.DB as any, {
      employeeId: "emp-1",
      eventType,
      effectiveDate,
      reason: `اختبار حدث ${eventType}`,
      createdBy: "owner-1",
      data: { source: "test-suite" },
      createdAt: `${effectiveDate}T12:00:00.000Z`,
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  await append("HIRE", "2026-01-01");
  await append("START", "2026-01-05");
  await append("SUSPEND", "2026-02-01");
  await append("RESUME", "2026-02-10");
  await append("TRANSFER", "2026-02-15");
  await append("TERMINATE", "2026-03-01");
  await append("REHIRE", "2026-04-01");

  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2025-12-31", "terminated"), "suspended");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-01-03", "terminated"), "suspended");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-01-10", "terminated"), "active");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-02-05", "active"), "suspended");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-02-20", "suspended"), "active");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-03-15", "active"), "terminated");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-04-02", "terminated"), "active");

  const history = await listEmployeeLifecycleEvents(d1.DB as any, "emp-1");
  assert.equal(history.length, 7);
  assert.deepEqual(history.map((event) => event.eventType), [
    "HIRE", "START", "SUSPEND", "RESUME", "TRANSFER", "TERMINATE", "REHIRE",
  ]);
  assert.equal(history[0].data.source, "test-suite");
  for (const [date, fallback] of [
    ["2025-12-31", "terminated"],
    ["2026-01-03", "terminated"],
    ["2026-01-10", "terminated"],
    ["2026-02-05", "active"],
    ["2026-02-20", "suspended"],
    ["2026-03-15", "active"],
    ["2026-04-02", "terminated"],
  ] as const) {
    assert.equal(
      employeeStatusFromLifecycle(history, date, fallback),
      await resolveEmployeeStatusAt(d1.DB as any, "emp-1", date, fallback),
    );
  }
  assert.throws(
    () => d1.d1.db.exec("UPDATE employee_lifecycle_events SET reason='rewritten'"),
    /EMPLOYEE_LIFECYCLE_IMMUTABLE/,
  );
  assert.throws(
    () => d1.d1.db.exec("DELETE FROM employee_lifecycle_events"),
    /EMPLOYEE_LIFECYCLE_IMMUTABLE/,
  );
});

test("employee lifecycle rejects invalid dates and missing reasons", async () => {
  const d1 = createTestDb();
  seed(d1);
  const invalidDate = await appendEmployeeLifecycleEvent(d1.DB as any, {
    employeeId: "emp-1",
    eventType: "START",
    effectiveDate: "2026-02-30",
    reason: "تاريخ غير صالح",
    createdBy: "owner-1",
  });
  assert.ok("ok" in invalidDate && !invalidDate.ok);
  const missingReason = await appendEmployeeLifecycleEvent(d1.DB as any, {
    employeeId: "emp-1",
    eventType: "TERMINATE",
    effectiveDate: "2026-03-01",
    reason: "  ",
    createdBy: "owner-1",
  });
  assert.ok("ok" in missingReason && !missingReason.ok);
});

test("raw event ingestion snapshots the schedule assignment effective on its local date", async () => {
  const d1 = createTestDb();
  seed(d1);
  const schedule = {
    kind: "FIXED" as const,
    timezone: "Asia/Damascus",
    workDays: [0, 1, 2, 3, 4, 5, 6],
    segments: [{ start: "09:00", end: "17:00" }],
  };
  const first = await createScheduleAssignment(d1.DB as any, {
    id: "schedule-before",
    employeeId: "emp-1",
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-02-15",
    schedule,
    policyVersion: "p1",
    createdBy: "owner",
    reason: "الجدول السابق",
  });
  const second = await createScheduleAssignment(d1.DB as any, {
    id: "schedule-after",
    employeeId: "emp-1",
    effectiveFrom: "2026-02-16",
    effectiveTo: null,
    schedule,
    policyVersion: "p2",
    createdBy: "owner",
    reason: "الجدول الجديد",
  });
  assert.ok("assignment" in first);
  assert.ok("assignment" in second);

  const before = await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-02-15T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "schedule-snapshot-before",
    timezone: "Asia/Damascus",
  });
  const after = await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-02-16T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "schedule-snapshot-after",
    timezone: "Asia/Damascus",
  });
  assert.ok("inserted" in before);
  assert.ok("inserted" in after);
  assert.equal(before.event.scheduleAssignmentId, "schedule-before");
  assert.equal(after.event.scheduleAssignmentId, "schedule-after");
});

test("archived inactive employee rows normalize to terminated engine status", async () => {
  const d1 = createTestDb({ allowInactiveEmployeeStatus: true });
  seed(d1);
  d1.DB.exec("INSERT INTO employees(id,job_number,name,status) VALUES('emp-archived','102','موظف مؤرشف','inactive')");
  assert.equal((await getEmployee(d1.DB as any, "emp-archived"))?.status, "terminated");
  const employees = await listEmployees(d1.DB as any);
  assert.equal(employees.find((employee) => employee.id === "emp-archived")?.status, "terminated");
});

test("first lifecycle transition provides a safe historical baseline", async () => {
  const d1 = createTestDb();
  seed(d1);
  const add = async (eventType: "RESUME" | "REHIRE" | "SUSPEND") => {
    const result = await appendEmployeeLifecycleEvent(d1.DB as any, {
      employeeId: "emp-1",
      eventType,
      effectiveDate: "2026-05-01",
      reason: "اختبار الحالة السابقة",
      createdBy: "owner-1",
    });
    if (!result.ok) throw new Error(result.error);
  };
  await add("RESUME");
  assert.equal(await resolveEmployeeStatusAt(d1.DB as any, "emp-1", "2026-04-30", "active"), "suspended");

  const d2 = createTestDb();
  seed(d2);
  const rehire = await appendEmployeeLifecycleEvent(d2.DB as any, {
    employeeId: "emp-1",
    eventType: "REHIRE",
    effectiveDate: "2026-05-01",
    reason: "إعادة تعيين",
    createdBy: "owner-1",
  });
  if (!rehire.ok) throw new Error(rehire.error);
  assert.equal(await resolveEmployeeStatusAt(d2.DB as any, "emp-1", "2026-04-30", "active"), "terminated");

  const d3 = createTestDb();
  seed(d3);
  const terminate = await appendEmployeeLifecycleEvent(d3.DB as any, {
    employeeId: "emp-1",
    eventType: "TERMINATE",
    effectiveDate: "2026-05-01",
    reason: "إنهاء خدمة مجدول",
    createdBy: "owner-1",
  });
  if (!terminate.ok) throw new Error(terminate.error);
  assert.equal(await resolveEmployeeStatusAt(d3.DB as any, "emp-1", "2026-04-30", "suspended"), "suspended");
});

test("employee lifecycle directory queries stay within D1's 100-parameter limit", async () => {
  const batchSizes: number[] = [];
  const database = {
    prepare: () => ({
      bind: (...employeeIds: string[]) => {
        batchSizes.push(employeeIds.length);
        return {
          all: async () => ({
            results: employeeIds.map((employeeId) => ({
              id: `event-${employeeId}`,
              employeeId,
              eventType: "START",
              effectiveDate: "2026-01-01",
              dataJson: "{}",
              reason: "اختبار حد معاملات D1",
              createdBy: "test-owner",
              createdAt: "2026-01-01T00:00:00.000Z",
            })),
          }),
        };
      },
    }),
  };

  const employeeIds = Array.from(
    { length: 205 },
    (_, index) => `employee-${index + 1}`,
  );
  const grouped = await listEmployeeLifecycleEventsForEmployees(
    database as any,
    employeeIds,
  );

  assert.deepEqual(batchSizes, [100, 100, 5]);
  assert.equal(Object.keys(grouped).length, employeeIds.length);
  for (const employeeId of employeeIds) {
    assert.equal(grouped[employeeId]?.length, 1);
    assert.equal(grouped[employeeId]?.[0]?.employeeId, employeeId);
  }
});

test("schedule insertion failures return a generic error without exposing database details", async () => {
  const d1 = createTestDb();
  seed(d1);
  d1.d1.db.exec(`
    CREATE TRIGGER reject_schedule_assignment
    BEFORE INSERT ON schedule_assignments
    BEGIN
      SELECT RAISE(ABORT, 'sensitive database diagnostic detail');
    END;
  `);

  const result = await createScheduleAssignment(d1.DB as any, {
    id: "A-error",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-01",
    effectiveTo: null,
    schedule: {
      kind: "FIXED" as const,
      workDays: [0, 1, 2, 3, 4],
      segments: [{ start: "09:00", end: "17:00" }],
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار فشل الحفظ",
  });

  assert.ok("ok" in result && result.ok === false);
  if ("ok" in result && !result.ok) {
    assert.equal(result.code, "SCHEDULE_INSERT_FAILED");
    assert.equal(result.error, "تعذر حفظ إسناد الجدول");
    assert.equal(
      JSON.stringify(result).includes("sensitive database diagnostic detail"),
      false,
    );
  }
});


test("employee-id query batches reserve fixed date parameters under D1's 100-parameter limit", async () => {
  const bindCounts: number[] = [];
  const database = {
    prepare: () => ({
      bind: (...params: unknown[]) => {
        bindCounts.push(params.length);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };
  const employeeIds = Array.from(
    { length: 205 },
    (_, index) => `employee-${index + 1}`,
  );
  const range = { from: "2026-01-01", to: "2026-12-31" };

  await listTimeEvents(database as any, { ...range, employeeIds });
  assert.deepEqual(bindCounts, [100, 100, 17]);

  bindCounts.length = 0;
  await listCorrections(database as any, { ...range, employeeIds });
  assert.deepEqual(bindCounts, [100, 100, 17]);

  bindCounts.length = 0;
  await listEvaluations(database as any, {
    fromDay: range.from,
    toDay: range.to,
    employeeIds,
  });
  assert.deepEqual(bindCounts, [98, 98, 15]);

  bindCounts.length = 0;
  await listEmployees(database as any, employeeIds);
  assert.deepEqual(bindCounts, [96, 96, 13]);

  assert.ok(bindCounts.every((count) => count <= 100));
});


test("schedule assignment directory queries stay within D1's 100-parameter limit", async () => {
  const batchSizes: number[] = [];
  const database = {
    prepare: () => ({
      bind: (...employeeIds: string[]) => {
        batchSizes.push(employeeIds.length);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };
  const employeeIds = Array.from(
    { length: 205 },
    (_, index) => `employee-${index + 1}`,
  );

  const grouped = await listScheduleAssignmentsForEmployees(
    database as any,
    employeeIds,
  );

  assert.deepEqual(batchSizes, [100, 100, 5]);
  assert.deepEqual(grouped, {});
});

test("enterprise D1 employee batches limit concurrent reads without dropping results", async () => {
  const employeeIds = Array.from(
    { length: 600 },
    (_, index) => `employee-${index + 1}`,
  );

  const createTrackingDatabase = () => {
    let active = 0;
    let maximumActive = 0;
    let queryCount = 0;
    const database = {
      prepare: () => ({
        bind: () => ({
          all: async () => {
            active += 1;
            queryCount += 1;
            maximumActive = Math.max(maximumActive, active);
            await new Promise((resolve) => setTimeout(resolve, 2));
            active -= 1;
            return { results: [] };
          },
        }),
      }),
    };

    return {
      database,
      get maximumActive() { return maximumActive; },
      get queryCount() { return queryCount; },
    };
  };

  const events = createTrackingDatabase();
  const eventRows = await listTimeEvents(events.database as any, {
    employeeIds,
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-02-01T00:00:00.000Z",
  });
  assert.equal(events.queryCount, 7);
  assert.ok(events.maximumActive <= 4);
  assert.deepEqual(eventRows, []);

  const corrections = createTrackingDatabase();
  const correctionRows = await listCorrections(corrections.database as any, {
    employeeIds,
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-02-01T00:00:00.000Z",
  });
  assert.equal(corrections.queryCount, 7);
  assert.ok(corrections.maximumActive <= 4);
  assert.deepEqual(correctionRows, []);

  const evaluations = createTrackingDatabase();
  const evaluationRows = await listEvaluations(evaluations.database as any, {
    employeeIds,
    fromDay: "2026-01-01",
    toDay: "2026-01-31",
  });
  assert.equal(evaluations.queryCount, 7);
  assert.ok(evaluations.maximumActive <= 4);
  assert.deepEqual(evaluationRows, []);
});

test("enterprise D1 batch failures reject the whole read and stop scheduling pending batches", async () => {
  const employeeIds = Array.from(
    { length: 600 },
    (_, index) => `employee-${index + 1}`,
  );
  let queryCount = 0;
  const database = {
    prepare: () => ({
      bind: () => ({
        all: async () => {
          queryCount += 1;
          if (queryCount === 1) {
            await new Promise((resolve) => setTimeout(resolve, 1));
            throw new Error("simulated D1 failure");
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { results: [] };
        },
      }),
    }),
  };

  await assert.rejects(
    () => listTimeEvents(database as any, {
      employeeIds,
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-02-01T00:00:00.000Z",
    }),
    /simulated D1 failure/,
  );
  assert.equal(queryCount, 4);
});
