import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { runAutomaticAttendance } from "../../src/attendance-engine-automatic-commands";

function addEmployee(
  db: ReturnType<typeof createTestDb>,
  employee: {
    id: string;
    scheduleType: "ROTATION" | "ADMIN";
    rotationStartDate?: string;
    rotationDaysOn?: number;
    rotationDaysOff?: number;
    workDaysJson?: string;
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
      '09:00','09:00','${employee.workDaysJson || "[0,1,2,3,4,5,6]"}',1,1,1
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
