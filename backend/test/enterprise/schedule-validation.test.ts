import { test } from "node:test";
import assert from "node:assert/strict";
import { validateEmployeeSchedule } from "../../src/schedule-validation";

const admin = {
  scheduleType: "ADMIN",
  workStartTime: "08:00",
  workEndTime: "17:00",
  workDays: [0, 1, 2, 3, 4],
};
const rotation = {
  scheduleType: "ROTATION",
  workStartTime: "09:00",
  workEndTime: "17:00",
  rotationStartDate: "2026-12-01",
  rotationDaysOn: 4,
  rotationDaysOff: 4,
};

test("accepts complete administrative and rotation schedules", () => {
  assert.deepEqual(validateEmployeeSchedule(admin), { ok: true });
  assert.deepEqual(validateEmployeeSchedule(rotation), { ok: true });
});

test("rejects invalid or missing clock times", () => {
  assert.equal(validateEmployeeSchedule({ ...admin, workStartTime: null }).ok, false);
  assert.equal(validateEmployeeSchedule({ ...admin, workEndTime: "25:00" }).ok, false);
});

test("rejects invalid rotation dates and cycle lengths", () => {
  assert.equal(validateEmployeeSchedule({ ...rotation, rotationStartDate: "2026-02-30" }).ok, false);
  assert.equal(validateEmployeeSchedule({ ...rotation, rotationDaysOn: 0 }).ok, false);
  assert.equal(validateEmployeeSchedule({ ...rotation, rotationDaysOff: 32 }).ok, false);
});

test("accepts an explicitly empty administrative workweek but rejects malformed days", () => {
  assert.deepEqual(validateEmployeeSchedule({ ...admin, workDays: [] }), { ok: true });
  assert.equal(validateEmployeeSchedule({ ...admin, workDays: [0, 8] }).ok, false);
});

test("uses the persisted administrative workweek when a patch omits it", () => {
  assert.deepEqual(
    validateEmployeeSchedule({
      ...admin,
      workDays: undefined,
      workDaysJson: "[0,1,2,3,4]",
    }),
    { ok: true },
  );
});
 
test("rejects explicit null values instead of validating stale persisted values", () => {
  assert.equal(
    validateEmployeeSchedule({ ...admin, workStartTime: null }).ok,
    false,
  );
  assert.equal(
    validateEmployeeSchedule({ ...rotation, rotationStartDate: null }).ok,
    false,
  );
  assert.equal(
    validateEmployeeSchedule({ ...admin, scheduleType: null }).ok,
    false,
  );
});

test("rejects malformed persisted administrative workday JSON", () => {
  assert.equal(
    validateEmployeeSchedule({
      ...admin,
      workDays: undefined,
      workDaysJson: "{invalid",
    }).ok,
    false,
  );
});
