import { test } from "node:test";
import assert from "node:assert/strict";
import { applyHistoricalScheduleAssignment } from "../../src/attendance-engine";

const currentEmployee = {
  id: "employee-1",
  name: "موظف الاختبار",
  jobNumber: "100",
  status: "active",
  scheduleType: "ADMIN",
  workStartTime: "09:00",
  workEndTime: "17:00",
  workDaysJson: "[0,1,2,3,4]",
  rotationStartDate: null,
  rotationDaysOn: 4,
  rotationDaysOff: 4,
  rotationDailyAttendanceEnabled: 0,
  rotationDailyAttendanceTime: null,
  rotationDailyAttendanceGraceMinutes: 0,
  gracePeriodMinutes: 10,
  isVip: 0,
  autoCheckIn: 0,
  autoCheckOut: 0,
};

test("historical fixed schedule replaces mutable current schedule fields", () => {
  const historical = applyHistoricalScheduleAssignment(
    currentEmployee,
    JSON.stringify({
      kind: "FIXED",
      workDays: [0, 1, 2, 3, 4, 5],
      segments: [{ start: "07:30", end: "15:30" }],
      graceMinutes: 5,
    }),
  );

  assert.equal(historical.scheduleType, "ADMIN");
  assert.equal(historical.workStartTime, "07:30");
  assert.equal(historical.workEndTime, "15:30");
  assert.equal(historical.workDaysJson, "[0,1,2,3,4,5]");
  assert.equal(historical.gracePeriodMinutes, 5);
  assert.equal(currentEmployee.workStartTime, "09:00");
});

test("historical rotation schedule restores its effective anchor and cycle", () => {
  const historical = applyHistoricalScheduleAssignment(
    currentEmployee,
    JSON.stringify({
      kind: "ROTATION",
      workDays: [],
      segments: [{ start: "06:00", end: "06:00" }],
      rotation: {
        anchorDate: "2025-01-03",
        onDays: 6,
        offDays: 3,
        startTime: "06:00",
        shiftDurationMinutes: 8640,
        dailyAttendanceEnabled: true,
        dailyAttendanceTime: "12:15",
        dailyAttendanceGraceMinutes: 25,
      },
      graceMinutes: 7,
    }),
  );

  assert.equal(historical.scheduleType, "ROTATION");
  assert.equal(historical.rotationStartDate, "2025-01-03");
  assert.equal(historical.rotationDaysOn, 6);
  assert.equal(historical.rotationDaysOff, 3);
  assert.equal(historical.workStartTime, "06:00");
  assert.equal(historical.gracePeriodMinutes, 7);
  assert.equal(historical.rotationDailyAttendanceEnabled, 1);
  assert.equal(historical.rotationDailyAttendanceTime, "12:15");
  assert.equal(historical.rotationDailyAttendanceGraceMinutes, 25);
});

test("invalid historical schedule snapshots do not overwrite employee fields", () => {
  const malformed = applyHistoricalScheduleAssignment(
    currentEmployee,
    JSON.stringify({
      kind: "FIXED",
      workDays: [0, 1, 8],
      segments: [{ start: "99:00", end: "17:00" }],
    }),
  );

  assert.deepEqual(malformed, currentEmployee);
  assert.deepEqual(
    applyHistoricalScheduleAssignment(currentEmployee, "{broken-json"),
    currentEmployee,
  );
});
