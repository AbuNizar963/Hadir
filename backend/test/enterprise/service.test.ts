import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { completeExpiredHrLeaves } from "../../src/hr-leave-completion";
import { buildShiftReport } from "../../src/enterprise/reports";
import {
  appendCorrection,
  appendEmployeeLifecycleEvent,
  appendTimeZoneChange,
  createScheduleAssignment,
  ingestTimeEvent,
  saveEvaluation,
} from "../../src/enterprise/repository";
import { DEFAULT_POLICY } from "../../src/enterprise/types";
import {
  buildActivityReport,
  buildDayStatus,
  buildHoursReportForRange,
  buildShiftReport as buildEmployeeShiftReport,
  createEvaluationReadCache,
  evaluateEmployee,
  preloadEvaluationLifecycleEvents,
  preloadEvaluationScheduleAssignments,
  preloadEvaluationTimeEvents,
  preloadEvaluationLeaveData,
  preloadEvaluationEmployeeRows,
  evaluateEmployees,
  systemTimeZone,
} from "../../src/enterprise/service";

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

test("approved legacy hourly permission reduces expected minutes without turning the whole day into leave", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await seedDay(d1);

  d1.DB.exec(`
    INSERT INTO requests (
      id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date
    ) VALUES (
      'permission-hour-1','emp-1','أحمد','100','permission','approved',
      '2026-03-01T10:00:00.000Z','2026-03-02','2026-03-02'
    );
    INSERT INTO request_time_intervals (
      id,request_id,employee_id,start_at,end_at,timezone,created_at
    ) VALUES (
      'permission-interval-1','permission-hour-1','emp-1',
      '2026-03-02T07:00:00.000Z','2026-03-02T08:00:00.000Z',
      'Asia/Damascus','2026-03-01T10:00:00.000Z'
    );
  `);

  const result = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );

  assert.ok(result);
  assert.equal(result!.evaluations.length, 1);
  assert.equal(result!.evaluations[0].evaluation.status, "PRESENT");
  assert.equal(result!.evaluations[0].evaluation.minutes.scheduled, 480);
  assert.equal(result!.evaluations[0].evaluation.minutes.expected, 420);
  assert.equal(result!.evaluations[0].evaluation.minutes.actual, 480);
});

test("event amendments change evaluation hashes and remain in correction provenance", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await seedDay(d1);

  const before = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );
  assert.ok(before);
  const checkIn = before!.events.find(
    (event) => event.effectiveType === "CHECK_IN",
  );
  assert.ok(checkIn);

  const appended = await appendCorrection(d1.DB as any, {
    correctionId: "correction-amend-checkin-1",
    eventId: checkIn!.eventId,
    action: "AMEND",
    reason: "تصحيح وقت تسجيل الدخول",
    actorId: "owner-1",
    actorName: "Owner",
    replacement: {
      occurredAt: "2026-03-02T06:05:00.000Z",
    },
    createdAt: "2026-03-02T20:01:00.000Z",
  });
  assert.ok("correction" in appended);

  const after = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:02:00.000Z") },
  );
  assert.ok(after);
  const beforeEvaluation = before!.evaluations[0].evaluation;
  const afterEvaluation = after!.evaluations[0].evaluation;

  assert.equal(afterEvaluation.actualStart, "2026-03-02T06:05:00.000Z");
  assert.deepEqual(
    afterEvaluation.provenance.correctionIds,
    ["correction-amend-checkin-1"],
  );
  assert.notEqual(
    afterEvaluation.provenance.inputsHash,
    beforeEvaluation.provenance.inputsHash,
  );
});

test("day-offset split segments remain attached to their base attendance day", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await createScheduleAssignment(d1.DB as any, {
    id: "split-day-offset-A1",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-02",
    effectiveTo: null,
    schedule: {
      kind: "SPLIT",
      timezone: "UTC",
      workDays: [1],
      segments: [
        { start: "08:00", end: "10:00", dayOffset: 0 },
        { start: "10:00", end: "12:00", dayOffset: 1 },
      ],
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار مقطع يمتد إلى اليوم التالي",
  });

  const events = [
    ["day-offset-am-in", "CHECK_IN", "2026-03-02T08:00:00.000Z"],
    ["day-offset-am-out", "CHECK_OUT", "2026-03-02T10:00:00.000Z"],
    ["day-offset-next-in", "CHECK_IN", "2026-03-03T10:00:00.000Z"],
    ["day-offset-next-out", "CHECK_OUT", "2026-03-03T12:00:00.000Z"],
  ] as const;
  for (const [eventId, type, occurredAt] of events) {
    await ingestTimeEvent(d1.DB as any, {
      eventId,
      employeeId: "emp-1",
      type,
      occurredAt,
      source: "WEB",
      idempotencyKey: `idempotency-${eventId}`,
      timezone: "UTC",
    });
  }

  const evaluated = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    {
      asOf: new Date("2026-03-03T15:00:00.000Z"),
      timezone: "UTC",
    },
  );
  assert.ok(evaluated);
  assert.equal(evaluated!.evaluations.length, 2);
  assert.deepEqual(
    evaluated!.evaluations.map((entry) => entry.attendanceDay),
    ["2026-03-02", "2026-03-02"],
  );
  assert.deepEqual(
    evaluated!.evaluations.map((entry) => entry.evaluation.scheduledStart),
    [
      "2026-03-02T08:00:00.000Z",
      "2026-03-03T10:00:00.000Z",
    ],
  );
  const combined = evaluated!.evaluations.map((entry) => entry.evaluation);
  assert.equal(combined.reduce((total, item) => total + item.minutes.scheduled, 0), 240);
  assert.equal(combined.reduce((total, item) => total + item.minutes.actual, 0), 240);
  assert.ok(combined.every((item) => item.status === "PRESENT"));
});

