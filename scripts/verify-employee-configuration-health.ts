import assert from "node:assert/strict";
import { summarizeEmployeeConfigurationHealth } from "../src/lib/employeeConfigurationHealth";

const health = summarizeEmployeeConfigurationHealth(
  [
    { status: "active", scheduleType: "ROTATION", workStartTime: null, workEndTime: "16:00", rotationStartDate: "2026-01-01" },
    { status: "active", scheduleType: "ROTATION", workStartTime: "25:00", workEndTime: "16:00", rotationStartDate: "2026-01-01" },
    { status: "active", scheduleType: "ROTATION", workStartTime: "08:00", workEndTime: "16:00", rotationStartDate: "2026-02-30" },
    { status: "active", scheduleType: "ROTATION", workStartTime: "08:00", workEndTime: null, rotationStartDate: "2026-01-01", locationId: "main" },
    { status: "active", scheduleType: "ADMIN", locationId: "main" },
    { status: "suspended", scheduleType: "ROTATION", workStartTime: null, rotationStartDate: null },
  ],
  4,
);

assert.deepEqual(health, {
  activeEmployees: 5,
  locationCount: 4,
  unassignedLocationCount: 3,
  locationAssignmentRisk: true,
  incompleteRotationScheduleCount: 4,
  hasWarnings: true,
});

const singleLocation = summarizeEmployeeConfigurationHealth(
  [{ status: "active", scheduleType: "ADMIN", locationId: null }],
  1,
);
assert.equal(singleLocation.unassignedLocationCount, 1);
assert.equal(singleLocation.locationAssignmentRisk, false);

console.log("Employee location and rotation configuration health verified.");

const completeRotation = summarizeEmployeeConfigurationHealth(
  [{
    status: "active",
    scheduleType: "ROTATION",
    workStartTime: "08:00",
    workEndTime: "16:00",
    rotationStartDate: "2026-01-01",
    locationId: "main",
  }],
  4,
);
assert.equal(completeRotation.incompleteRotationScheduleCount, 0);
