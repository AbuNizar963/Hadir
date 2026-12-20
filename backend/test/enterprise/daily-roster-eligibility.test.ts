import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getDailyRosterScheduleEligibleDates,
  validateDailyRosterEmployee,
} from "../../src/daily-roster-eligibility";
import type { ScheduleAssignment } from "../../src/enterprise/types";
import { isActiveDailyRosterEmployee } from "../../../src/lib/dailyRosterSyncSafety";

const oldSchedule: ScheduleAssignment = {
  id: "old-schedule",
  employeeId: "employee-rotation",
  effectiveFrom: "2026-12-15",
  effectiveTo: "2026-12-18",
  schedule: {
    kind: "ROTATION",
    workDays: [0, 1, 2, 3, 4],
    segments: [{ start: "09:00", end: "09:00" }],
    rotation: {
      anchorDate: "2026-12-22",
      onDays: 4,
      offDays: 4,
      startTime: "09:00",
      shiftDurationMinutes: 4 * 24 * 60,
    },
  },
  policyVersion: "p1",
  createdAt: "2026-12-15T00:00:00.000Z",
  createdBy: "owner",
  reason: "الجدول السابق",
};

const newSchedule: ScheduleAssignment = {
  ...oldSchedule,
  id: "new-schedule",
  effectiveFrom: "2026-12-19",
  effectiveTo: null,
  schedule: {
    ...oldSchedule.schedule,
    rotation: {
      anchorDate: "2026-12-18",
      onDays: 3,
      offDays: 3,
      startTime: "09:00",
      shiftDurationMinutes: 3 * 24 * 60,
    },
  },
  reason: "تعديل دورة التناوب",
};

const employee = {
  id: "employee-rotation",
  status: "active",
  specialtiesJson: '["مناوب دوريات"]',
  scheduleType: "ROTATION",
  rotationStartDate: "2026-12-18",
  workStartTime: "09:00",
  workEndTime: "09:00",
  rotationDaysOn: 3,
  rotationDaysOff: 3,
  workDaysJson: "[]",
};

test("a changed rotation anchor remains eligible on its intended first work day", () => {
  const result = validateDailyRosterEmployee(
    employee,
    "مناوب دوريات",
    "2026-12-18",
    [oldSchedule, newSchedule],
    "Asia/Damascus",
  );
  assert.deepEqual(result, { ok: true });
});

test("the updated effective schedule governs dates after its effective start", () => {
  const result = validateDailyRosterEmployee(
    employee,
    "مناوب دوريات",
    "2026-12-19",
    [oldSchedule, newSchedule],
    "Asia/Damascus",
  );
  assert.deepEqual(result, { ok: true });
});

test("the updated rotation anchor does not rewrite earlier historical dates", () => {
  const result = validateDailyRosterEmployee(
    employee,
    "مناوب دوريات",
    "2026-12-17",
    [oldSchedule, newSchedule],
    "Asia/Damascus",
  );
  assert.deepEqual(result, { ok: false, reason: "schedule-ineligible" });
});


test("only active employees remain selectable in the daily roster", () => {
  assert.equal(isActiveDailyRosterEmployee({ status: "active" }), true);
  assert.equal(isActiveDailyRosterEmployee({ status: " ACTIVE " }), true);
  assert.equal(isActiveDailyRosterEmployee({ status: "inactive" }), false);
  assert.equal(isActiveDailyRosterEmployee({ status: "suspended" }), false);
  assert.equal(isActiveDailyRosterEmployee({ status: "terminated" }), false);
  assert.equal(isActiveDailyRosterEmployee(undefined), false);
});

test("archived employees are rejected by daily roster eligibility", () => {
  const archivedEmployee = { ...employee, status: "inactive" };
  assert.deepEqual(
    validateDailyRosterEmployee(
      archivedEmployee,
      "مناوب دوريات",
      "2026-12-22",
      [],
      "Asia/Damascus",
    ),
    { ok: false, reason: "employee-inactive" },
  );
});


test("monthly schedule expansion matches the single-day validator across rotation history", () => {
  const fromDate = "2026-12-01";
  const toDate = "2026-12-31";
  const monthly = getDailyRosterScheduleEligibleDates(
    employee,
    fromDate,
    toDate,
    [oldSchedule, newSchedule],
    "Asia/Damascus",
  );
  const expected: string[] = [];

  for (let day = 1; day <= 31; day += 1) {
    const rosterDate = `2026-12-${String(day).padStart(2, "0")}`;
    const result = validateDailyRosterEmployee(
      employee,
      "مناوب دوريات",
      rosterDate,
      [oldSchedule, newSchedule],
      "Asia/Damascus",
    );
    if (result.ok) expected.push(rosterDate);
  }

  assert.deepEqual([...monthly].sort(), expected);
  assert.equal(monthly.has("2026-12-17"), false);
  assert.equal(monthly.has("2026-12-18"), true);
});