test("read-only employee evaluations use bounded concurrency and preserve input order", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    `
      INSERT INTO employees (
        id, job_number, name, status, schedule_type,
        work_start_time, work_end_time, work_days_json, grace_period_minutes
      )
      VALUES
        ('emp-2', '101', 'ليلى', 'active', 'ADMIN', '09:00', '17:00', '[0,1,2,3,4,5,6]', 10),
        ('emp-3', '102', 'سارة', 'active', 'ADMIN', '09:00', '17:00', '[0,1,2,3,4,5,6]', 10)
    `,
  );

  let activeEvaluations = 0;
  let maximumActiveEvaluations = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  const resetQuery = "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1";
  const wrapEvaluationStatement = (statement: any): any =>
    new Proxy(statement, {
      get(target, property) {
        if (property === "bind") {
          return (...params: unknown[]) =>
            wrapEvaluationStatement(target.bind(...params));
        }
        if (property === "first") {
          return async (...args: unknown[]) => {
            activeEvaluations += 1;
            maximumActiveEvaluations = Math.max(
              maximumActiveEvaluations,
              activeEvaluations,
            );
            await new Promise((resolve) => setTimeout(resolve, 10));
            try {
              return await target.first(...args);
            } finally {
              activeEvaluations -= 1;
            }
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    return sql === resetQuery
      ? wrapEvaluationStatement(statement)
      : statement;
  };

  const results = await evaluateEmployees(
    { DB: db as any },
    ["emp-3", "emp-1", "emp-2"],
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );

  assert.deepEqual(
    results.map((result) => result.employee.id),
    ["emp-3", "emp-1", "emp-2"],
  );
  assert.ok(maximumActiveEvaluations > 1);
  assert.ok(maximumActiveEvaluations <= 4);
});

test("shared evaluation read cache reuses only batch-invariant D1 reads", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await createScheduleAssignment(d1.DB as any, {
    id: "batch-schedule-emp-1",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-02",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      timezone: "Asia/Damascus",
      workDays: [1, 2, 3, 4, 5, 6, 0],
      segments: [{ start: "09:00", end: "17:00", dayOffset: 0 }],
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار تحميل تعيينات المناوبات دفعة واحدة",
  });
  await seedDay(d1);
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-2','101','سارة','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  const counts = new Map<string, number>();
  const sharedQueries = [
    "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
    "SELECT * FROM timezone_history ORDER BY effective_from ASC",
    "SELECT value FROM settings WHERE key='holidayCountry' LIMIT 1",
  ];
  let scheduleBatchReads = 0;
  let individualScheduleReads = 0;
  db.prepare = (sql: string) => {
    if (sharedQueries.includes(sql)) {
      counts.set(sql, (counts.get(sql) || 0) + 1);
    }
    if (sql.includes("FROM schedule_assignments") && sql.includes("employee_id IN (")) {
      scheduleBatchReads += 1;
    }
    if (sql.includes("FROM schedule_assignments WHERE employee_id=?")) {
      individualScheduleReads += 1;
    }
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  await preloadEvaluationScheduleAssignments(
    { DB: db as any },
    ["emp-1", "emp-2"],
    readCache,
  );
  const options = {
    asOf: new Date("2026-03-02T20:00:00.000Z"),
    timezone: "Asia/Damascus",
    readCache,
  };
  const first = await evaluateEmployee(
    { DB: db as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    options,
  );
  const second = await evaluateEmployee(
    { DB: db as any },
    "emp-2",
    "2026-03-02",
    "2026-03-02",
    options,
  );

  assert.ok(first);
  assert.ok(second);
  assert.equal(
    first!.evaluations[0].evaluation.scheduleAssignmentId,
    "batch-schedule-emp-1",
  );
  assert.equal(
    second!.evaluations[0].evaluation.scheduleAssignmentId,
    "legacy:emp-2",
  );
  assert.notDeepEqual(
    second!.evaluations.map((entry) => entry.evaluation),
    first!.evaluations.map((entry) => entry.evaluation),
    "employee-specific evaluations must not be shared across employees",
  );
  for (const query of sharedQueries) {
    assert.equal(counts.get(query), 1, query);
  }
  assert.equal(
    scheduleBatchReads,
    1,
    "schedule assignments should be preloaded in one batch query",
  );
  assert.equal(
    individualScheduleReads,
    0,
    "employee evaluations should not issue per-employee schedule reads",
  );
});

test("notification batch preloads lifecycle history without cross-employee leakage", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(`
    INSERT INTO employees (
      id, job_number, name, status, schedule_type, work_start_time,
      work_end_time, work_days_json, grace_period_minutes
    ) VALUES (
      'emp-2', '101', 'سارة', 'active', 'ADMIN', '09:00',
      '17:00', '[0,1,2,3,4,5,6]', 10
    )
  `);
  await appendEmployeeLifecycleEvent(d1.DB as any, {
    employeeId: "emp-1",
    eventType: "SUSPEND",
    effectiveDate: "2026-03-03",
    reason: "اختبار عزل سجل الحالة الوظيفية",
    createdBy: "owner",
  });

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  let lifecycleBatchReads = 0;
  let individualLifecycleReads = 0;
  db.prepare = (sql: string) => {
    if (
      sql.includes("FROM employee_lifecycle_events") &&
      sql.includes("employee_id IN (")
    ) {
      lifecycleBatchReads += 1;
    }
    if (
      sql.includes("FROM employee_lifecycle_events WHERE employee_id=?")
    ) {
      individualLifecycleReads += 1;
    }
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  const env = { DB: db as any };
  await Promise.all([
    preloadEvaluationScheduleAssignments(env, ["emp-1", "emp-2"], readCache),
    preloadEvaluationLifecycleEvents(env, ["emp-1", "emp-2"], readCache),
  ]);
  const options = {
    asOf: new Date("2026-03-03T20:00:00.000Z"),
    timezone: "Asia/Damascus",
    readCache,
  };
  const suspended = await evaluateEmployee(
    env,
    "emp-1",
    "2026-03-03",
    "2026-03-03",
    options,
  );
  const unaffected = await evaluateEmployee(
    env,
    "emp-2",
    "2026-03-03",
    "2026-03-03",
    options,
  );

  assert.equal(
    suspended?.evaluations[0]?.evaluation.status,
    "INVALID",
    "the suspended employee must retain the effective lifecycle status",
  );
  assert.equal(
    unaffected?.evaluations[0]?.evaluation.status,
    "ABSENT",
    "one employee's lifecycle event must not affect another employee",
  );
  assert.equal(lifecycleBatchReads, 1);
  assert.equal(individualLifecycleReads, 0);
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

test("approved HR leave suppresses absence and stays effective after normal completion", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at) VALUES('annual-1','annual','إجازة سنوية','day',1,480,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('hr-leave-1','emp-1','annual-1','2026-03-03T06:00:00.000Z','2026-03-03T14:00:00.000Z',480,'إجازة معتمدة','approved','hr-leave-key-1',1,'owner','2026-03-01','2026-03-01')",
  );

  const approved = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-03",
    "2026-03-03",
    { asOf: new Date("2026-03-03T15:00:00.000Z") },
  );
  assert.equal(approved?.evaluations[0]?.evaluation.status, "LEAVE");

  await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-03T15:05:00.000Z"),
  );
  const completed = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-03",
    "2026-03-03",
    { asOf: new Date("2026-03-03T15:10:00.000Z") },
  );
  assert.equal(completed?.evaluations[0]?.evaluation.status, "LEAVE");
  const request = await d1.DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id='hr-leave-1'",
  ).first<any>();
  assert.equal(request.status, "returned");
  assert.ok(request.completed_at);
});

