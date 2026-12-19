import { test } from "node:test";
import assert from "node:assert/strict";
import { validateDailyRosterEmployee } from "../../src/daily-roster-eligibility";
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
