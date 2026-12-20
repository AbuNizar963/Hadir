import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
  attendanceRowsForShift,
  operationalShift,
  runAutomaticAttendance,
} from "../../src/attendance-engine-automatic-commands";
import { materializeDay } from "../../src/professional-attendance-fact-builder";
import { handleDailyStatus } from "../../src/attendance-engine";
import {
  trustedAttendanceShift,
} from "../../src/attendance-engine-commands";

function addEmployee(
  db: ReturnType<typeof createTestDb>,
  employee: {
    id: string;
    scheduleType: string;
    rotationStartDate?: string;
    rotationDaysOn?: number;
    rotationDaysOff?: number;
    workDaysJson?: string;
    workEndTime?: string;
  },
) {
  db.DB.exec(
    `INSERT INTO employees(
      id,job_number,name,status,schedule_type,rotation_start_date,
      rotation_days_on,rotation_days_off,work_start_time,work_end_time,
      work_days_json,is_vip,auto_check_in,auto_check_out
    ) VALUES(
      '${employee.id}','100','اختبار VIP','active','${employee.scheduleType}',
      ${employee.rotationStartDate ? `'${employee.rotationStartDate}'` : "NULL"},
      ${employee.rotationDaysOn ?? "NULL"},
      ${employee.rotationDaysOff ?? "NULL"},
      '09:00','${employee.workEndTime || "09:00"}','${employee.workDaysJson || "[0,1,2,3,4,5,6]"}',1,1,1
    )`,
  );
}

async function addCheckIn(
  db: ReturnType<typeof createTestDb>,
  id: string,
  timestamp: string,
) {
  await db.DB.prepare(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code) VALUES(?,?,?,'اختبار VIP','check-in',?,0,0,0,'test-device','127.0.0.1','test')",
  )
    .bind(id, id, "100", timestamp)
    .run();
}

test("VIP rotation checkout is created just after the final workday boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Europe/Berlin\"')",
  );
  d1.DB.exec(`
    INSERT INTO timezone_history(
      id,timezone,effective_from,effective_to,reason,changed_by,created_at
    ) VALUES(
      'vip-historical-timezone','Asia/Damascus','2026-01-01T00:00:00.000Z',
      NULL,'historical VIP timezone regression','owner','2026-01-01T00:00:00.000Z'
    );
  `);
  addEmployee(d1, {
    id: "vip-rotation",
    scheduleType: "ROTATION",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(d1, "vip-rotation", "2026-04-01T06:00:00.000Z");

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-04T06:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, [
    { type: "check-out", timestamp: "2026-04-04T06:00:00.000Z" },
  ]);
});

test("VIP multi-day rotation does not checkout at an early permission boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-rotation-permission",
    scheduleType: "ROTATION",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(
    d1,
    "vip-rotation-permission",
    "2026-04-01T06:00:00.000Z",
  );
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('rotation-permission','vip-rotation-permission','اختبار VIP','100','permission','تصريح ممتد','approved','2026-04-01T00:00:00.000Z','2026-04-01','2026-04-04')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('rotation-permission-interval','rotation-permission','vip-rotation-permission','2026-04-03T05:00:00.000Z','2026-04-04T06:00:00.000Z','Asia/Damascus','2026-04-01T00:00:00.000Z')",
  );

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-03T05:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, []);
});

test("VIP rotation with a legacy lowercase schedule type waits for the full multi-day block", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-rotation-lowercase",
    scheduleType: "rotation",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(
    d1,
    "vip-rotation-lowercase",
    "2026-04-01T06:00:00.000Z",
  );
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('rotation-lowercase-permission','vip-rotation-lowercase','اختبار VIP','100','permission','تصريح ممتد','approved','2026-04-01T00:00:00.000Z','2026-04-01','2026-04-04')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('rotation-lowercase-interval','rotation-lowercase-permission','vip-rotation-lowercase','2026-04-03T05:00:00.000Z','2026-04-04T06:00:00.000Z','Asia/Damascus','2026-04-01T00:00:00.000Z')",
  );

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-03T05:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, []);
});

test("VIP 24-hour administrative checkout is retained across the day boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-admin-24h",
    scheduleType: "ADMIN",
  });
  await addCheckIn(d1, "vip-admin-24h", "2026-04-03T06:00:00.000Z");

  const current = new Date("2026-04-04T06:05:00.000Z");
  const activeShift = operationalShift(
    {
      scheduleType: "ADMIN",
      workStartTime: "09:00",
      workEndTime: "09:00",
      workDaysJson: "[0,1,2,3,4,5,6]",
    },
    current,
    "Asia/Damascus",
  );
  assert.equal(activeShift.start.toISOString(), "2026-04-04T06:00:00.000Z");

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    current,
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, [
    { type: "check-out", timestamp: "2026-04-04T06:00:00.000Z" },
    { type: "check-in", timestamp: "2026-04-04T06:00:00.000Z" },
  ]);
});