test("approved hourly HR leave reduces expected minutes and remains effective after completion", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at) VALUES('hourly-1','hourly','استئذان بالساعات','hour',1,0,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('hourly-leave-1','emp-1','hourly-1','2026-03-02T06:00:00.000Z','2026-03-02T09:00:00.000Z',180,'استئذان صباحي','approved','hourly-key-1',1,'owner','2026-03-01','2026-03-01')",
  );
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T09:00:00.000Z",
    source: "WEB",
    idempotencyKey: "hourly-checkin-01",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-02T14:00:00.000Z",
    source: "WEB",
    idempotencyKey: "hourly-checkout-01",
    timezone: "Asia/Damascus",
  });

  const beforeCompletion = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );
  const before = beforeCompletion!.evaluations[0].evaluation;
  assert.equal(before.status, "PRESENT");
  assert.equal(before.minutes.expected, 300);
  assert.equal(before.minutes.actual, 300);
  assert.equal(before.minutes.late, 0);

  await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-02T20:05:00.000Z"),
  );
  const afterCompletion = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:10:00.000Z") },
  );
  const after = afterCompletion!.evaluations[0].evaluation;
  assert.equal(after.status, "PRESENT");
  assert.equal(after.minutes.expected, 300);
  assert.equal(after.minutes.late, 0);
  const request = await d1.DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id='hourly-leave-1'",
  ).first<any>();
  assert.equal(request.status, "returned");
  assert.ok(request.completed_at);
});

test("approved hourly leave at shift end prevents a false early-leave deduction", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at) VALUES('hourly-2','hourly','استئذان بالساعات','hour',1,0,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('hourly-leave-2','emp-1','hourly-2','2026-03-02T11:00:00.000Z','2026-03-02T14:00:00.000Z',180,'استئذان مسائي','approved','hourly-key-2',1,'owner','2026-03-01','2026-03-01')",
  );
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "hourly-end-checkin-01",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-02T11:00:00.000Z",
    source: "WEB",
    idempotencyKey: "hourly-end-checkout-01",
    timezone: "Asia/Damascus",
  });

  const result = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );
  const evaluation = result!.evaluations[0].evaluation;
  assert.equal(evaluation.status, "PRESENT");
  assert.equal(evaluation.minutes.expected, 300);
  assert.equal(evaluation.minutes.actual, 300);
  assert.equal(evaluation.minutes.earlyLeave, 0);
});

test("legacy UTC day-boundary leave does not spill into the next local day", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at) VALUES('legacy-day-1','legacy-day','إجازة يومية','day',1,480,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01')",
  );
  d1.DB.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) VALUES('legacy-day-leave','emp-1','legacy-day-1','2026-03-03T00:00:00.000Z','2026-03-03T23:59:59.000Z',480,'إجازة يوم واحد','approved','legacy-day-key',1,'owner','2026-03-01','2026-03-01')",
  );

  const leaveDay = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-03",
    "2026-03-03",
    { asOf: new Date("2026-03-03T20:00:00.000Z") },
  );
  const followingDay = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-04",
    "2026-03-04",
    { asOf: new Date("2026-03-04T20:00:00.000Z") },
  );
  assert.equal(leaveDay?.evaluations[0]?.evaluation.status, "LEAVE");
  assert.equal(followingDay?.evaluations[0]?.evaluation.status, "ABSENT");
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
      rotation: { anchorDate: "2026-03-01", onDays: 1, offDays: 3, startTime: "08:00", shiftDurationMinutes: 2880, dailyAttendanceEnabled: false, dailyAttendanceTime: null, dailyAttendanceGraceMinutes: 0 },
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

test("shift report includes a multi-day shift that starts before the requested day", async () => {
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
      rotation: {
        anchorDate: "2026-03-01",
        onDays: 1,
        offDays: 3,
        startTime: "08:00",
        shiftDurationMinutes: 2880,
        dailyAttendanceEnabled: false,
        dailyAttendanceTime: null,
        dailyAttendanceGraceMinutes: 0,
      },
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
    idempotencyKey: "shift-range-checkin-01",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-03T05:00:00.000Z",
    source: "DEVICE",
    idempotencyKey: "shift-range-checkout-01",
    timezone: "Asia/Damascus",
  });
  const rows = await buildEmployeeShiftReport(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    new Date("2026-03-03T06:00:00.000Z"),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].scheduledStart, "2026-03-01T05:00:00.000Z");
  assert.equal(rows[0].scheduledEnd, "2026-03-03T05:00:00.000Z");
  assert.ok(rows[0].calendarDays.includes("2026-03-02"));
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

