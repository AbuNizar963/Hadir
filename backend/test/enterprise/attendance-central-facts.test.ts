import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
  appendCorrection,
  ingestTimeEvent,
} from "../../src/enterprise/repository";
import { materializeDay } from "../../src/professional-attendance-fact-builder";
import {
  handleDailyStatus,
  reconstructEmployeeIdentityOnDay,
} from "../../src/attendance-engine";
import { handleProfessionalAttendanceReport } from "../../src/professional-attendance-report-api";
import { handleAttendanceCenter } from "../../src/attendance-center-api";
import {
  enqueueMissingAttendanceFactRebuilds,
  getAttendanceDerivativeRebuildStatus,
  listCentralAttendanceFactsForEmployee,
  listCentralAttendanceFactsForManagement,
  processAttendanceDerivativeRebuildQueue,
  ingestAttendanceEventThroughCentralEngine,
  RAW_TIME_EVENT_SELECT,
  rawTimeEventFromRow,
} from "../../src/attendance-engine-central";

test("daily attendance and report detail endpoints enforce persisted organization, branch, and department scope", async () => {
  const { DB, d1 } = createTestDb();
  d1.db.exec(`
    INSERT INTO admin_accounts
      (id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
    VALUES
      ('scope-manager','scope-manager','hash','Scoped manager','manager',1,'org-a','branch-a','dept-a','2026-01-01T00:00:00.000Z'),
      ('scope-unassigned','scope-unassigned','hash','Unassigned manager','supervisor',1,NULL,NULL,NULL,'2026-01-01T00:00:00.000Z');
    INSERT INTO employees
      (id,job_number,name,status,location_id,organization_id,branch_id,department_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
    VALUES
      ('scope-employee-a','scope-a','Employee A','active','main','org-a','branch-a','dept-a','ADMIN','08:00','17:00','[0,1,2,3,4,5,6]','2026-01-01T00:00:00.000Z'),
      ('scope-employee-org-b','scope-b','Employee B','active','main','org-b','branch-a','dept-a','ADMIN','08:00','17:00','[0,1,2,3,4,5,6]','2026-01-01T00:00:00.000Z'),
      ('scope-employee-branch-b','scope-c','Employee C','active','main','org-a','branch-b','dept-a','ADMIN','08:00','17:00','[0,1,2,3,4,5,6]','2026-01-01T00:00:00.000Z'),
      ('scope-employee-dept-b','scope-d','Employee D','active','main','org-a','branch-a','dept-b','ADMIN','08:00','17:00','[0,1,2,3,4,5,6]','2026-01-01T00:00:00.000Z');
  `);

  const manager = { id: "scope-manager", role: "manager" };
  const daily = await handleDailyStatus(
    new Request("https://internal/api/manager/daily-status?date=2026-12-10"),
    { DB: DB as any },
    manager,
    false,
    "Asia/Damascus",
    new Date("2026-12-10T12:00:00.000Z"),
  );
  assert.equal(daily.status, 200);
  const payload = (await daily.json()) as {
    employees: Array<{ employeeId: string }>;
  };
  assert.deepEqual(
    payload.employees.map((row) => row.employeeId),
    ["scope-employee-a"],
  );

  const unassigned = await handleDailyStatus(
    new Request("https://internal/api/manager/daily-status?date=2026-12-10"),
    { DB: DB as any },
    { id: "scope-unassigned", role: "supervisor" },
    false,
    "Asia/Damascus",
    new Date("2026-12-10T12:00:00.000Z"),
  );
  assert.equal(unassigned.status, 200);
  const unassignedPayload = (await unassigned.json()) as { employees: unknown[] };
  assert.deepEqual(unassignedPayload.employees, []);

  const reportDetail = await handleProfessionalAttendanceReport(
    new Request(
      "https://internal/api/professional-attendance-report?from=2026-12-10&to=2026-12-10&employeeId=scope-employee-org-b&drilldown=1",
    ),
    { DB: DB as any },
    manager,
  );
  assert.equal(reportDetail.status, 404);

  const centerDetail = await handleAttendanceCenter(
    new Request(
      "https://internal/api/attendance-center?date=2026-12-10&from=2026-12-10&to=2026-12-10&employeeId=scope-employee-branch-b&drilldown=1",
    ),
    { DB: DB as any },
    manager,
  );
  assert.equal(centerDetail.status, 404);
});

test("historical identity quality requires complete from/to evidence for each field", () => {
  const employee = {
    id: "identity-quality-employee",
    name: "Current Name",
    jobNumber: "200",
    phone: "0999999999",
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-05",
      createdAt: "2026-03-05T08:00:00.000Z",
      dataJson: JSON.stringify({
        identityChanges: {
          name: { from: "Previous Name", to: "Current Name" },
          job_number: { to: "200" },
          phone: { from: "0988888888", to: "0999999999" },
        },
      }),
    },
  ];

  const historical = reconstructEmployeeIdentityOnDay(
    employee,
    events,
    "2026-03-02",
    "2026-03-20",
  );

  assert.equal(historical.name, "Previous Name");
  assert.equal(historical.nameHistoryQuality, "lifecycle-reconstructed");
  assert.equal(historical.jobNumber, "200");
  assert.equal(historical.jobNumberHistoryQuality, "unverified");
  assert.equal(historical.phone, "0988888888");
  assert.equal(historical.phoneHistoryQuality, "lifecycle-reconstructed");
});

