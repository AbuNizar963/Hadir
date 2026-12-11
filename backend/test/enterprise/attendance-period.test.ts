import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dateKey,
  getAttendanceShift,
  getAttendanceShiftForDay,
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


test("four-day rotation remains active until the configured checkout clock time", () => {
  const employee = {
    scheduleType: "ROTATION",
    rotationStartDate: "2026-12-11", // Friday
    workStartTime: "09:00",
    workEndTime: "09:00",
    rotationDaysOn: 4,
    rotationDaysOff: 4,
  };
  const beforeCheckout = localDateTime("2026-12-15", "08:59", "Asia/Damascus");
  const atCheckout = localDateTime("2026-12-15", "09:00", "Asia/Damascus");

  const activeShift = getAttendanceShift(
    employee,
    beforeCheckout,
    "Asia/Damascus",
  );
  assert.equal(activeShift.isWorkDay, true);
  assert.equal(
    activeShift.start.toISOString(),
    localDateTime("2026-12-11", "09:00", "Asia/Damascus").toISOString(),
  );
  assert.equal(
    activeShift.end.toISOString(),
    localDateTime("2026-12-15", "09:00", "Asia/Damascus").toISOString(),
  );

  const restShift = getAttendanceShift(employee, atCheckout, "Asia/Damascus");
  assert.equal(restShift.isWorkDay, false);
  assert.equal(
    restShift.start.toISOString(),
    localDateTime("2026-12-19", "09:00", "Asia/Damascus").toISOString(),
  );
});

test("daily rotation view includes the checkout date only until the shift boundary", () => {
  const employee = {
    scheduleType: "ROTATION",
    rotationStartDate: "2026-12-11", // Friday
    workStartTime: "09:00",
    workEndTime: "09:00",
    rotationDaysOn: 4,
    rotationDaysOff: 4,
  };

  assert.equal(
    getAttendanceShiftForDay(employee, "2026-12-15", "Asia/Damascus").isWorkDay,
    true,
  );
  assert.equal(
    getAttendanceShiftForDay(employee, "2026-12-16", "Asia/Damascus").isWorkDay,
    false,
  );
});