test("employee lifecycle changes attendance eligibility only on effective dates", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await appendEmployeeLifecycleEvent(d1.DB as any, {
    employeeId: "emp-1",
    eventType: "SUSPEND",
    effectiveDate: "2026-03-03",
    reason: "إيقاف مؤقت",
    createdBy: "owner",
  });
  await appendEmployeeLifecycleEvent(d1.DB as any, {
    employeeId: "emp-1",
    eventType: "RETURN",
    effectiveDate: "2026-03-04",
    reason: "عودة إلى العمل",
    createdBy: "owner",
  });

  const before = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );
  assert.equal(before?.evaluations[0]?.evaluation.status, "ABSENT");

  const suspended = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-03",
    "2026-03-03",
    { asOf: new Date("2026-03-03T20:00:00.000Z") },
  );
  assert.equal(suspended?.evaluations[0]?.evaluation.status, "INVALID");
  assert.ok(suspended?.evaluations[0]?.evaluation.exceptions.some((item) => item.code === "EMPLOYEE_NOT_ACTIVE"));
  assert.equal(suspended?.evaluations[0]?.evaluation.exceptions.some((item) => item.code === "ABSENT_NO_APPROVED_REASON"), false);

  const returned = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-04",
    "2026-03-04",
    { asOf: new Date("2026-03-04T20:00:00.000Z") },
  );
  assert.equal(returned?.evaluations[0]?.evaluation.status, "ABSENT");
});

test("daily activity never labels a schedule assignment as a paired shift id", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T06:00:00.000Z",
    source: "WEB",
    idempotencyKey: "activity-assignment-001",
    timezone: "Asia/Damascus",
    scheduleAssignmentId: "assignment-A1",
  });
  const rows = await buildActivityReport({ DB: d1.DB as any }, "2026-03-02");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].shiftId, null);
  assert.equal(rows[0].scheduleAssignmentId, "assignment-A1");
});

test("shift report preserves paid and unpaid break accounting separately", () => {
  const [row] = buildShiftReport([{
    shiftId: "shift-1",
    employeeId: "emp-1",
    scheduleAssignmentId: "schedule-1",
    scheduledStart: "2026-03-02T06:00:00.000Z",
    scheduledEnd: "2026-03-02T14:00:00.000Z",
    actualStart: "2026-03-02T06:00:00.000Z",
    actualEnd: "2026-03-02T14:00:00.000Z",
    status: "COMPLETE",
    breakMinutes: 45,
    paidBreakMinutes: 30,
    unpaidBreakMinutes: 15,
    workedMinutes: 465,
    calendarDays: ["2026-03-02"],
    spansDays: 1,
    exceptions: [],
  }]);
  assert.equal(row.breakMinutes, 45);
  assert.equal(row.paidBreakMinutes, 30);
  assert.equal(row.unpaidBreakMinutes, 15);
  assert.equal(row.workedMinutes, 465);
});

test("daily status preloads full employee rows once for the default roster and retains REST rows", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "UPDATE employees SET work_days_json='[6]' WHERE id='emp-1'",
  );
  d1.DB.exec(
    `
      INSERT INTO employees (
        id, job_number, name, status, schedule_type,
        work_start_time, work_end_time, work_days_json, grace_period_minutes
      )
      VALUES
        ('emp-2', '101', 'ليلى', 'active', 'ADMIN', '09:00', '17:00', '[6]', 10),
        ('emp-3', '102', 'سارة', 'active', 'ADMIN', '09:00', '17:00', '[6]', 10)
    `,
  );

  let fullEmployeeListQueries = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (
      /schedule_type AS scheduleType/i.test(sql) &&
      /FROM employees/i.test(sql)
    ) {
      fullEmployeeListQueries += 1;
    }
    return originalPrepare(sql);
  };

  const rows = await buildDayStatus(
    { DB: db as any },
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );

  assert.deepEqual(
    rows.map((row) => row.employeeId),
    ["emp-1", "emp-3", "emp-2"],
  );
  assert.ok(rows.every((row) => row.status === "REST" && !row.scheduled));
  assert.equal(fullEmployeeListQueries, 1);
});

