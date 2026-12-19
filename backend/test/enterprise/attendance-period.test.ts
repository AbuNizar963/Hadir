import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dateKey,
  getAttendanceShiftForDay,
  getAdministrativeWorkDays,
  isAdministrativeWorkDaysConfigurationValid,
  getRotationScheduleConfiguration,
  localDateTime,
} from "../../src/attendance-period";
import { DEFAULT_SYSTEM_TIME_ZONE } from "../../src/system-timezone";
import { isRotationVisibleDay } from "../../src/attendance-engine";

test("attendance period defaults to the canonical system timezone", () => {
  assert.equal(DEFAULT_SYSTEM_TIME_ZONE, "Asia/Damascus");
  assert.equal(dateKey(new Date("2026-03-02T22:30:00.000Z")), "2026-03-03");
});

test("attendance period resolves default wall-clock times in the canonical zone", () => {
  assert.equal(
    localDateTime("2026-03-03", "01:30").toISOString(),
    "2026-03-02T22:30:00.000Z",
  );
});

test("attendance period honors an explicitly configured timezone", () => {
  assert.equal(
    dateKey(new Date("2026-03-02T22:30:00.000Z"), "UTC"),
    "2026-03-02",
  );
});

test("rotation schedule configuration requires a real start date and valid start and end times", () => {
  const base = {
    scheduleType: "ROTATION",
    rotationStartDate: "2026-12-01",
    workStartTime: "08:00",
    workEndTime: "16:00",
    rotationDaysOn: 7,
    rotationDaysOff: 7,
  };

  assert.ok(getRotationScheduleConfiguration(base));
  assert.equal(
    getRotationScheduleConfiguration({ ...base, workStartTime: null }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, workStartTime: "25:00" }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, workEndTime: null }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, workEndTime: "25:00" }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, rotationStartDate: "2026-02-30" }),
    null,
  );
});

test("rotation schedule configuration rejects non-finite or out-of-range cycle values", () => {
  const base = {
    rotationStartDate: "2026-12-01",
    workStartTime: "08:00",
    workEndTime: "16:00",
    rotationDaysOn: 7,
    rotationDaysOff: 7,
  };

  assert.equal(
    getRotationScheduleConfiguration({ ...base, rotationDaysOn: Number.NaN }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, rotationDaysOn: 0 }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, rotationDaysOn: 7.5 }),
    null,
  );
  assert.equal(
    getRotationScheduleConfiguration({ ...base, rotationDaysOff: 32 }),
    null,
  );
});

test("daily rotation shift is invalid rather than inventing a 09:00 start when configuration is incomplete", () => {
  const shift = getAttendanceShiftForDay(
    {
      scheduleType: "ROTATION",
      rotationStartDate: "2026-12-01",
      workStartTime: null,
      rotationDaysOn: 7,
      rotationDaysOff: 7,
    },
    "2026-12-11",
  );

  assert.equal(shift.isWorkDay, false);
  assert.equal(shift.kind, "ROTATION");
  assert.equal(shift.start.toISOString(), "2026-12-10T21:00:00.000Z");
  assert.equal(shift.end.getTime(), shift.start.getTime());
});


test("daily administrative shift is invalid rather than inventing default hours", () => {
  const shift = getAttendanceShiftForDay(
    {
      scheduleType: "ADMIN",
      workStartTime: null,
      workEndTime: null,
      workDaysJson: "[0,1,2,3,4]",
    },
    "2026-12-11",
  );

  assert.equal(shift.isWorkDay, false);
  assert.equal(shift.kind, "ADMIN");
  assert.equal(shift.start.toISOString(), "2026-12-10T21:00:00.000Z");
  assert.equal(shift.end.getTime(), shift.start.getTime());
});

test("reports keep employees with invalid rotation schedules visible for correction", () => {
  assert.equal(
    isRotationVisibleDay(
      {
        scheduleType: "ROTATION",
        rotationStartDate: "2026-12-01",
        workStartTime: null,
        rotationDaysOn: 7,
        rotationDaysOff: 7,
      } as any,
      "2026-12-11",
      "Asia/Damascus",
      new Date("2026-12-11T09:00:00.000Z"),
    ),
    true,
  );
});
test("an explicitly empty administrative workweek remains a rest schedule", () => {
  const shift = getAttendanceShiftForDay(
    {
      scheduleType: "ADMIN",
      workStartTime: "08:00",
      workEndTime: "17:00",
      workDaysJson: "[]",
    },
    "2026-12-13",
  );

  assert.equal(shift.kind, "ADMIN");
  assert.equal(shift.isWorkDay, false);
});

test("administrative workday parsing does not turn malformed JSON into Sunday-Thursday", () => {
  const shift = getAttendanceShiftForDay(
    {
      scheduleType: "ADMIN",
      workStartTime: "08:00",
      workEndTime: "17:00",
      workDaysJson: "{invalid",
    },
    "2026-12-13",
  );

  assert.equal(shift.kind, "ADMIN");
  assert.equal(shift.isWorkDay, false);
});

test("backend consumers share strict administrative workday normalization", () => {
  assert.deepEqual(
    getAdministrativeWorkDays({ workDaysJson: "[0,1,1,6,8,-1,null,\"2\"]" }),
    [],
  );
  assert.deepEqual(getAdministrativeWorkDays({ workDaysJson: "[]" }), []);
  assert.deepEqual(
    getAdministrativeWorkDays({ workDaysJson: "{invalid" }),
    [],
  );
  assert.equal(
    isAdministrativeWorkDaysConfigurationValid({ workDaysJson: "[0,1,1,6,8,-1,null,\"2\"]" }),
    false,
  );
});

test("administrative workday parser accepts API employee shape as well as database rows", () => {
  assert.deepEqual(
    getAdministrativeWorkDays({ workDays: [0, 1, 4] }),
    [0, 1, 4],
  );
  assert.deepEqual(
    getAdministrativeWorkDays({ workDays: [], workDaysJson: "[0,1,2]" }),
    [],
  );
});


test("administrative workday configuration distinguishes an empty week from corrupt data", () => {
  assert.equal(isAdministrativeWorkDaysConfigurationValid({ workDaysJson: "[]" }), true);
  assert.equal(isAdministrativeWorkDaysConfigurationValid({ workDaysJson: "{invalid" }), false);
  assert.equal(isAdministrativeWorkDaysConfigurationValid({ workDaysJson: "[0,1,8]" }), false);
  assert.equal(isAdministrativeWorkDaysConfigurationValid({ workDays: [] }), true);
  assert.equal(isAdministrativeWorkDaysConfigurationValid({ workDays: [0, 1, "2"] }), false);
});
