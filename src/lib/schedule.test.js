import assert from "node:assert/strict";
import test from "node:test";
import { getCalendarDayKey, isEmployeeScheduledOnDate } from "./schedule.ts";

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
  assert.equal(isEmployeeScheduledOnDate(admin(), "2024-01-01", "UTC"), true);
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

test("ROTATION appears on every work date and excludes the handover date", () => {
  const employee = rotation();
  assert.equal(isEmployeeScheduledOnDate(employee, "2023-12-31", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-01", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-02", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-03", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-04", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-05", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-06", "UTC"), true);
});

test("ROTATION roster eligibility handles a shift starting late in the local day", () => {
  const employee = rotation({ workStartTime: "22:00", workEndTime: "06:00" });
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-01", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-02", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-03", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-04", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-05", "UTC"), true);
  assert.equal(isEmployeeScheduledOnDate(employee, "2024-01-06", "UTC"), true);
});

test("ROTATION handover day shows only the incoming employee", () => {
  const outgoing = rotation({
    rotationStartDate: "2026-12-11",
    workStartTime: "09:00",
    workEndTime: "09:00",
    rotationDaysOn: 4,
    rotationDaysOff: 4,
  });
  const incoming = rotation({
    rotationStartDate: "2026-12-15",
    workStartTime: "09:00",
    workEndTime: "09:00",
    rotationDaysOn: 3,
    rotationDaysOff: 3,
  });

  for (const day of ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]) {
    assert.equal(isEmployeeScheduledOnDate(outgoing, day, "Asia/Riyadh"), true);
  }
  assert.equal(isEmployeeScheduledOnDate(outgoing, "2026-12-15", "Asia/Riyadh"), false);
  assert.equal(isEmployeeScheduledOnDate(incoming, "2026-12-15", "Asia/Riyadh"), true);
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
  assert.equal(isEmployeeScheduledOnDate({ scheduleType: "UNKNOWN" }, "2024-01-01", "UTC"), false);
  assert.equal(isEmployeeScheduledOnDate(null, "2024-01-01", "UTC"), false);
});


test("calendar day keys follow the configured organization timezone at month boundaries", () => {
  const instant = new Date("2026-12-31T22:30:00.000Z");

  assert.equal(getCalendarDayKey(instant, "Asia/Damascus"), "2027-01-01");
  assert.equal(getCalendarDayKey(instant, "America/Los_Angeles"), "2026-12-31");
  assert.equal(getCalendarDayKey("2026-12-31", "Asia/Damascus"), "2026-12-31");
  assert.equal(getCalendarDayKey(instant, "Invalid/TimeZone"), null);
});