test("daily status evaluates requested employees with bounded concurrency and no duplicate employee lookup", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    `
      INSERT INTO employees (
        id, job_number, name, status, schedule_type,
        work_start_time, work_end_time, work_days_json, grace_period_minutes
      )
      VALUES
        ('emp-2', '101', 'ليلى', 'active', 'ADMIN', '09:00', '17:00', '[0,1,2,3,4,5,6]', 10),
        ('emp-3', '102', 'سارة', 'active', 'ADMIN', '09:00', '17:00', '[0,1,2,3,4,5,6]', 10)
    `,
  );

  let activeEvaluations = 0;
  let maximumActiveEvaluations = 0;
  let employeeProfileReads = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  const resetQuery = "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1";
  const wrapStatement = (statement: any, trackEvaluationStart: boolean): any =>
    new Proxy(statement, {
      get(target, property) {
        if (property === "bind") {
          return (...params: unknown[]) =>
            wrapStatement(target.bind(...params), trackEvaluationStart);
        }
        if (property === "first" && trackEvaluationStart) {
          return async (...args: unknown[]) => {
            activeEvaluations += 1;
            maximumActiveEvaluations = Math.max(
              maximumActiveEvaluations,
              activeEvaluations,
            );
            await new Promise((resolve) => setTimeout(resolve, 10));
            try {
              return await target.first(...args);
            } finally {
              activeEvaluations -= 1;
            }
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  db.prepare = (sql: string) => {
    if (/schedule_type AS scheduleType/i.test(sql) && /FROM employees\s+WHERE id=\? LIMIT 1/i.test(sql)) {
      employeeProfileReads += 1;
    }
    return wrapStatement(originalPrepare(sql), sql === resetQuery);
  };

  const rows = await buildDayStatus(
    { DB: db as any },
    "2026-03-02",
    {
      employeeIds: ["emp-3", "emp-1", "emp-2"],
      asOf: new Date("2026-03-02T20:00:00.000Z"),
    },
  );

  assert.deepEqual(
    rows.map((row) => row.employeeId),
    ["emp-1", "emp-3", "emp-2"],
  );
  assert.ok(maximumActiveEvaluations > 1);
  assert.ok(maximumActiveEvaluations <= 4);
  assert.equal(employeeProfileReads, 3);
});


test("notification batch employee profile preload replaces per-employee profile reads", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(`
    INSERT INTO employees (
      id,job_number,name,status,schedule_type,work_start_time,work_end_time,
      work_days_json,grace_period_minutes
    ) VALUES (
      'emp-2','101','سارة','active','ADMIN','09:00','17:00',
      '[0,1,2,3,4,5,6]',10
    );
  `);

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  let employeeProfileReads = 0;
  db.prepare = (sql: string) => {
    if (/schedule_type AS scheduleType/i.test(sql) && /FROM employees/i.test(sql)) {
      employeeProfileReads += 1;
    }
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  await preloadEvaluationEmployeeRows(
    { DB: db },
    ["emp-1", "emp-2", "emp-1"],
    readCache,
  );

  assert.equal(employeeProfileReads, 1);
  assert.equal(readCache.employeeRowsById?.size, 2);
  assert.equal(readCache.employeeRowsById?.get("emp-1")?.name, "أحمد");
  assert.equal(readCache.employeeRowsById?.get("emp-2")?.name, "سارة");

  const options = {
    asOf: new Date("2026-03-02T20:00:00.000Z"),
    timezone: "Asia/Damascus",
    readCache,
  };
  const [first, second] = await Promise.all([
    evaluateEmployee({ DB: db }, "emp-1", "2026-03-02", "2026-03-02", options),
    evaluateEmployee({ DB: db }, "emp-2", "2026-03-02", "2026-03-02", options),
  ]);
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.employee.name, "أحمد");
  assert.equal(second.employee.name, "سارة");
  assert.equal(employeeProfileReads, 1);
});

test("employees with the same organizational scope share one in-flight policy history read", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(`
    UPDATE employees
       SET organization_id='org-shared',branch_id='branch-shared',
           department_id='dept-shared'
     WHERE id='emp-1';
    INSERT INTO employees (
      id,job_number,name,status,schedule_type,work_start_time,work_end_time,
      work_days_json,grace_period_minutes,organization_id,branch_id,department_id
    ) VALUES (
      'emp-2','101','سارة','active','ADMIN','09:00','17:00',
      '[0,1,2,3,4,5,6]',10,'org-shared','branch-shared','dept-shared'
    );
    CREATE TABLE enterprise_policies (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      department_id TEXT,
      version TEXT NOT NULL,
      policy_json TEXT NOT NULL,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO enterprise_policies (
      id,organization_id,branch_id,department_id,version,policy_json,
      effective_from,effective_to,active,created_by,created_at,updated_at
    ) VALUES (
      'shared-scope-policy','org-shared','branch-shared','dept-shared',
      'shared-v1', '{"graceMinutes":25}',
      '2026-01-01',NULL,1,'test','2026-01-01','2026-01-01'
    );
  `);

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  let policyQueries = 0;
  db.prepare = (sql: string) => {
    if (/FROM enterprise_policies/i.test(sql)) policyQueries += 1;
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  const options = {
    asOf: new Date("2026-03-02T20:00:00.000Z"),
    timezone: "Asia/Damascus",
    readCache,
  };
  const [first, second] = await Promise.all([
    evaluateEmployee({ DB: db }, "emp-1", "2026-03-02", "2026-03-02", options),
    evaluateEmployee({ DB: db }, "emp-2", "2026-03-02", "2026-03-02", options),
  ]);

  assert.ok(first);
  assert.ok(second);
  assert.equal(first.evaluations.length, 1);
  assert.equal(second.evaluations.length, 1);
  assert.equal(policyQueries, 1);
  assert.equal(readCache.policiesByScope.size, 1);
});

test("daily status applies the employee's department policy from the preloaded scope", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(
    "UPDATE employees SET organization_id='org-1',branch_id='branch-1',department_id='dept-1' WHERE id='emp-1'",
  );
  d1.DB.exec(`CREATE TABLE enterprise_policies (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    branch_id TEXT,
    department_id TEXT,
    version TEXT NOT NULL,
    policy_json TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const departmentPolicy = {
    ...DEFAULT_POLICY,
    version: "dept-grace-30",
    graceMinutes: 30,
  };
  await d1.DB.prepare(
    "INSERT INTO enterprise_policies(id,organization_id,branch_id,department_id,version,policy_json,effective_from,effective_to,active,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,NULL,1,?,?,?)",
  ).bind(
    "dept-policy-1",
    "org-1",
    "branch-1",
    "dept-1",
    departmentPolicy.version,
    JSON.stringify(departmentPolicy),
    "2026-01-01",
    "owner",
    "2026-01-01T00:00:00.000Z",
    "2026-01-01T00:00:00.000Z",
  ).run();

  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_IN",
    occurredAt: "2026-03-02T06:20:00.000Z",
    source: "WEB",
    idempotencyKey: "dept-policy-checkin-001",
    timezone: "Asia/Damascus",
  });
  await ingestTimeEvent(d1.DB as any, {
    employeeId: "emp-1",
    type: "CHECK_OUT",
    occurredAt: "2026-03-02T14:00:00.000Z",
    source: "WEB",
    idempotencyKey: "dept-policy-checkout-001",
    timezone: "Asia/Damascus",
  });

  let policyQueries = 0;
  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (/FROM enterprise_policies/i.test(sql)) policyQueries += 1;
    return originalPrepare(sql);
  };

  const rows = await buildDayStatus(
    { DB: db as any },
    "2026-03-02",
    {
      employeeIds: ["emp-1"],
      asOf: new Date("2026-03-02T20:00:00.000Z"),
    },
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "PRESENT");
  assert.equal(policyQueries, 1);
});

test("employee evaluation resolves timezone change IDs from one effective-history snapshot", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await seedDay(d1);
  await appendTimeZoneChange(d1.DB as any, {
    id: "timezone-effective",
    timezone: "Europe/Istanbul",
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    reason: "اختبار تاريخ المنطقة الزمنية",
    changedBy: "test",
  });

  const statements: string[] = [];
  const originalPrepare = d1.DB.prepare.bind(d1.DB);
  const DB = {
    prepare(sql: string) {
      statements.push(sql);
      return originalPrepare(sql);
    },
  };

  const evaluate = () => evaluateEmployee(
    { DB: DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );

  const active = await evaluate();
  assert.ok(active);
  assert.equal(
    active!.evaluations[0].evaluation.provenance.timezoneChangeId,
    "timezone-effective",
  );
  assert.equal(
    statements.filter((sql) => /FROM timezone_history/i.test(sql)).length,
    1,
  );
  assert.equal(
    statements.some((sql) => /SELECT id,timezone FROM timezone_history/i.test(sql)),
    false,
  );

  d1.DB.exec(
    "UPDATE timezone_history SET effective_to='2026-03-02T05:30:00.000Z' WHERE id='timezone-effective'",
  );
  statements.length = 0;

  const expired = await evaluate();
  assert.ok(expired);
  assert.equal(expired!.evaluations[0].evaluation.provenance.timezoneChangeId, null);
  assert.equal(
    statements.filter((sql) => /FROM timezone_history/i.test(sql)).length,
    1,
  );
});


test("notification batch event preload preserves exact employee windows and correction history", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(`
    INSERT INTO employees (
      id, job_number, name, status, schedule_type, work_start_time,
      work_end_time, work_days_json, grace_period_minutes
    ) VALUES (
      'emp-2', '101', 'سارة', 'active', 'ADMIN', '09:00',
      '17:00', '[0,1,2,3,4,5,6]', 10
    )
  `);
  await createScheduleAssignment(d1.DB as any, {
    id: "batch-offset-emp2",
    employeeId: "emp-2",
    effectiveFrom: "2026-03-02",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [{ start: "09:00", end: "17:00", dayOffset: 2 }],
      graceMinutes: 10,
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار حد نافذة الدفعة",
  });

  const insertEvent = async (
    employeeId: string,
    occurredAt: string,
    idempotencyKey: string,
  ) => {
    const result = await ingestTimeEvent(d1.DB as any, {
      employeeId,
      type: "CHECK_IN",
      occurredAt,
      source: "WEB",
      idempotencyKey,
      timezone: "Asia/Damascus",
    });
    if (!("event" in result)) {
      throw new Error("Unable to seed attendance event for batch test");
    }
    return result.event;
  };

  const inWindowThenAmendedOut = await insertEvent(
    "emp-1",
    "2026-03-02T06:00:00.000Z",
    "batch-event-in-then-out",
  );
  const outOfWindowThenAmendedIn = await insertEvent(
    "emp-1",
    "2026-03-10T06:10:00.000Z",
    "batch-event-out-then-in",
  );
  const alwaysOutOfWindow = await insertEvent(
    "emp-1",
    "2026-03-06T07:00:00.000Z",
    "batch-event-outside-only",
  );
  await insertEvent(
    "emp-2",
    "2026-03-02T06:05:00.000Z",
    "batch-event-second-employee",
  );

  const addAmendment = async (
    eventId: string,
    correctionId: string,
    occurredAt: string,
  ) => {
    const result = await appendCorrection(d1.DB as any, {
      correctionId,
      eventId,
      action: "AMEND",
      reason: "اختبار حدود نافذة تجميع الأحداث",
      actorId: "owner-1",
      actorName: "Owner",
      replacement: { occurredAt },
      createdAt: "2026-03-02T18:00:00.000Z",
    });
    assert.ok("correction" in result);
  };

  await addAmendment(
    inWindowThenAmendedOut.eventId,
    "batch-correction-in-then-out",
    "2026-03-10T06:00:00.000Z",
  );
  await addAmendment(
    outOfWindowThenAmendedIn.eventId,
    "batch-correction-out-then-in",
    "2026-03-02T06:30:00.000Z",
  );
  await addAmendment(
    alwaysOutOfWindow.eventId,
    "batch-correction-outside-only",
    "2026-03-06T08:00:00.000Z",
  );

  const env = { DB: d1.DB as any };
  const asOf = new Date("2026-03-02T20:00:00.000Z");
  const baselineFirst = await evaluateEmployee(
    env,
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf, timezone: "Asia/Damascus" },
  );
  const baselineSecond = await evaluateEmployee(
    env,
    "emp-2",
    "2026-03-02",
    "2026-03-02",
    { asOf, timezone: "Asia/Damascus" },
  );
  assert.ok(baselineFirst);
  assert.ok(baselineSecond);

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  let batchedEventReads = 0;
  let batchedCorrectionReads = 0;
  let individualEventReads = 0;
  let individualCorrectionReads = 0;
  db.prepare = (sql: string) => {
    if (/FROM raw_time_events e/i.test(sql)) {
      if (/employee_id IN \(/i.test(sql)) batchedEventReads += 1;
      if (/employee_id=\?/i.test(sql)) individualEventReads += 1;
    }
    if (/FROM event_corrections c JOIN raw_time_events e/i.test(sql)) {
      if (/e\.employee_id IN \(/i.test(sql)) batchedCorrectionReads += 1;
      if (/e\.employee_id=\?/i.test(sql)) individualCorrectionReads += 1;
    }
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  await preloadEvaluationScheduleAssignments(
    env,
    ["emp-1", "emp-2"],
    readCache,
  );
  await Promise.all([
    preloadEvaluationLifecycleEvents(env, ["emp-1", "emp-2"], readCache),
    preloadEvaluationTimeEvents(
      env,
      ["emp-1", "emp-2"],
      "2026-03-02",
      "2026-03-02",
      "Asia/Damascus",
      readCache,
    ),
  ]);

  const cachedFirst = await evaluateEmployee(
    env,
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf, timezone: "Asia/Damascus", readCache },
  );
  const cachedSecond = await evaluateEmployee(
    env,
    "emp-2",
    "2026-03-02",
    "2026-03-02",
    { asOf, timezone: "Asia/Damascus", readCache },
  );

  assert.ok(cachedFirst);
  assert.ok(cachedSecond);
  assert.deepEqual(cachedFirst.events, baselineFirst.events);
  assert.deepEqual(cachedFirst.evaluations, baselineFirst.evaluations);
  assert.deepEqual(cachedSecond.events, baselineSecond.events);
  assert.deepEqual(cachedSecond.evaluations, baselineSecond.evaluations);
  assert.ok(
    cachedFirst.events.some(
      (event) => event.eventId === inWindowThenAmendedOut.eventId,
    ),
    "an event originally inside the exact window remains eligible",
  );
  assert.ok(
    cachedFirst.events.some(
      (event) => event.eventId === outOfWindowThenAmendedIn.eventId,
    ),
    "an event amended into the exact window remains eligible",
  );
  assert.equal(
    cachedFirst.events.some(
      (event) => event.eventId === alwaysOutOfWindow.eventId,
    ),
    false,
    [
      "an event amended within the batch window but outside the employee",
      "window is excluded",
    ].join(" "),
  );
  assert.equal(batchedEventReads, 1);
  assert.equal(batchedCorrectionReads, 1);
  assert.equal(individualEventReads, 0);
  assert.equal(individualCorrectionReads, 0);
});


test("notification batch leave preload preserves employee windows and leave semantics", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  d1.DB.exec(`
    INSERT INTO employees (
      id, job_number, name, status, schedule_type, work_start_time,
      work_end_time, work_days_json, grace_period_minutes
    ) VALUES (
      'emp-2', '101', 'سارة', 'active', 'ADMIN', '09:00',
      '17:00', '[0,1,2,3,4,5,6]', 10
    );
    INSERT INTO requests (
      id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date
    ) VALUES (
      'batch-legacy-day','emp-1','أحمد','100','leave','approved',
      '2026-03-01T10:00:00.000Z','2026-03-02','2026-03-02'
    );
    INSERT INTO requests (
      id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date
    ) VALUES (
      'batch-legacy-hour','emp-1','أحمد','100','permission','approved',
      '2026-03-01T10:00:00.000Z','2026-03-02','2026-03-02'
    );
    INSERT INTO request_time_intervals (
      id,request_id,employee_id,start_at,end_at,timezone,created_at
    ) VALUES (
      'batch-legacy-hour-interval','batch-legacy-hour','emp-1',
      '2026-03-02T07:00:00.000Z','2026-03-02T08:00:00.000Z',
      'Asia/Damascus','2026-03-01T10:00:00.000Z'
    );
    INSERT INTO hr_leave_types (
      id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,
      scope_type,effective_from,active,created_by,created_at,updated_at
    ) VALUES
      ('batch-day-type','batch-day','إجازة يومية','day',1,480,1,
       'organization','2026-01-01',1,'system','2026-01-01','2026-01-01'),
      ('batch-hour-type','batch-hour','استئذان بالساعات','hour',1,0,1,
       'organization','2026-01-01',1,'system','2026-01-01','2026-01-01');
    INSERT INTO hr_leave_requests (
      id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,
      status,idempotency_key,version,created_by,created_at,updated_at
    ) VALUES
      ('batch-hr-day','emp-2','batch-day-type',
       '2026-03-02T00:00:00.000Z','2026-03-03T23:59:59.000Z',
       960,'إجازة يومية','approved','batch-hr-day-key',1,'owner','2026-03-01','2026-03-01'),
      ('batch-hr-hour','emp-2','batch-hour-type',
       '2026-03-05T06:00:00.000Z','2026-03-05T07:00:00.000Z',
       60,'استئذان بالساعات','approved','batch-hr-hour-key',1,'owner','2026-03-01','2026-03-01');
  `);
  await createScheduleAssignment(d1.DB as any, {
    id: "batch-leave-offset-emp2",
    employeeId: "emp-2",
    effectiveFrom: "2026-03-02",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [{ start: "09:00", end: "17:00", dayOffset: 2 }],
      graceMinutes: 10,
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار حدود نافذة الإجازات",
  });

  const env = { DB: d1.DB as any };
  const asOf = new Date("2026-03-03T20:00:00.000Z");
  const baselineFirst = await evaluateEmployee(
    env,
    "emp-1",
    "2026-03-02",
    "2026-03-03",
    { asOf, timezone: "Asia/Damascus" },
  );
  const baselineSecond = await evaluateEmployee(
    env,
    "emp-2",
    "2026-03-02",
    "2026-03-03",
    { asOf, timezone: "Asia/Damascus" },
  );
  assert.ok(baselineFirst);
  assert.ok(baselineSecond);

  const db = d1.DB as any;
  const originalPrepare = db.prepare.bind(db);
  let batchDailyLegacyReads = 0;
  let batchDailyHrReads = 0;
  let batchHourlyLegacyReads = 0;
  let batchHourlyHrReads = 0;
  let individualLeaveReads = 0;
  db.prepare = (sql: string) => {
    if (/FROM requests r/i.test(sql) && /r\.type='leave'/i.test(sql)) {
      if (/r\.employee_id IN \(/i.test(sql)) batchDailyLegacyReads += 1;
      if (/r\.employee_id=\?/i.test(sql)) individualLeaveReads += 1;
    }
    if (/FROM hr_leave_requests r/i.test(sql) && /t\.unit='day'/i.test(sql)) {
      if (/r\.employee_id IN \(/i.test(sql)) batchDailyHrReads += 1;
      if (/r\.employee_id=\?/i.test(sql)) individualLeaveReads += 1;
    }
    if (/FROM request_time_intervals interval/i.test(sql)) {
      if (/request\.employee_id IN \(/i.test(sql)) batchHourlyLegacyReads += 1;
      if (/request\.employee_id=\?/i.test(sql)) individualLeaveReads += 1;
    }
    if (/FROM hr_leave_requests r/i.test(sql) && /t\.unit='hour'/i.test(sql)) {
      if (/r\.employee_id IN \(/i.test(sql)) batchHourlyHrReads += 1;
      if (/r\.employee_id=\?/i.test(sql)) individualLeaveReads += 1;
    }
    return originalPrepare(sql);
  };

  const readCache = createEvaluationReadCache();
  await preloadEvaluationScheduleAssignments(env, ["emp-1", "emp-2"], readCache);
  await preloadEvaluationLeaveData(
    env,
    ["emp-1", "emp-2"],
    "2026-03-02",
    "2026-03-03",
    "Asia/Damascus",
    readCache,
  );
  const cachedFirst = await evaluateEmployee(
    env,
    "emp-1",
    "2026-03-02",
    "2026-03-03",
    { asOf, timezone: "Asia/Damascus", readCache },
  );
  const cachedSecond = await evaluateEmployee(
    env,
    "emp-2",
    "2026-03-02",
    "2026-03-03",
    { asOf, timezone: "Asia/Damascus", readCache },
  );

  assert.ok(cachedFirst);
  assert.ok(cachedSecond);
  assert.deepEqual(cachedFirst.approvedLeaveIntervals, baselineFirst.approvedLeaveIntervals);
  assert.deepEqual(cachedSecond.approvedLeaveIntervals, baselineSecond.approvedLeaveIntervals);
  assert.deepEqual(cachedFirst.evaluations, baselineFirst.evaluations);
  assert.deepEqual(cachedSecond.evaluations, baselineSecond.evaluations);
  assert.ok(cachedFirst.approvedLeaveIntervals.some(
    (interval) => interval.requestId === "batch-legacy-hour",
  ));
  assert.ok(cachedSecond.approvedLeaveIntervals.some(
    (interval) => interval.requestId === "batch-hr-hour",
  ));
  assert.equal(cachedFirst.approvedLeaveIntervals.some(
    (interval) => interval.requestId === "batch-hr-hour",
  ), false, "employee 1 must not receive employee 2 leave intervals");
  assert.equal(batchDailyLegacyReads, 1);
  assert.equal(batchDailyHrReads, 1);
  assert.equal(batchHourlyLegacyReads, 1);
  assert.equal(batchHourlyHrReads, 1);
  assert.equal(individualLeaveReads, 0);
});

test("split-shift day status evaluates each segment independently and aggregates worked time", async () => {
  const d1 = createTestDb();
  seedEmployee(d1);
  await createScheduleAssignment(d1.DB as any, {
    id: "split-A1",
    employeeId: "emp-1",
    effectiveFrom: "2026-03-02",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [
        { start: "08:00", end: "12:00" },
        { start: "14:00", end: "18:00" },
      ],
      graceMinutes: 10,
    },
    policyVersion: "p1",
    createdBy: "owner",
    reason: "اختبار مناوبة متعددة المقاطع",
  });

  for (const [type, occurredAt, idempotencyKey] of [
    ["CHECK_IN", "2026-03-02T05:05:00.000Z", "split-am-in"],
    ["CHECK_OUT", "2026-03-02T09:00:00.000Z", "split-am-out"],
    ["CHECK_IN", "2026-03-02T11:00:00.000Z", "split-pm-in"],
    ["CHECK_OUT", "2026-03-02T15:25:00.000Z", "split-pm-out"],
  ] as const) {
    await ingestTimeEvent(d1.DB as any, {
      employeeId: "emp-1",
      type,
      occurredAt,
      source: "DEVICE",
      idempotencyKey,
      timezone: "Asia/Damascus",
    });
  }

  const result = await evaluateEmployee(
    { DB: d1.DB as any },
    "emp-1",
    "2026-03-02",
    "2026-03-02",
    { asOf: new Date("2026-03-02T20:00:00.000Z") },
  );
  assert.ok(result);
  assert.equal(result!.evaluations.length, 2);
  assert.deepEqual(
    result!.evaluations.map((item) => item.evaluation.scheduleAssignmentId),
    ["split-A1", "split-A1"],
  );
  assert.deepEqual(
    result!.evaluations.map((item) => item.evaluation.status),
    ["PRESENT", "PRESENT"],
  );

  const day = await buildDayStatus(
    { DB: d1.DB as any },
    "2026-03-02",
    {
      employeeIds: ["emp-1"],
      asOf: new Date("2026-03-02T20:00:00.000Z"),
    },
  );
  assert.equal(day.length, 1);
  assert.equal(day[0].actualStart, "2026-03-02T05:05:00.000Z");
  assert.equal(day[0].actualEnd, "2026-03-02T15:25:00.000Z");
  assert.equal(day[0].scheduledStart, "2026-03-02T05:00:00.000Z");
  assert.equal(day[0].scheduledEnd, "2026-03-02T15:00:00.000Z");
  assert.equal(day[0].minutes.scheduled, 480);
  assert.equal(day[0].minutes.actual, 500);
  assert.equal(day[0].minutes.overtime, 10);
  assert.equal(day[0].shiftIds.length, 2);
});