test("VIP rotation checkout is created just after the final workday boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-rotation",
    scheduleType: "ROTATION",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(d1, "vip-rotation", "2026-04-01T06:00:00.000Z");

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-04T06:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, [
    { type: "check-out", timestamp: "2026-04-04T06:00:00.000Z" },
  ]);
});

test("VIP multi-day rotation does not checkout at an early permission boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-rotation-permission",
    scheduleType: "ROTATION",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(
    d1,
    "vip-rotation-permission",
    "2026-04-01T06:00:00.000Z",
  );
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('rotation-permission','vip-rotation-permission','اختبار VIP','100','permission','تصريح ممتد','approved','2026-04-01T00:00:00.000Z','2026-04-01','2026-04-04')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('rotation-permission-interval','rotation-permission','vip-rotation-permission','2026-04-03T05:00:00.000Z','2026-04-04T06:00:00.000Z','Asia/Damascus','2026-04-01T00:00:00.000Z')",
  );

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-03T05:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, []);
});

test("VIP rotation with a legacy lowercase schedule type waits for the full multi-day block", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-rotation-lowercase",
    scheduleType: "rotation",
    rotationStartDate: "2026-04-01",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });
  await addCheckIn(
    d1,
    "vip-rotation-lowercase",
    "2026-04-01T06:00:00.000Z",
  );
  d1.DB.exec(
    "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES('rotation-lowercase-permission','vip-rotation-lowercase','اختبار VIP','100','permission','تصريح ممتد','approved','2026-04-01T00:00:00.000Z','2026-04-01','2026-04-04')",
  );
  d1.DB.exec(
    "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES('rotation-lowercase-interval','rotation-lowercase-permission','vip-rotation-lowercase','2026-04-03T05:00:00.000Z','2026-04-04T06:00:00.000Z','Asia/Damascus','2026-04-01T00:00:00.000Z')",
  );

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    new Date("2026-04-03T05:05:00.000Z"),
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, []);
});

test("VIP 24-hour administrative checkout is retained across the day boundary", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-admin-24h",
    scheduleType: "ADMIN",
  });
  await addCheckIn(d1, "vip-admin-24h", "2026-04-03T06:00:00.000Z");

  const current = new Date("2026-04-04T06:05:00.000Z");
  const activeShift = operationalShift(
    {
      scheduleType: "ADMIN",
      workStartTime: "09:00",
      workEndTime: "09:00",
      workDaysJson: "[0,1,2,3,4,5,6]",
    },
    current,
    "Asia/Damascus",
  );
  assert.equal(activeShift.start.toISOString(), "2026-04-04T06:00:00.000Z");

  const writes: Array<{ type: string; timestamp: string }> = [];
  const result = await runAutomaticAttendance(
    { DB: d1.DB as any } as any,
    current,
    async (_env, _employee, type, timestamp) => {
      writes.push({ type, timestamp });
      return { type, timestamp };
    },
  );

  assert.equal(result.processed, 1);
  assert.deepEqual(writes, [
    { type: "check-out", timestamp: "2026-04-04T06:00:00.000Z" },
    { type: "check-in", timestamp: "2026-04-04T06:00:00.000Z" },
  ]);
});


