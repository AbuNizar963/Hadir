import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeScheduleForAssignment,
  validateSchedule,
} from "../../src/enterprise/schedules";
import type { WorkSchedule } from "../../src/enterprise/types";

const rotationSchedule: WorkSchedule = {
  kind: "ROTATION",
  workDays: [],
  segments: [{ start: "09:00", end: "09:00" }],
  graceMinutes: 10,
  rotation: {
    anchorDate: "2026-01-01",
    onDays: 4,
    offDays: 4,
    startTime: "09:00",
    shiftDurationMinutes: 5760,
  },
};

test("normalizes omitted daily-attendance fields from employee settings", () => {
  const normalized = normalizeScheduleForAssignment(rotationSchedule, {
    dailyAttendanceEnabled: 0,
    dailyAttendanceTime: null,
    dailyAttendanceGraceMinutes: 0,
  });
  assert.deepEqual(normalized.rotation, {
    ...rotationSchedule.rotation,
    dailyAttendanceEnabled: false,
    dailyAttendanceTime: null,
    dailyAttendanceGraceMinutes: 0,
  });
  assert.deepEqual(validateSchedule(normalized), []);
});

test("preserves explicit daily-attendance values over employee defaults", () => {
  const normalized = normalizeScheduleForAssignment({
    ...rotationSchedule,
    rotation: {
      ...rotationSchedule.rotation!,
      dailyAttendanceEnabled: true,
      dailyAttendanceTime: "12:30",
      dailyAttendanceGraceMinutes: 15,
    },
  }, {
    dailyAttendanceEnabled: false,
    dailyAttendanceTime: null,
    dailyAttendanceGraceMinutes: 0,
  });
  assert.equal(normalized.rotation?.dailyAttendanceEnabled, true);
  assert.equal(normalized.rotation?.dailyAttendanceTime, "12:30");
  assert.equal(normalized.rotation?.dailyAttendanceGraceMinutes, 15);
  assert.deepEqual(validateSchedule(normalized), []);
});

test("rejects an enabled daily-attendance rule without a checkpoint time", () => {
  const normalized = normalizeScheduleForAssignment(rotationSchedule, {
    dailyAttendanceEnabled: true,
    dailyAttendanceTime: null,
    dailyAttendanceGraceMinutes: 5,
  });
  assert.ok(
    validateSchedule(normalized).some(
      (issue) => issue.code === "ROTATION_DAILY_ATTENDANCE_TIME_REQUIRED",
    ),
  );
});

test("normalization does not change fixed schedules", () => {
  const fixed: WorkSchedule = {
    kind: "FIXED",
    workDays: [0, 1, 2, 3, 4],
    segments: [{ start: "09:00", end: "17:00" }],
    graceMinutes: 10,
  };
  assert.deepEqual(normalizeScheduleForAssignment(fixed), fixed);
});

test("fails closed when employee attendance defaults are unavailable", () => {
  assert.throws(
    () => normalizeScheduleForAssignment(rotationSchedule),
    /ROTATION_DAILY_ATTENDANCE_DEFAULTS_MISSING/,
  );
});