test("mixed complete and partial future identity events remain unverified per field", () => {
  const employee = {
    id: "identity-mixed-evidence",
    name: "Latest Name",
    jobNumber: "300",
    phone: "0977777777",
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-05",
      createdAt: "2026-03-05T08:00:00.000Z",
      dataJson: JSON.stringify({
        identityChanges: {
          name: { from: "Previous Name", to: "Middle Name" },
          job_number: { from: "100", to: "200" },
          phone: { from: "0988888888", to: "0999999999" },
        },
      }),
    },
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-12",
      createdAt: "2026-03-12T08:00:00.000Z",
      dataJson: JSON.stringify({
        identityChanges: {
          name: { to: "Latest Name" },
          job_number: { from: "200", to: "300" },
          phone: { from: "0999999999" },
        },
      }),
    },
  ];

  const historical = reconstructEmployeeIdentityOnDay(
    employee,
    events,
    "2026-03-10",
    "2026-03-20",
  );

  assert.equal(historical.name, "");
  assert.equal(historical.nameHistoryQuality, "unverified");
  assert.equal(historical.jobNumber, "200");
  assert.equal(historical.jobNumberHistoryQuality, "lifecycle-reconstructed");
  assert.equal(historical.phone, "");
  assert.equal(historical.phoneHistoryQuality, "unverified");
});

test("malformed future transfer payload does not certify historical identity", () => {
  const employee = {
    id: "identity-malformed-future",
    name: "Current Name",
    jobNumber: "200",
    phone: "0999999999",
  };
  const historical = reconstructEmployeeIdentityOnDay(
    employee,
    [{
      eventType: "TRANSFER",
      effectiveDate: "2026-03-12",
      dataJson: "{malformed",
    }],
    "2026-03-10",
    "2026-03-20",
  );

  assert.equal(historical.name, "Current Name");
  assert.equal(historical.nameHistoryQuality, "unverified");
  assert.equal(historical.jobNumber, "200");
  assert.equal(historical.jobNumberHistoryQuality, "unverified");
  assert.equal(historical.phone, "0999999999");
  assert.equal(historical.phoneHistoryQuality, "unverified");
});

