import assert from "node:assert/strict";
import test from "node:test";
import { currentShift } from "../../src/attendance-engine-commands";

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