test("historical VIP report facts expose derived scheduled attendance times", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Europe/Berlin\"')",
  );
  d1.DB.exec(`
    INSERT INTO timezone_history(
      id,timezone,effective_from,effective_to,reason,changed_by,created_at
    ) VALUES(
      'vip-historical-timezone','Asia/Damascus','2026-01-01T00:00:00.000Z',
      NULL,'historical VIP timezone regression','owner','2026-01-01T00:00:00.000Z'
    );
  `);
  d1.DB.exec(
    "CREATE TABLE audit(id TEXT PRIMARY KEY,employee_id TEXT,timestamp TEXT)",
  );
  d1.DB.exec(
    "ALTER TABLE attendance_reporting_facts ADD COLUMN schedule_snapshot_json TEXT NOT NULL DEFAULT '{}'; ALTER TABLE attendance_reporting_facts ADD COLUMN data_quality_reason TEXT",
  );
  d1.DB.exec(`
    ALTER TABLE employees ADD COLUMN specialties_json TEXT NOT NULL DEFAULT '[]';
    CREATE TABLE locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius_meters REAL NOT NULL
    );
    INSERT INTO locations(id,name,lat,lng,radius_meters)
      VALUES('main','المقر الرئيسي',0,0,100);
  `);
  addEmployee(d1, {
    id: "vip-historical",
    scheduleType: "ADMIN",
    workEndTime: "17:00",
  });
  d1.DB.exec(`
    INSERT INTO employee_lifecycle_events(
      id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at
    ) VALUES('vip-historical-hire','vip-historical','HIRE','2026-04-01','{}','hire','owner','2026-04-01T00:00:00.000Z');
  `);
  await d1.DB.prepare(
    "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason) VALUES(?,?,?,?,?,?,?,?,?)",
  ).bind(
    "vip-historical-schedule",
    "vip-historical",
    "2026-04-01",
    null,
    JSON.stringify({
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [{ start: "09:00", end: "17:00" }],
      graceMinutes: 10,
    }),
    "p1",
    "2026-04-01T00:00:00.000Z",
    "owner",
    "historical VIP fixture",
  ).run();
  await d1.DB.prepare(
    "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
  ).bind(
    "vip-historical-identity",
    "vip-historical",
    "TRANSFER",
    "2026-04-01",
    JSON.stringify({
      identityChanges: {
        name: { from: "اختبار VIP", to: "اختبار VIP" },
        job_number: { from: "100", to: "100" },
      },
    }),
    "identity history fixture",
    "owner",
    "2026-04-01T00:00:00.000Z",
  ).run();
  await d1.DB.prepare(
    "UPDATE employees SET location_id='main',specialties_json=? WHERE id=?",
  ).bind(JSON.stringify(["طوارئ"]), "vip-historical").run();

  const diagnosticResponse = await handleDailyStatus(
    new Request("https://hadir.test/api/manager/daily-status?date=2026-04-04&employeeId=vip-historical"),
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    { id: "owner-test", name: "مالك الاختبار", role: "owner" },
    false,
    "Asia/Damascus",
    new Date("2026-04-05T06:00:00.000Z"),
  );
  assert.equal(diagnosticResponse.status, 200);
  const diagnosticPayload = await diagnosticResponse.json() as any;
  const diagnosticEmployee = diagnosticPayload.employees.find(
    (row: any) => row.employeeId === "vip-historical",
  );
  assert.ok(diagnosticEmployee, "historical VIP should be in the daily status result");
  assert.equal(diagnosticEmployee.scheduleHistoryQuality, "effective-dated");
  assert.equal(diagnosticEmployee.nameHistoryQuality, "lifecycle-reconstructed");
  assert.equal(diagnosticEmployee.jobNumberHistoryQuality, "lifecycle-reconstructed");

  const written = await materializeDay(
    { DB: d1.DB as any } as any,
    "2026-04-04",
    { id: "owner-test", name: "مالك الاختبار", role: "owner" },
    "vip-historical",
    "Asia/Damascus",
    new Date("2026-04-05T06:00:00.000Z"),
  );

  assert.equal(written, 1);
  const fact = await d1.DB
    .prepare(
      "SELECT check_in_at AS checkInAt,check_out_at AS checkOutAt,attendance_event_ids_json AS eventIds,timezone FROM attendance_reporting_facts WHERE attendance_day=? AND employee_id=?",
    )
    .bind("2026-04-04", "vip-historical")
    .first<{ checkInAt: string | null; checkOutAt: string | null; eventIds: string; timezone: string }>();

  assert.equal(fact?.checkInAt, "2026-04-04T06:00:00.000Z");
  assert.equal(fact?.checkOutAt, "2026-04-04T14:00:00.000Z");
  assert.equal(fact?.eventIds, "[]");
  assert.equal(fact?.timezone, "Asia/Damascus");

  const baselineEvent = await d1.DB.prepare(
    "SELECT effective_date AS effectiveDate,data_json AS dataJson FROM employee_lifecycle_events WHERE employee_id=? AND event_type='TRANSFER' ORDER BY created_at DESC LIMIT 1",
  ).bind("vip-historical").first<{ effectiveDate: string; dataJson: string }>();
  assert.equal(baselineEvent?.effectiveDate, "2026-04-05");
  const baselineData = JSON.parse(baselineEvent?.dataJson || "{}");
  assert.equal(baselineData.source, "assignment-history-baseline");
  assert.equal(baselineData.assignmentBaseline.locationId, "main");
  assert.equal(baselineData.assignmentBaseline.locationName, "المقر الرئيسي");
  assert.deepEqual(baselineData.assignmentBaseline.specialties, ["طوارئ"]);

  const baselineAudit = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='employee:lifecycle:assignment-baseline' AND subject=?",
  ).bind("vip-historical").first<{ count: number }>();
  assert.equal(baselineAudit?.count, 1);

  const rawEvents = await d1.DB
    .prepare("SELECT COUNT(*) AS count FROM attendance WHERE employee_id=?")
    .bind("vip-historical")
    .first<{ count: number }>();
  assert.equal(rawEvents?.count, 0);

  await d1.DB.prepare(
    "UPDATE attendance_reporting_facts SET historical_data_quality='exact',schedule_snapshot_json=? WHERE attendance_day=? AND employee_id=?",
  ).bind(
    JSON.stringify({
      scheduleType: "ADMIN",
      legacyScheduleField: "preserve-exact-schedule",
    }),
    "2026-04-04",
    "vip-historical",
  ).run();

  const refreshed = await materializeDay(
    { DB: d1.DB as any } as any,
    "2026-04-04",
    { id: "owner-test", name: "مالك الاختبار", role: "owner" },
    "vip-historical",
    "Asia/Damascus",
    new Date("2026-04-05T06:00:00.000Z"),
  );
  assert.equal(refreshed, 1);

  const refreshedFact = await d1.DB.prepare(
    "SELECT schedule_snapshot_json AS snapshot FROM attendance_reporting_facts WHERE attendance_day=? AND employee_id=?",
  ).bind("2026-04-04", "vip-historical").first<{ snapshot: string }>();
  const snapshot = JSON.parse(refreshedFact?.snapshot || "{}");
  assert.equal(snapshot.legacyScheduleField, "preserve-exact-schedule");
  assert.equal(snapshot.assignment.locationHistoryQuality, "unverified");
  assert.equal(snapshot.assignment.specialtyHistoryQuality, "unverified");
});