test("raw event projection maps only required fields and uses the primary-key index", async () => {
  const { DB, d1 } = createTestDb();
  const occurredAt = "2026-12-10T06:00:00.000Z";
  const receivedAt = "2026-12-10T06:00:01.000Z";
  const createdAt = "2026-12-10T06:00:01.000Z";

  d1.db.prepare(
    `INSERT INTO raw_time_events
      (event_id,employee_id,event_type,occurred_at,server_received_at,timezone,source,provenance_json,idempotency_key,schedule_assignment_id,policy_version,engine_version,sequence,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "event-projection-1",
    "emp-projection-1",
    "CHECK_IN",
    occurredAt,
    receivedAt,
    "Asia/Damascus",
    "WEB",
    '{"device":"synthetic"}',
    "event-projection-key-1",
    null,
    "test-policy",
    "test-engine",
    7,
    createdAt,
  );

  const row = await DB.prepare(RAW_TIME_EVENT_SELECT)
    .bind("event-projection-1")
    .first<any>();
  assert.ok(row);
  assert.deepEqual(rawTimeEventFromRow(row), {
    eventId: "event-projection-1",
    employeeId: "emp-projection-1",
    type: "CHECK_IN",
    occurredAt,
    serverReceivedAt: receivedAt,
    timezone: "Asia/Damascus",
    source: "WEB",
    provenance: {},
    idempotencyKey: "event-projection-key-1",
    scheduleAssignmentId: null,
    policyVersion: "test-policy",
    engineVersion: "test-engine",
    sequence: 7,
    createdAt,
  });

  const plan = await DB.prepare(
    `EXPLAIN QUERY PLAN ${RAW_TIME_EVENT_SELECT}`,
  )
    .bind("event-projection-1")
    .all<any>();
  const planText = (plan.results || [])
    .map((item) => String(item.detail || ""))
    .join(" ");
  assert.ok(planText.includes("sqlite_autoindex_raw_time_events_1"), planText);
  assert.ok(!planText.includes("SCAN raw_time_events"), planText);
});

function insertFact(d1: ReturnType<typeof createTestDb>["d1"], day: string, employeeId: string, status = "PRESENT") {
  d1.db.prepare(
    `INSERT INTO attendance_reporting_facts (
      attendance_day,employee_id,job_number,employee_name,status,schedule_type,
      check_in_at,worked_minutes,late_minutes,early_leave_minutes,overtime_minutes,
      calculation_source,calculation_version,timezone,computed_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    day,
    employeeId,
    employeeId === "emp-1" ? "100" : "200",
    employeeId === "emp-1" ? "أحمد" : "سارة",
    status,
    "ADMIN",
    status === "ABSENT" ? null : `${day}T06:00:00.000Z`,
    status === "ABSENT" ? null : 420,
    status === "LATE" ? 15 : 0,
    0,
    0,
    "attendance-engine",
    "test",
    "Asia/Damascus",
    `${day}T12:00:00.000Z`,
  );
}

test("central attendance fact reads are scoped, ordered and shared by management", async () => {
  const { DB, d1 } = createTestDb();
  insertFact(d1, "2026-12-09", "emp-1", "LATE");
  insertFact(d1, "2026-12-10", "emp-1", "PRESENT");
  insertFact(d1, "2026-12-10", "emp-2", "ABSENT");

  const employeeFacts = await listCentralAttendanceFactsForEmployee(
    { DB: DB as any },
    "emp-1",
    "2026-12-09",
    "2026-12-10",
  );
  assert.deepEqual(employeeFacts.map((row: any) => row.attendanceDay), [
    "2026-12-10",
    "2026-12-09",
  ]);
  assert.equal((employeeFacts[1] as any).lateMinutes, 15);

  const managementFacts = await listCentralAttendanceFactsForManagement(
    { DB: DB as any },
    "2026-12-10",
    "2026-12-10",
  );
  assert.deepEqual(
    managementFacts.map((row: any) => [row.employeeId, row.status]),
    [
      ["emp-1", "PRESENT"],
      ["emp-2", "ABSENT"],
    ],
  );
});

test("central fact reads fail soft while legacy attendance compatibility remains available", async () => {
  const { DB, d1 } = createTestDb();
  d1.db.exec("DROP TABLE attendance_reporting_facts");
  assert.deepEqual(
    await listCentralAttendanceFactsForEmployee({ DB: DB as any }, "emp-1"),
    [],
  );
  assert.deepEqual(
    await listCentralAttendanceFactsForManagement({ DB: DB as any }),
    [],
  );
});


test("split-shift materialization preserves raw event provenance and excludes rest-gap work", async () => {
  const { DB, d1 } = createTestDb();
  const day = "2026-03-02";
  const timezone = "Asia/Damascus";
  d1.db.exec("CREATE TABLE audit (id TEXT PRIMARY KEY, employee_id TEXT, timestamp TEXT)");
  d1.db.exec(
    `INSERT INTO settings(key,value) VALUES('timezone','"Asia/Damascus"')`,
  );
  d1.db.exec(
    `INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
     VALUES
      ('emp-split','902','Split employee','active','main','ADMIN','08:00','18:00','[0,1,2,3,4,5,6]','2026-01-01T00:00:00.000Z')`,
  );
  const schedule = {
    kind: "SPLIT",
    timezone,
    workDays: [0, 1, 2, 3, 4, 5, 6],
    segments: [
      { start: "08:00", end: "12:00", breakMinutes: 15, paidBreak: true },
      { start: "14:00", end: "18:00", breakMinutes: 15, paidBreak: false },
    ],
    graceMinutes: 10,
  };
  d1.db.prepare(
    `INSERT INTO schedule_assignments
      (id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    "schedule-split",
    "emp-split",
    "2026-01-01",
    null,
    JSON.stringify(schedule),
    "policy-test",
    "2026-01-01T00:00:00.000Z",
    "owner",
    "split-shift fact integration",
  );
  d1.db.prepare(
    `INSERT INTO employee_lifecycle_events
      (id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    "identity-split-baseline",
    "emp-split",
    "TRANSFER",
    "2026-01-01",
    JSON.stringify({
      identityChanges: {
        name: { from: "Split employee", to: "Split employee" },
        job_number: { from: "902", to: "902" },
      },
    }),
    "identity baseline for historical fact",
    "owner",
    "2026-01-01T00:00:00.000Z",
  );

  d1.db.exec(`
    INSERT INTO requests
      (id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date)
    VALUES
      ('split-hourly-permission','emp-split','Split employee','902','permission','approved',
       '2026-03-01T10:00:00.000Z','2026-03-02','2026-03-02');
    INSERT INTO request_time_intervals
      (id,request_id,employee_id,start_at,end_at,timezone,created_at)
    VALUES
      ('split-hourly-permission-interval','split-hourly-permission','emp-split',
       '2026-03-02T06:00:00.000Z','2026-03-02T07:00:00.000Z',
       'Asia/Damascus','2026-03-01T10:00:00.000Z'),
      ('split-unrelated-permission-interval','split-unrelated-permission','emp-split',
       '2026-03-01T06:00:00.000Z','2026-03-01T06:15:00.000Z',
       'Asia/Damascus','2026-03-01T09:00:00.000Z');
    INSERT INTO requests
      (id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date)
    VALUES
      ('split-unrelated-permission','emp-split','Split employee','902','permission','approved',
       '2026-03-01T09:00:00.000Z','2026-03-01','2026-03-01');
    INSERT INTO hr_leave_types
      (id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at)
    VALUES
      ('split-hourly-type','hourly','استئذان مقطع','hour',1,0,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01');
    INSERT INTO hr_leave_requests
      (id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at)
    VALUES
      ('split-hr-hourly','emp-split','split-hourly-type','2026-03-02T12:00:00.000Z','2026-03-02T12:30:00.000Z',
       30,'استئذان HR','approved','split-hr-hourly-key',1,'owner','2026-03-01','2026-03-01');
  `);

  const sourceEvents = [
    ["split-am-in", "CHECK_IN", "2026-03-02T05:00:00.000Z"],
    ["split-am-out", "CHECK_OUT", "2026-03-02T09:00:00.000Z"],
    ["split-gap-in", "CHECK_IN", "2026-03-02T09:30:00.000Z"],
    ["split-gap-out", "CHECK_OUT", "2026-03-02T10:00:00.000Z"],
    ["split-pm-in", "CHECK_IN", "2026-03-02T11:00:00.000Z"],
    ["split-pm-out", "CHECK_OUT", "2026-03-02T15:00:00.000Z"],
  ] as const;
  for (const [eventId, type, occurredAt] of sourceEvents) {
    const result = await ingestTimeEvent(DB as any, {
      eventId,
      employeeId: "emp-split",
      type,
      occurredAt,
      source: "DEVICE",
      idempotencyKey: `idempotency-${eventId}`,
      timezone,
    });
    assert.ok("event" in result);
  }
  const correction = await appendCorrection(DB as any, {
    correctionId: "split-gap-correction",
    eventId: "split-gap-in",
    action: "AMEND",
    reason: "تصحيح وقت تسجيل داخل فترة الراحة",
    actorId: "owner",
    actorName: "Owner",
    replacement: { occurredAt: "2026-03-02T09:31:00.000Z" },
    createdAt: "2026-03-02T20:01:00.000Z",
  });
  assert.ok("correction" in correction);

  const written = await materializeDay(
    { DB: DB as any },
    day,
    { id: "owner", name: "Owner", role: "owner" },
    "emp-split",
    timezone,
    new Date("2026-03-02T20:00:00.000Z"),
  );
  assert.equal(written, 1);

  const fact = d1.db.prepare(
    `SELECT status,schedule_type AS scheduleType,
            scheduled_start AS scheduledStart,scheduled_end AS scheduledEnd,
            expected_minutes AS expectedMinutes,permission_minutes AS permissionMinutes,
            hourly_leave_minutes AS hourlyLeaveMinutes,
            check_in_at AS checkInAt,check_out_at AS checkOutAt,
            worked_minutes AS workedMinutes,
            exception_code AS exceptionCode,attendance_event_ids_json AS attendanceEventIdsJson,
            schedule_snapshot_json AS scheduleSnapshotJson
       FROM attendance_reporting_facts
      WHERE attendance_day=? AND employee_id=?`,
  ).get(day, "emp-split") as any;
  assert.ok(fact);
  assert.equal(fact.status, "PRESENT");
  assert.equal(fact.scheduleType, "SPLIT");
  assert.equal(fact.scheduledStart, "2026-03-02T05:00:00.000Z");
  assert.equal(fact.scheduledEnd, "2026-03-02T15:00:00.000Z");
  assert.equal(fact.expectedMinutes, 375);
  assert.equal(fact.permissionMinutes, 60);
  assert.equal(fact.hourlyLeaveMinutes, 30);
  assert.equal(fact.checkInAt, "2026-03-02T05:00:00.000Z");
  assert.equal(fact.checkOutAt, "2026-03-02T15:00:00.000Z");
  assert.equal(fact.workedMinutes, 465);
  assert.equal(fact.exceptionCode, "EVENT_OUTSIDE_SCHEDULE");
  assert.deepEqual(JSON.parse(fact.attendanceEventIdsJson), []);

  const snapshot = JSON.parse(fact.scheduleSnapshotJson);
  assert.equal(snapshot.enterprise.scheduleAssignment.schedule.kind, "SPLIT");
  assert.equal(snapshot.enterprise.segments.length, 2);
  assert.deepEqual(snapshot.enterprise.rawEventIds, sourceEvents.map((item) => item[0]));
  assert.deepEqual(snapshot.enterprise.correctionIds, ["split-gap-correction"]);
  assert.deepEqual(snapshot.enterprise.unassignedEventIds, [
    "split-gap-in",
    "split-gap-out",
  ]);
  assert.deepEqual(
    snapshot.enterprise.segments.map((segment: any) => segment.minutes.scheduled),
    [240, 225],
  );
  assert.deepEqual(
    snapshot.enterprise.segments.map((segment: any) => segment.minutes.actual),
    [240, 225],
  );
  assert.deepEqual(
    snapshot.enterprise.segments.map((segment: any) => segment.minutes.expected),
    [180, 195],
  );
  assert.deepEqual(
    snapshot.enterprise.segments.map((segment: any) => [
      segment.paidBreakMinutes,
      segment.unpaidBreakMinutes,
    ]),
    [[15, 0], [0, 15]],
  );
  assert.equal(snapshot.permissionMinutes, 60);
  assert.equal(snapshot.hourlyLeaveMinutes, 30);
  assert.deepEqual(snapshot.enterprise.leaveRequestIds, [
    "split-hourly-permission",
    "split-hr-hourly",
  ]);
  assert.ok(
    snapshot.enterprise.segments.every(
      (segment: any) =>
        !segment.provenance.eventIds.includes("split-gap-in") &&
        !segment.provenance.eventIds.includes("split-gap-out"),
    ),
  );

  const secondCorrection = await appendCorrection(DB as any, {
    correctionId: "split-gap-correction-2",
    eventId: "split-gap-in",
    action: "AMEND",
    reason: "تأكيد تصحيح وقت التسجيل",
    actorId: "owner",
    actorName: "Owner",
    replacement: { occurredAt: "2026-03-02T09:32:00.000Z" },
    createdAt: "2026-12-20T20:02:00.000Z",
  });
  assert.ok("correction" in secondCorrection);
  const checkoutCorrection = await appendCorrection(DB as any, {
    correctionId: "split-pm-out-correction",
    eventId: "split-pm-out",
    action: "AMEND",
    reason: "تصحيح وقت الانصراف من المقطع الثاني",
    actorId: "owner",
    actorName: "Owner",
    replacement: { occurredAt: "2026-03-02T14:40:00.000Z" },
    createdAt: "2026-12-20T20:02:30.000Z",
  });
  assert.ok("correction" in checkoutCorrection);
  await materializeDay(
    { DB: DB as any },
    day,
    { id: "owner", name: "Owner", role: "owner" },
    "emp-split",
    timezone,
    new Date("2026-12-20T20:03:00.000Z"),
  );
  const revisedFact = d1.db.prepare(
    `SELECT worked_minutes AS workedMinutes,
            early_leave_minutes AS earlyLeaveMinutes,
            check_out_at AS checkOutAt,
            historical_data_quality AS historicalDataQuality,
            schedule_snapshot_json AS scheduleSnapshotJson
       FROM attendance_reporting_facts
      WHERE attendance_day=? AND employee_id=?`,
  ).get(day, "emp-split") as any;
  assert.equal(revisedFact.workedMinutes, 445);
  assert.equal(revisedFact.earlyLeaveMinutes, 20);
  assert.equal(revisedFact.checkOutAt, "2026-03-02T14:40:00.000Z");
  assert.equal(revisedFact.historicalDataQuality, "exact");
  assert.deepEqual(
    JSON.parse(revisedFact.scheduleSnapshotJson).enterprise.correctionIds,
    [
      "split-gap-correction",
      "split-gap-correction-2",
      "split-pm-out-correction",
    ],
  );

  const response = await handleProfessionalAttendanceReport(
    new Request(
      `https://internal/api/reports/professional?from=${day}&to=${day}&employeeId=emp-split&drilldown=1`,
    ),
    { DB: DB as any },
    { id: "owner", name: "Owner", role: "owner" },
  );
  assert.equal(response.status, 200);
  const detail = await response.json() as any;
  assert.equal(detail.fact.attendanceSource, "MANUAL_EMPLOYEE");
  assert.equal(detail.trace.rawSource, "raw_time_events");
  assert.deepEqual(detail.trace.rawTimeEventIds, sourceEvents.map((item) => item[0]));
  assert.deepEqual(detail.trace.correctionIds, [
    "split-gap-correction",
    "split-gap-correction-2",
    "split-pm-out-correction",
  ]);
  assert.equal(detail.sources.rawEvents.length, 6);
  assert.equal(detail.sources.eventCorrections.length, 3);
  assert.deepEqual(detail.trace.requestIds, [
    "split-hourly-permission",
    "split-hr-hourly",
  ]);
  assert.equal(detail.sources.requests.length, 1);
  assert.equal(detail.sources.hrLeaveRequests.length, 1);

  const refreshedFact = d1.db.prepare(
    `SELECT worked_minutes AS workedMinutes,
            historical_data_quality AS historicalDataQuality,
            schedule_snapshot_json AS scheduleSnapshotJson
       FROM attendance_reporting_facts
      WHERE attendance_day=? AND employee_id=?`,
  ).get(day, "emp-split") as any;
  assert.equal(refreshedFact.workedMinutes, 445);
  assert.equal(refreshedFact.historicalDataQuality, "exact");
  assert.deepEqual(
    JSON.parse(refreshedFact.scheduleSnapshotJson).enterprise.rawEventIds,
    sourceEvents.map((item) => item[0]),
  );
});

test("split-shift facts keep day-offset segments on the base attendance day across midnight", async () => {
  const { DB, d1 } = createTestDb();
  const day = "2026-03-02";
  const timezone = "Asia/Damascus";
  d1.db.exec("CREATE TABLE audit (id TEXT PRIMARY KEY, employee_id TEXT, timestamp TEXT)");
  d1.db.exec(
    `INSERT INTO settings(key,value) VALUES('timezone','"Asia/Damascus"')`,
  );
  d1.db.exec(
    `INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
     VALUES
      ('emp-split-overnight','903','Overnight split employee','active','main','ADMIN','22:00','08:00','[1]','2026-01-01T00:00:00.000Z')`,
  );

  const schedule = {
    kind: "SPLIT",
    timezone,
    workDays: [1],
    segments: [
      { start: "22:00", end: "02:00", dayOffset: 0 },
      { start: "04:00", end: "08:00", dayOffset: 1 },
    ],
    graceMinutes: 10,
  };
  d1.db.prepare(
    `INSERT INTO schedule_assignments
      (id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    "schedule-split-overnight",
    "emp-split-overnight",
    "2026-01-01",
    null,
    JSON.stringify(schedule),
    "policy-test",
    "2026-01-01T00:00:00.000Z",
    "owner",
    "day-offset split-shift fact integration",
  );
  d1.db.prepare(
    `INSERT INTO employee_lifecycle_events
      (id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    "identity-split-overnight-baseline",
    "emp-split-overnight",
    "TRANSFER",
    "2026-01-01",
    JSON.stringify({
      identityChanges: {
        name: { from: "Overnight split employee", to: "Overnight split employee" },
        job_number: { from: "903", to: "903" },
      },
    }),
    "identity baseline for overnight split fact",
    "owner",
    "2026-01-01T00:00:00.000Z",
  );

  d1.db.exec(`
    INSERT INTO requests
      (id,employee_id,employee_name,job_number,type,status,created_at,start_date,end_date)
    VALUES
      ('overnight-permission','emp-split-overnight','Overnight split employee','903',
       'permission','approved','2026-03-01T10:00:00.000Z','2026-03-03','2026-03-03');
    INSERT INTO request_time_intervals
      (id,request_id,employee_id,start_at,end_at,timezone,created_at)
    VALUES
      ('overnight-permission-interval','overnight-permission','emp-split-overnight',
       '2026-03-03T02:00:00.000Z','2026-03-03T02:15:00.000Z',
       'Asia/Damascus','2026-03-01T10:00:00.000Z');
    INSERT INTO hr_leave_types
      (id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at)
    VALUES
      ('overnight-hourly-type','overnight-hourly','إجازة مقطع بالساعات','hour',1,0,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01');
    INSERT INTO hr_leave_requests
      (id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at)
    VALUES
      ('overnight-hourly-leave','emp-split-overnight','overnight-hourly-type',
       '2026-03-03T03:00:00.000Z','2026-03-03T03:15:00.000Z',
       15,'إجازة ساعات ضمن المقطع الثاني','approved','overnight-hourly-key',1,'owner','2026-03-01','2026-03-01');
  `);

  const sourceEvents = [
    ["overnight-am-in", "CHECK_IN", "2026-03-02T19:00:00.000Z"],
    ["overnight-am-out", "CHECK_OUT", "2026-03-02T23:00:00.000Z"],
    ["overnight-gap-in", "CHECK_IN", "2026-03-03T00:00:00.000Z"],
    ["overnight-gap-out", "CHECK_OUT", "2026-03-03T00:15:00.000Z"],
    ["overnight-pm-in", "CHECK_IN", "2026-03-03T01:00:00.000Z"],
    ["overnight-pm-out", "CHECK_OUT", "2026-03-03T05:00:00.000Z"],
  ] as const;
  for (const [eventId, type, occurredAt] of sourceEvents) {
    const result = await ingestTimeEvent(DB as any, {
      eventId,
      employeeId: "emp-split-overnight",
      type,
      occurredAt,
      source: "DEVICE",
      idempotencyKey: `idempotency-${eventId}`,
      timezone,
    });
    assert.ok("event" in result);
  }

  const written = await materializeDay(
    { DB: DB as any },
    day,
    { id: "owner", name: "Owner", role: "owner" },
    "emp-split-overnight",
    timezone,
    new Date("2026-03-03T06:00:00.000Z"),
  );
  assert.equal(written, 1);

  const fact = d1.db.prepare(
    `SELECT attendance_day AS attendanceDay,status,
            scheduled_start AS scheduledStart,scheduled_end AS scheduledEnd,
            check_in_at AS checkInAt,check_out_at AS checkOutAt,
            expected_minutes AS expectedMinutes,worked_minutes AS workedMinutes,
            permission_minutes AS permissionMinutes,
            hourly_leave_minutes AS hourlyLeaveMinutes,
            schedule_snapshot_json AS scheduleSnapshotJson
       FROM attendance_reporting_facts
      WHERE attendance_day=? AND employee_id=?`,
  ).get(day, "emp-split-overnight") as any;

  assert.ok(fact);
  assert.equal(fact.attendanceDay, day);
  assert.equal(fact.status, "PRESENT");
  assert.equal(fact.scheduledStart, "2026-03-02T19:00:00.000Z");
  assert.equal(fact.scheduledEnd, "2026-03-03T05:00:00.000Z");
  assert.equal(fact.checkInAt, "2026-03-02T19:00:00.000Z");
  assert.equal(fact.checkOutAt, "2026-03-03T05:00:00.000Z");
  assert.equal(fact.expectedMinutes, 450);
  assert.equal(fact.workedMinutes, 480);
  assert.equal(fact.permissionMinutes, 15);
  assert.equal(fact.hourlyLeaveMinutes, 15);

  const snapshot = JSON.parse(fact.scheduleSnapshotJson);
  assert.equal(snapshot.enterprise.scheduleAssignment.schedule.kind, "SPLIT");
  assert.deepEqual(
    snapshot.enterprise.segments.map((segment: any) => [
      segment.scheduledStart,
      segment.scheduledEnd,
    ]),
    [
      ["2026-03-02T19:00:00.000Z", "2026-03-02T23:00:00.000Z"],
      ["2026-03-03T01:00:00.000Z", "2026-03-03T05:00:00.000Z"],
    ],
  );
  assert.deepEqual(snapshot.enterprise.rawEventIds, sourceEvents.map((item) => item[0]));
  assert.deepEqual(snapshot.enterprise.unassignedEventIds, [
    "overnight-gap-in",
    "overnight-gap-out",
  ]);
});

test("missing-fact discovery batches queue upserts without changing per-row idempotency", async () => {
  const { DB, d1 } = createTestDb();
  const now = "2026-12-10T12:00:00.000Z";
  d1.db.exec(`
    INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
    VALUES
      ('emp-batch-a','901','Batch A','active','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z'),
      ('emp-batch-b','902','Batch B','active','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z');
    INSERT INTO daily_attendance_status
      (attendance_day,employee_id,status,check_in_at,check_out_at,schedule_type,computed_at)
    VALUES
      ('2026-12-10','emp-batch-a','PRESENT','2026-12-10T06:00:00.000Z',NULL,'ADMIN','${now}'),
      ('2026-12-10','emp-batch-b','LATE','2026-12-10T06:20:00.000Z',NULL,'ADMIN','${now}');
  `);

  const db = DB as any;
  const originalBatch = db.batch.bind(db);
  let batchCalls = 0;
  db.batch = (statements: unknown[]) => {
    batchCalls += 1;
    return originalBatch(statements);
  };

  const discovered = await enqueueMissingAttendanceFactRebuilds({ DB: db }, 10);
  assert.deepEqual(discovered, { scanned: 2, queued: 2 });
  assert.equal(batchCalls, 1);

  const queuedRows = d1.db.prepare(
    "SELECT employee_id AS employeeId,attendance_day AS attendanceDay,dedupe_key AS dedupeKey FROM attendance_derivative_rebuild_queue WHERE reason='missing-reporting-fact' ORDER BY employee_id",
  ).all() as any[];
  assert.deepEqual(
    queuedRows.map((row) => [row.employeeId, row.attendanceDay, row.dedupeKey]),
    [
      ["emp-batch-a", "2026-12-10", "missing-fact:emp-batch-a:2026-12-10"],
      ["emp-batch-b", "2026-12-10", "missing-fact:emp-batch-b:2026-12-10"],
    ],
  );

  const repeated = await enqueueMissingAttendanceFactRebuilds({ DB: db }, 10);
  assert.deepEqual(repeated, { scanned: 2, queued: 2 });
  assert.equal(batchCalls, 2);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM attendance_derivative_rebuild_queue WHERE reason='missing-reporting-fact'").get()?.count,
    2,
  );
});

test("missing daily-status facts are queued and rebuilt idempotently", async () => {
  const { DB, d1 } = createTestDb();
  const day = "2026-12-10";
  const checkInAt = "2026-12-10T06:00:00.000Z";
  d1.db.exec(
    "CREATE TABLE audit (id TEXT PRIMARY KEY, employee_id TEXT, timestamp TEXT)",
  );
  d1.db.exec(
    `INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
     VALUES ('emp-recovery','900','Recovery employee','active','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z')`,
  );
  d1.db.exec(
    `INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason
    ) VALUES(
      'schedule-recovery','emp-recovery','2026-01-01',NULL,
      '{"kind":"FIXED","workDays":[0,1,2,3,4],"segments":[{"start":"08:00","end":"17:00"}],"graceMinutes":10}',
      'p1','2026-01-01T00:00:00.000Z','owner','recovery fixture'
    )`,
  );
  d1.db.exec(
    `INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES(
      'identity-recovery','emp-recovery','TRANSFER','2026-01-01',
      '{"identityChanges":{"name":{"from":"Recovery employee","to":"Recovery employee"},"job_number":{"from":"900","to":"900"}}}',
      'identity baseline fixture','owner','2026-01-01T00:00:00.000Z'
    )`,
  );
  d1.db.exec(
    `INSERT INTO attendance
      (id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id)
     VALUES ('attendance-recovery','emp-recovery','900','Recovery employee','check-in','${checkInAt}',0,0,0,'test-device','127.0.0.1','test','main',NULL)`,
  );
  d1.db.exec(
    `INSERT INTO daily_attendance_status
      (attendance_day,employee_id,status,check_in_at,check_out_at,schedule_type,computed_at)
     VALUES ('${day}','emp-recovery','PRESENT','${checkInAt}',NULL,'ADMIN','${checkInAt}')`,
  );
  d1.db.exec(
    `INSERT INTO daily_attendance_status
      (attendance_day,employee_id,status,check_in_at,check_out_at,schedule_type,computed_at)
     VALUES ('2026-12-11','emp-recovery','REST',NULL,NULL,'ADMIN','${checkInAt}')`,
  );

  const discovered = await enqueueMissingAttendanceFactRebuilds({ DB: DB as any }, 10);
  assert.deepEqual(discovered, { scanned: 1, queued: 1 });

  const queueRow = d1.db.prepare(
    "SELECT id FROM attendance_derivative_rebuild_queue WHERE dedupe_key=?",
  ).get("missing-fact:emp-recovery:2026-12-10") as any;
  d1.db.prepare(
    "UPDATE attendance_derivative_rebuild_queue SET status='RUNNING',claimed_at=? WHERE id=?",
  ).run("2020-01-01T00:00:00.000Z", queueRow.id);
  await enqueueMissingAttendanceFactRebuilds({ DB: DB as any }, 10);
  const stillRunning = d1.db.prepare(
    "SELECT status FROM attendance_derivative_rebuild_queue WHERE id=?",
  ).get(queueRow.id) as any;
  assert.equal(stillRunning.status, "RUNNING", "duplicate discovery must not release a live claim");
  const staleStatus = await getAttendanceDerivativeRebuildStatus({ DB: DB as any });
  assert.equal(staleStatus.running, 1);
  assert.equal(staleStatus.staleRunning, 1);
  const stalePlan = d1.db.prepare(
    "EXPLAIN QUERY PLAN SELECT id FROM attendance_derivative_rebuild_queue WHERE status='RUNNING' AND (claimed_at IS NULL OR claimed_at<=?) ORDER BY created_at ASC LIMIT 1",
  ).all("2026-12-10T06:00:00.000Z") as any[];
  const stalePlanText = stalePlan.map((item) => String(item.detail || "")).join(" ");
  assert.ok(stalePlanText.includes("idx_attendance_derivative_queue_running_lease"), stalePlanText);
  assert.ok(!stalePlanText.includes("TEMP B-TREE"), stalePlanText);

  const processed = await processAttendanceDerivativeRebuildQueue(
    { DB: DB as any },
    1,
  );
  const queueResult = d1.db.prepare(
    "SELECT status,last_error FROM attendance_derivative_rebuild_queue WHERE dedupe_key=?",
  ).get("missing-fact:emp-recovery:2026-12-10") as any;
  assert.equal(
    processed.succeeded,
    1,
    `recovery failed: ${queueResult?.status} / ${queueResult?.last_error}`,
  );
  assert.deepEqual(processed, { processed: 1, succeeded: 1, failed: 0, deadLettered: 0, reclaimed: 1 });

  const fact = d1.db.prepare(
    "SELECT status,check_in_at AS checkInAt,check_out_at AS checkOutAt FROM attendance_reporting_facts WHERE attendance_day=? AND employee_id=?",
  ).get(day, "emp-recovery") as any;
  assert.ok(fact);
  assert.equal(fact.checkInAt, checkInAt);
  assert.equal(fact.checkOutAt, null);

  const repeated = await enqueueMissingAttendanceFactRebuilds({ DB: DB as any }, 10);
  assert.deepEqual(repeated, { scanned: 0, queued: 0 });
});

test("missing-fact discovery includes historical roster rows for employees terminated later", async () => {
  const { DB, d1 } = createTestDb({ allowInactiveEmployeeStatus: true });
  d1.db.exec(`
    INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
    VALUES
      ('emp-former','901','Former employee','inactive','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z');
    INSERT INTO daily_attendance_status
      (attendance_day,employee_id,status,check_in_at,check_out_at,schedule_type,computed_at)
    VALUES
      ('2026-12-10','emp-former','ABSENT',NULL,NULL,'ADMIN','2026-12-11T00:00:00.000Z');
  `);

  const discovered = await enqueueMissingAttendanceFactRebuilds({ DB: DB as any }, 10);
  assert.deepEqual(discovered, { scanned: 1, queued: 1 });
  const queued = d1.db.prepare(
    "SELECT employee_id AS employeeId,attendance_day AS attendanceDay FROM attendance_derivative_rebuild_queue WHERE dedupe_key=?",
  ).get("missing-fact:emp-former:2026-12-10") as any;
  assert.equal(queued?.employeeId, "emp-former");
  assert.equal(queued?.attendanceDay, "2026-12-10");
});

test("derivative rebuild queue records failed work durably and retries with backoff", async () => {
  const { DB, d1 } = createTestDb();
  const now = new Date().toISOString();
  d1.db.prepare(
    `INSERT INTO attendance_derivative_rebuild_queue
      (id,dedupe_key,event_id,employee_id,attendance_day,reason,provenance_json,available_at,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "queue-1",
    "event:missing-event:2026-12-10",
    "missing-event",
    "emp-1",
    "2026-12-10",
    "test",
    "{}",
    now,
    now,
    now,
  );

  const result = await processAttendanceDerivativeRebuildQueue({ DB: DB as any }, 1);
  assert.deepEqual(result, { processed: 1, succeeded: 0, failed: 1, deadLettered: 0, reclaimed: 0 });
  const status = await getAttendanceDerivativeRebuildStatus({ DB: DB as any });
  assert.equal(status.available, true);
  assert.equal(status.outstanding, 1);
  assert.equal(status.failed, 1);
  assert.equal(status.running, 0);
  assert.equal(status.deadLettered, 0);
  assert.ok(status.oldestOutstandingAt);
  assert.ok(status.oldestOutstandingAgeMs >= 0);
  const row = d1.db.prepare(
    "SELECT status,attempts,last_error,available_at FROM attendance_derivative_rebuild_queue WHERE id='queue-1'",
  ).get() as any;
  assert.equal(row.status, "FAILED");
  assert.equal(row.attempts, 1);
  assert.equal(row.last_error, "RAW_EVENT_NOT_FOUND");
  assert.ok(String(row.available_at) > now);
});

test("derivative rebuild attempts are bounded and dead-lettered work is observable", async () => {
  const { DB, d1 } = createTestDb();
  const now = new Date().toISOString();
  d1.db.prepare(
    "INSERT INTO attendance_derivative_rebuild_queue (id,dedupe_key,event_id,employee_id,attendance_day,reason,provenance_json,status,attempts,available_at,created_at,updated_at) VALUES (?,?,?,?,?,?,'{}','PENDING',7,?,?,?)",
  ).run("queue-exhausted", "event:exhausted:2026-12-10", "missing-event", "emp-1", "2026-12-10", "test", now, now, now);

  const result = await processAttendanceDerivativeRebuildQueue({ DB: DB as any }, 1);
  assert.deepEqual(result, { processed: 1, succeeded: 0, failed: 0, deadLettered: 1, reclaimed: 0 });
  const row = d1.db.prepare(
    "SELECT status,attempts,claimed_at,last_error FROM attendance_derivative_rebuild_queue WHERE id='queue-exhausted'",
  ).get() as any;
  assert.equal(row.status, "FAILED");
  assert.equal(row.attempts, 8);
  assert.match(row.last_error, /^ATTENDANCE_REBUILD_ATTEMPTS_EXHAUSTED:/);
  assert.equal(row.claimed_at, null);

  const status = await getAttendanceDerivativeRebuildStatus({ DB: DB as any }, new Date(now));
  assert.equal(status.outstanding, 0);
  assert.equal(status.deadLettered, 1);
});

test("event replay does not reset an active derivative rebuild claim", async () => {
  const { DB, d1 } = createTestDb();
  d1.db.exec(
    "INSERT INTO employees (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at) VALUES ('emp-queue','901','Queue employee','active','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z')",
  );
  d1.db.exec("DROP TABLE attendance_reporting_facts");
  const input = {
    employeeId: "emp-queue",
    type: "CHECK_IN" as const,
    occurredAt: "2026-12-10T06:00:00.000Z",
    source: "WEB" as const,
    idempotencyKey: "queue-replay-0001",
    timezone: "Asia/Damascus",
  };
  await ingestAttendanceEventThroughCentralEngine({ DB: DB as any }, input);
  const row = d1.db.prepare(
    "SELECT id,status FROM attendance_derivative_rebuild_queue WHERE dedupe_key LIKE 'event:%'",
  ).get() as any;
  assert.ok(row);
  assert.equal(row.status, "PENDING");
  const claimedAt = new Date().toISOString();
  d1.db.prepare(
    "UPDATE attendance_derivative_rebuild_queue SET status='RUNNING',claimed_at=? WHERE id=?",
  ).run(claimedAt, row.id);

  await ingestAttendanceEventThroughCentralEngine({ DB: DB as any }, input);
  const replayed = d1.db.prepare(
    "SELECT status,claimed_at FROM attendance_derivative_rebuild_queue WHERE id=?",
  ).get(row.id) as any;
  assert.equal(replayed.status, "RUNNING");
  assert.equal(replayed.claimed_at, claimedAt);

  const retryAt = "2099-01-01T00:00:00.000Z";
  d1.db.prepare(
    "UPDATE attendance_derivative_rebuild_queue SET status='FAILED',available_at=?,last_error='RETRY_BACKOFF' WHERE id=?",
  ).run(retryAt, row.id);
  await ingestAttendanceEventThroughCentralEngine({ DB: DB as any }, input);
  const backedOff = d1.db.prepare(
    "SELECT status,available_at,last_error FROM attendance_derivative_rebuild_queue WHERE id=?",
  ).get(row.id) as any;
  assert.equal(backedOff.status, "FAILED");
  assert.equal(backedOff.available_at, retryAt);
  assert.equal(backedOff.last_error, "RETRY_BACKOFF");
});

test("historical identity quality rejects one-sided lifecycle evidence in either direction", () => {
  const employee = {
    id: "identity-one-sided-employee",
    name: "Current Name",
    jobNumber: "200",
    phone: "0999999999",
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-05",
      createdAt: "2026-03-05T08:00:00.000Z",
      dataJson: JSON.stringify({
        identityChanges: {
          name: { from: "Previous Name" },
          job_number: { to: "200" },
          phone: { from: "0988888888" },
        },
      }),
    },
  ];

  const historical = reconstructEmployeeIdentityOnDay(
    employee,
    events,
    "2026-03-02",
    "2026-03-20",
  );

  assert.equal(historical.nameHistoryQuality, "unverified");
  assert.equal(historical.jobNumberHistoryQuality, "unverified");
  assert.equal(historical.phoneHistoryQuality, "unverified");
});
