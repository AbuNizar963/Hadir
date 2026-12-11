import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
  enqueueMissingAttendanceFactRebuilds,
  getAttendanceDerivativeRebuildStatus,
  listCentralAttendanceFactsForEmployee,
  listCentralAttendanceFactsForManagement,
  processAttendanceDerivativeRebuildQueue,
} from "../../src/attendance-engine-central";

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


test("missing daily-status facts are queued and rebuilt idempotently", async () => {
  const { DB, d1 } = createTestDb();
  const day = "2026-12-10";
  const checkInAt = "2026-12-10T06:00:00.000Z";
  d1.db.exec(
    "CREATE TABLE audit (id TEXT PRIMARY KEY, employee_id TEXT, timestamp TEXT)",
  );
  d1.db.exec(
    "ALTER TABLE attendance_reporting_facts ADD COLUMN schedule_snapshot_json TEXT; ALTER TABLE attendance_reporting_facts ADD COLUMN data_quality_reason TEXT;",
  );
  d1.db.exec(
    `INSERT INTO employees
      (id,job_number,name,status,location_id,schedule_type,work_start_time,work_end_time,work_days_json,created_at)
     VALUES ('emp-recovery','900','Recovery employee','active','main','ADMIN','08:00','17:00','[0,1,2,3,4]','2026-01-01T00:00:00.000Z')`,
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
  assert.deepEqual(processed, { processed: 1, succeeded: 1, failed: 0 });

  const fact = d1.db.prepare(
    "SELECT status,check_in_at AS checkInAt,check_out_at AS checkOutAt FROM attendance_reporting_facts WHERE attendance_day=? AND employee_id=?",
  ).get(day, "emp-recovery") as any;
  assert.ok(fact);
  assert.equal(fact.checkInAt, checkInAt);
  assert.equal(fact.checkOutAt, null);

  const repeated = await enqueueMissingAttendanceFactRebuilds({ DB: DB as any }, 10);
  assert.deepEqual(repeated, { scanned: 0, queued: 0 });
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
  assert.deepEqual(result, { processed: 1, succeeded: 0, failed: 1 });
  const status = await getAttendanceDerivativeRebuildStatus({ DB: DB as any });
  assert.equal(status.available, true);
  assert.equal(status.outstanding, 1);
  assert.equal(status.failed, 1);
  const row = d1.db.prepare(
    "SELECT status,attempts,last_error,available_at FROM attendance_derivative_rebuild_queue WHERE id='queue-1'",
  ).get() as any;
  assert.equal(row.status, "FAILED");
  assert.equal(row.attempts, 1);
  assert.equal(row.last_error, "RAW_EVENT_NOT_FOUND");
  assert.ok(String(row.available_at) > now);
});
