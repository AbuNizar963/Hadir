import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import {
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
