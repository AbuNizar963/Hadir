import assert from "node:assert/strict";
import {
  getActiveWorkPeriod,
  getEmployeeScheduleStatus,
  getScheduleCountdown,
  getEmployeeWorkPeriod,
} from "../src/lib/schedule";
import type { Employee } from "../src/types";

const base = {
  id: "employee-overnight",
  jobNumber: "1001",
  name: "اختبار المناوبة الليلية",
  pinHash: "",
  status: "active" as const,
  deviceId: null,
  deviceLabel: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  scheduleType: "ADMIN" as const,
  workStartTime: "22:00",
  workEndTime: "06:00",
  workDays: [0],
};

const at = (value: string) => new Date(value);
const mondayEarly = at("2026-12-07T01:00:00.000Z");
const mondayAfterCheckout = at("2026-12-07T07:00:00.000Z");

const activeNightShift = getActiveWorkPeriod(base as Employee, mondayEarly, "UTC");
assert.equal(activeNightShift.kind, "ADMIN");
assert.equal(activeNightShift.isWorkDay, true);
assert.equal(activeNightShift.start?.toISOString(), "2026-12-06T22:00:00.000Z");
assert.equal(activeNightShift.end?.toISOString(), "2026-12-07T06:00:00.000Z");

const activeCountdown = getScheduleCountdown(base as Employee, mondayEarly, "UTC");
assert.equal(activeCountdown.kind, "WORK_END");
assert.equal(activeCountdown.target?.toISOString(), "2026-12-07T06:00:00.000Z");

const restStatus = getEmployeeScheduleStatus(base as Employee, mondayAfterCheckout, "UTC");
assert.equal(restStatus.label, "فترة راحة");

const restCountdown = getScheduleCountdown(base as Employee, mondayAfterCheckout, "UTC");
assert.equal(restCountdown.kind, "REST_UNTIL_MIDNIGHT");
assert.equal(restCountdown.target?.toISOString(), "2026-12-08T00:00:00.000Z");

const missingDays = { ...base, workDays: undefined };
assert.equal(getEmployeeWorkPeriod(missingDays as Employee, at("2026-12-06T10:00:00.000Z"), "UTC").kind, "OFF");

const emptyDays = { ...base, workDays: [] };
assert.equal(getEmployeeWorkPeriod(emptyDays as Employee, at("2026-12-06T10:00:00.000Z"), "UTC").kind, "OFF");

const malformedDays = { ...base, workDays: [0, 7] };
assert.equal(getEmployeeWorkPeriod(malformedDays as Employee, at("2026-12-06T10:00:00.000Z"), "UTC").kind, "INVALID");

const consecutiveDays = { ...base, workDays: [0, 1] };
const betweenConsecutiveShifts = at("2026-12-07T07:00:00.000Z");
const nextShiftCountdown = getScheduleCountdown(consecutiveDays as Employee, betweenConsecutiveShifts, "UTC");
assert.equal(nextShiftCountdown.kind, "NEXT_WORK_START");
assert.equal(nextShiftCountdown.target?.toISOString(), "2026-12-07T22:00:00.000Z");

console.log("Administrative overnight schedule boundaries verified.");