test("shift event selection excludes the preceding checkout and following check-in at shared boundaries", () => {
  const shift = {
    start: new Date("2026-04-04T06:00:00.000Z"),
    end: new Date("2026-04-05T06:00:00.000Z"),
  };
  const rows = [
    {
      id: "previous-checkout",
      type: "check-out",
      timestamp: "2026-04-04T06:00:00.000Z",
    },
    {
      id: "current-checkin",
      type: "check-in",
      timestamp: "2026-04-04T06:00:00.000Z",
    },
    {
      id: "current-checkout",
      type: "check-out",
      timestamp: "2026-04-05T06:00:00.000Z",
    },
    {
      id: "next-checkin",
      type: "check-in",
      timestamp: "2026-04-05T06:00:00.000Z",
    },
  ];

  assert.deepEqual(
    attendanceRowsForShift(rows, shift).map((row) => row.id),
    ["current-checkin", "current-checkout"],
  );
});


test("trusted automatic timestamps resolve both sides of 24-hour and rotation boundaries", () => {
  const boundary = "2026-04-04T06:00:00.000Z";
  const administrativeEmployee = {
    scheduleType: "ADMIN",
    workStartTime: "09:00",
    workEndTime: "09:00",
    workDaysJson: "[0,1,2,3,4,5,6]",
  };

  const previousAdministrativeShift = trustedAttendanceShift(
    administrativeEmployee,
    "check-out",
    boundary,
    "Asia/Damascus",
  );
  const currentAdministrativeShift = trustedAttendanceShift(
    administrativeEmployee,
    "check-in",
    boundary,
    "Asia/Damascus",
  );

  assert.equal(
    previousAdministrativeShift?.start.toISOString(),
    "2026-04-03T06:00:00.000Z",
  );
  assert.equal(
    currentAdministrativeShift?.start.toISOString(),
    "2026-04-04T06:00:00.000Z",
  );

  const rotationShift = trustedAttendanceShift(
    {
      scheduleType: "ROTATION",
      rotationStartDate: "2026-04-01",
      rotationDaysOn: 3,
      rotationDaysOff: 3,
      workStartTime: "09:00",
      workEndTime: "09:00",
    },
    "check-out",
    boundary,
    "Asia/Damascus",
  );

  assert.equal(
    rotationShift?.start.toISOString(),
    "2026-04-01T06:00:00.000Z",
  );
  assert.equal(rotationShift?.end.toISOString(), boundary);
});


test("automatic attendance loads shared HR leave schema metadata once per run", async () => {
  const d1 = createTestDb();
  d1.DB.exec(
    "INSERT INTO settings(key,value) VALUES('timezone','\"Asia/Damascus\"')",
  );
  addEmployee(d1, {
    id: "vip-shared-hr-schema",
    scheduleType: "ADMIN",
  });

  let tableLookups = 0;
  let columnLookups = 0;
  const originalPrepare = d1.DB.prepare.bind(d1.DB);
  const instrumentedDb = {
    prepare(sql: string) {
      if (
        sql.includes(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('hr_leave_requests','hr_leave_types')",
        )
      ) {
        tableLookups += 1;
      }
      if (sql === "PRAGMA table_info(hr_leave_requests)") {
        columnLookups += 1;
      }
      return originalPrepare(sql);
    },
  };

  await runAutomaticAttendance(
    { DB: instrumentedDb as any } as any,
    new Date("2026-04-04T06:05:00.000Z"),
    async () => null,
  );

  assert.equal(tableLookups, 1);
  assert.equal(columnLookups, 1);
});