test("monthly schedule expansion preserves overnight overlap and effective schedule boundaries", () => {
  const fixedEmployee = {
    ...employee,
    scheduleType: "ADMIN",
    rotationStartDate: null,
    workStartTime: "22:00",
    workEndTime: "02:00",
    workDaysJson: "[1]",
  };
  const overnightSchedule: ScheduleAssignment = {
    ...oldSchedule,
    id: "overnight-schedule",
    effectiveFrom: "2026-12-01",
    effectiveTo: "2026-12-20",
    schedule: {
      kind: "SPLIT",
      timezone: "Asia/Damascus",
      workDays: [1],
      segments: [{ start: "22:00", end: "02:00" }],
      graceMinutes: 10,
    },
  };
  const nextSchedule: ScheduleAssignment = {
    ...overnightSchedule,
    id: "next-fixed-schedule",
    effectiveFrom: "2026-12-21",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      timezone: "Asia/Damascus",
      workDays: [2, 4],
      segments: [{ start: "08:00", end: "16:00" }],
      graceMinutes: 10,
    },
  };
  const assignments = [overnightSchedule, nextSchedule];
  const monthly = getDailyRosterScheduleEligibleDates(
    fixedEmployee,
    "2026-12-01",
    "2026-12-31",
    assignments,
    "Asia/Damascus",
  );
  const expected: string[] = [];

  for (let day = 1; day <= 31; day += 1) {
    const rosterDate = `2026-12-${String(day).padStart(2, "0")}`;
    const result = validateDailyRosterEmployee(
      fixedEmployee,
      "مناوب دوريات",
      rosterDate,
      assignments,
      "Asia/Damascus",
    );
    if (result.ok) expected.push(rosterDate);
  }

  assert.deepEqual([...monthly].sort(), expected);
  // The Monday overnight shift is anchored on the 7th; its Tuesday
  // continuation is not a second daily-roster assignment.
  assert.equal(monthly.has("2026-12-08"), false);
  assert.equal(monthly.has("2026-12-15"), false);
});

test("monthly legacy rotation eligibility does not include dates before its anchor", () => {
  const legacyRotation = {
    ...employee,
    rotationStartDate: "2026-12-18",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  };
  const monthly = getDailyRosterScheduleEligibleDates(
    legacyRotation,
    "2026-12-01",
    "2026-12-31",
    [],
    "Asia/Damascus",
  );
  const expected: string[] = [];

  for (let day = 1; day <= 31; day += 1) {
    const rosterDate = `2026-12-${String(day).padStart(2, "0")}`;
    const result = validateDailyRosterEmployee(
      legacyRotation,
      "مناوب دوريات",
      rosterDate,
      [],
      "Asia/Damascus",
    );
    if (result.ok) expected.push(rosterDate);
  }

  assert.deepEqual([...monthly].sort(), expected);
  assert.equal(monthly.has("2026-12-17"), false);
});


test("monthly simple fixed schedules use the same effective workdays as single-day checks", () => {
  const fixedEmployee = {
    ...employee,
    scheduleType: "ADMIN",
    rotationStartDate: null,
    workStartTime: "08:00",
    workEndTime: "16:00",
    workDaysJson: "[1,3]",
  };
  const fixedSchedule: ScheduleAssignment = {
    ...oldSchedule,
    id: "simple-fixed-schedule",
    effectiveFrom: "2026-12-01",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      timezone: "Asia/Damascus",
      workDays: [1, 3],
      segments: [{ start: "08:00", end: "16:00" }],
      graceMinutes: 10,
    },
  };
  const monthly = getDailyRosterScheduleEligibleDates(
    fixedEmployee,
    "2026-12-01",
    "2026-12-31",
    [fixedSchedule],
    "Asia/Damascus",
  );
  assert.deepEqual([...monthly].sort(), [
    "2026-12-02",
    "2026-12-07",
    "2026-12-09",
    "2026-12-14",
    "2026-12-16",
    "2026-12-21",
    "2026-12-23",
    "2026-12-28",
    "2026-12-30",
  ]);
});


test("monthly eligibility preserves roster-day overlap for schedules in another time zone", () => {
  const zonedEmployee = {
    ...employee,
    scheduleType: "ADMIN",
    rotationStartDate: null,
    workStartTime: "23:00",
    workEndTime: "23:59",
    workDaysJson: "[1]",
  };
  const zonedSchedule: ScheduleAssignment = {
    ...oldSchedule,
    id: "cross-zone-schedule",
    effectiveFrom: "2026-12-01",
    effectiveTo: null,
    schedule: {
      kind: "FIXED",
      timezone: "America/Los_Angeles",
      workDays: [1],
      segments: [{ start: "23:00", end: "23:59" }],
      graceMinutes: 10,
    },
  };
  const monthly = getDailyRosterScheduleEligibleDates(
    zonedEmployee,
    "2026-12-01",
    "2026-12-31",
    [zonedSchedule],
    "Asia/Damascus",
  );

  assert.deepEqual([...monthly].sort(), [
    "2026-12-08",
    "2026-12-15",
    "2026-12-22",
    "2026-12-29",
  ]);
});
