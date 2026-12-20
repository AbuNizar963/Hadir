import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyHistoricalScheduleAssignment,
  resolveEmployeeStatusOnDay,
} from "../../src/attendance-engine";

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


test("historical employment status never falls back to today's status without lifecycle evidence", () => {
  assert.equal(resolveEmployeeStatusOnDay([], "2026-03-01", "active", "2026-12-20"), "unverified");
  assert.equal(resolveEmployeeStatusOnDay([], "2026-12-20", "active", "2026-12-20"), "active");
});

test("hire and rehire events become active only on their effective dates", () => {
  const hire = [{
    id: "hire-1",
    eventType: "HIRE",
    effectiveDate: "2026-03-10",
    createdAt: "2026-03-10T08:00:00.000Z",
  }];
  assert.equal(resolveEmployeeStatusOnDay(hire, "2026-03-09", "active", "2026-12-20"), "suspended");
  assert.equal(resolveEmployeeStatusOnDay(hire, "2026-03-10", "suspended", "2026-12-20"), "active");

  const rehire = [{
    id: "rehire-1",
    eventType: "REHIRE",
    effectiveDate: "2026-05-01",
    createdAt: "2026-05-01T08:00:00.000Z",
  }];
  assert.equal(resolveEmployeeStatusOnDay(rehire, "2026-04-30", "active", "2026-12-20"), "terminated");
  assert.equal(resolveEmployeeStatusOnDay(rehire, "2026-05-01", "terminated", "2026-12-20"), "active");
});

test("historical status before the first suspension remains active despite later termination", () => {
  const events = [
    { id: "suspend-1", eventType: "SUSPEND", effectiveDate: "2026-03-10", createdAt: "2026-03-10T08:00:00.000Z" },
    { id: "terminate-1", eventType: "TERMINATE", effectiveDate: "2026-06-10", createdAt: "2026-06-10T08:00:00.000Z" },
  ];
  assert.equal(resolveEmployeeStatusOnDay(events, "2026-03-09", "terminated", "2026-12-20"), "active");
});

test("a transfer-only ledger does not establish historical employment status", () => {
  const transfer = [{
    id: "transfer-1",
    eventType: "TRANSFER",
    effectiveDate: "2026-04-01",
    createdAt: "2026-04-01T08:00:00.000Z",
  }];
  assert.equal(resolveEmployeeStatusOnDay(transfer, "2026-03-01", "active", "2026-12-20"), "unverified");
});
