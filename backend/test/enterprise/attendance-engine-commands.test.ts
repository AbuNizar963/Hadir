import assert from "node:assert/strict";
import test from "node:test";
import {
  currentShift,
  ensureAttendanceDeviceBinding,
} from "../../src/attendance-engine-commands";
import { createTestDb } from "./d1";

test("attendance fallback cannot reserve a device outside an approved rebind target", async () => {
  const { d1 } = createTestDb();
  d1.exec("ALTER TABLE employees ADD COLUMN device_id TEXT");
  d1.exec("ALTER TABLE employees ADD COLUMN device_binding_reset_at TEXT");
  d1.exec(`
    CREATE TABLE device_rebind_authorizations (
      employee_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      approved_at TEXT NOT NULL
    )
  `);
  const approvedDeviceId = "approved-attendance-device";
  const resetAt = "2026-12-17T18:00:00.000Z";
  d1.exec(
    `INSERT INTO employees(
       id,job_number,name,status,device_id,device_binding_reset_at
     ) VALUES(
       'approved-attendance-employee','9017','موظف حضور معتمد','active',NULL,
       '${resetAt}'
     )`,
  );
  d1.exec(
    `INSERT INTO device_rebind_authorizations(
       employee_id,device_id,approved_at
     ) VALUES(
       'approved-attendance-employee','${approvedDeviceId}','${resetAt}'
     )`,
  );

  const employee = {
    id: "approved-attendance-employee",
    deviceId: null,
    deviceBindingResetAt: resetAt,
    deviceBindingAllowedId: approvedDeviceId,
  };
  const rejected = await ensureAttendanceDeviceBinding(
    d1 as any,
    employee,
    "unapproved-attendance-device",
  );
  assert.deepEqual(rejected, {
    allowed: false,
    code: "DEVICE_APPROVED_DEVICE_MISMATCH",
  });

  const unchanged = d1.db.prepare(
    "SELECT employees.device_id AS deviceId, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId FROM employees WHERE id='approved-attendance-employee'",
  ).get() as { deviceId: string | null; allowedDeviceId: string | null };
  assert.equal(unchanged.deviceId, null);
  assert.equal(unchanged.allowedDeviceId, approvedDeviceId);

  const accepted = await ensureAttendanceDeviceBinding(
    d1 as any,
    employee,
    approvedDeviceId,
  );
  assert.deepEqual(accepted, { allowed: true, firstBind: true });

  const enrolled = d1.db.prepare(
    "SELECT employees.device_id AS deviceId, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId, device_binding_reset_at AS resetAt FROM employees WHERE id='approved-attendance-employee'",
  ).get() as {
    deviceId: string | null;
    allowedDeviceId: string | null;
    resetAt: string | null;
  };
  assert.equal(enrolled.deviceId, approvedDeviceId);
  assert.equal(enrolled.allowedDeviceId, approvedDeviceId);
  assert.equal(enrolled.resetAt, resetAt);
});

test("manual reset permits attendance recovery from a stale previous device id", async () => {
  const { d1 } = createTestDb();
  d1.exec("ALTER TABLE employees ADD COLUMN device_id TEXT");
  d1.exec("ALTER TABLE employees ADD COLUMN device_binding_reset_at TEXT");
  d1.exec(`
    CREATE TABLE device_rebind_authorizations (
      employee_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      approved_at TEXT NOT NULL
    )
  `);
  const resetAt = "2026-12-17T18:10:00.000Z";
  d1.exec(
    `INSERT INTO employees(
       id,job_number,name,status,device_id,device_binding_reset_at
     ) VALUES(
       'manual-attendance-employee','9018','موظف فك إداري','active',
       'stale-previous-device','${resetAt}'
     )`,
  );

  const staleDevice = await ensureAttendanceDeviceBinding(
    d1 as any,
    {
      id: "manual-attendance-employee",
      deviceId: "stale-previous-device",
      deviceBindingResetAt: resetAt,
      deviceBindingAllowedId: null,
    },
    "stale-previous-device",
  );
  assert.deepEqual(staleDevice, {
    allowed: false,
    code: "DEVICE_ALREADY_BOUND",
  });

  const result = await ensureAttendanceDeviceBinding(
    d1 as any,
    {
      id: "manual-attendance-employee",
      deviceId: "stale-previous-device",
      deviceBindingResetAt: resetAt,
      deviceBindingAllowedId: null,
    },
    "manual-reset-attendance-device",
  );
  assert.deepEqual(result, { allowed: true, firstBind: true });

  const employee = d1.db.prepare(
    "SELECT device_id AS deviceId, device_binding_reset_at AS resetAt FROM employees WHERE id='manual-attendance-employee'",
  ).get() as { deviceId: string | null; resetAt: string | null };
  assert.equal(employee.deviceId, "manual-reset-attendance-device");
  assert.equal(employee.resetAt, null);

  const subsequentAttendance = await ensureAttendanceDeviceBinding(
    d1 as any,
    {
      id: "manual-attendance-employee",
      deviceId: employee.deviceId,
      deviceBindingResetAt: employee.resetAt,
      deviceBindingAllowedId: null,
    },
    "manual-reset-attendance-device",
  );
  assert.deepEqual(subsequentAttendance, {
    allowed: true,
    firstBind: false,
  });
});

test("administrative overnight shift remains active after local midnight", () => {
  const employee = {
    scheduleType: "ADMIN",
    workStartTime: "22:00",
    workEndTime: "06:00",
    workDays: [0],
  };

  const shift = currentShift(
    employee,
    new Date("2026-12-07T01:00:00.000Z"),
    "UTC",
  );

  assert.equal(shift.kind, "ADMIN");
  assert.equal(shift.isWorkDay, true);
  assert.equal(shift.start.toISOString(), "2026-12-06T22:00:00.000Z");
  assert.equal(shift.end.toISOString(), "2026-12-07T06:00:00.000Z");
});

test("administrative overnight shift closes after its actual checkout time", () => {
  const employee = {
    scheduleType: "ADMIN",
    workStartTime: "22:00",
    workEndTime: "06:00",
    workDays: [0],
  };

  const shift = currentShift(
    employee,
    new Date("2026-12-07T07:00:00.000Z"),
    "UTC",
  );

  assert.equal(shift.isWorkDay, false);
});

test("administrative shifts still use the configured current workday", () => {
  const employee = {
    scheduleType: "ADMIN",
    workStartTime: "08:00",
    workEndTime: "17:00",
    workDays: [1],
  };

  const shift = currentShift(
    employee,
    new Date("2026-12-07T09:00:00.000Z"),
    "UTC",
  );

  assert.equal(shift.isWorkDay, true);
  assert.equal(shift.start.toISOString(), "2026-12-07T08:00:00.000Z");
});
