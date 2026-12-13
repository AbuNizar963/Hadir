import assert from "node:assert/strict";
import test from "node:test";
import { isEmployeeScheduledOnDate } from "./schedule.ts";

const admin = (overrides = {}) => ({
  scheduleType: "ADMIN",
  workStartTime: "09:00",
  workEndTime: "17:00",
  workDays: [1], // Monday
  ...overrides,
});

const rotation = (overrides = {}) => ({
  scheduleType: "ROTATION",
  rotationStartDate: "2024-01-01",
  workStartTime: "15:00",
  workEndTime: "23:00",
  rotationDaysOn: 2,
  rotationDaysOff: 2,
  ...overrides,
});

test("ADMIN eligibility is based on the whole local calendar day, not the instant's hour", () => {
  assert.equal(
    isEmployeeScheduledOnDate(
      admin({ workStartTime: "15:00", workEndTime: "19:00" }),
      new Date("2024-01-01T00:01:00.000Z"),
      "UTC",
    ),
    true,
  );
  assert.equal(
    isEmployeeScheduledOnDate(admin(), "2024-01-01", "UTC"),
    true,
  );
});

test("ADMIN respects configured weekdays", () => {
  assert.equal(isEmployeeScheduledOnDate(admin(), "2024-01-02", "UTC"), false);
  assert.equal(
    isEmployeeScheduledOnDate(
      admin({ workDays: [2] }),
      new Date("2024-01-01T22:00:00.000Z"),
      "Asia/Riyadh",
    ),
    true,
  );
});

test("ADMIN overnight shifts include the following calendar day", () => {
  const employee = admin({ workStartTime: "22:00", workEndTime: "06:00" });
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-01", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-02", "UTC"), true);
  assert.equal(
    isEmployeeScheduledOnDate(
      admin({ workStartTime: "09:00", workEndTime: "17:00" }),
      "2024-01-02",
      "UTC",
    ),
    false,
  );
});

test("ROTATION respects its start date and on/off cycle, including the start date after noon", () => {
  const employee = rotation();
  assert.equal(isEmployeeScheduledOnDate(employee, "2023-12-31", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-01", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-02", "UTC"), true);
  // The two-day work block ends at 15:00 on the first rest day.
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-03", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-04", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-05", "UTC"), true);\n  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-06", "UTC"), false);
});

test("invalid dates, schedules, and time zones fail closed", () => {
  assert.equal(isEmployeeScheduledOnDate(admin(), "2024-02-30", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(admin(), new Date(Number.NaN), "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(admin(), "2024-01-01", "Not/A_Time_Zone"), false);
  assert.equal(
    isEmployeeScheduledOnDate(admin({ workStartTime: "9:00" }), "2024-01-01", "UTC"),
    false,
  );
  assert.equal(
    isEmployeeScheduledOnDate(admin({ workDays: [1, 7] }), "2024-01-01", "UTC"),
    false,
  );
  assert.equal(
    isEmployeeScheduledOnDate(rotation({ rotationStartDate: "2024-02-30" }), "2024-01-01", "UTC"),
    false,
  );
  assert.equal(
    isEmployeeScheduledOnDate(rotation({ rotationDaysOn: 2.5 }), "2024-01-01", "UTC"),
    false,
  );
  assert.equal(
    isEmployeeScheduledOnDate({ scheduleType: "UNKNOWN" }, "2024-01-01", "UTC"),
    false,
  );
  assert.equal(isEmployeeScheduledOnDate(null, "2024-01-01", "UTC"), false);
});

\ntest("ROTATION roster eligibility is limited to the local start date, including late starts", () => {
  const employee = rotation({ workStartTime: "22:00", workEndTime: "06:00" });
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-01", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-02", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-03", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-04", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-05", "UTC"), true);
});
