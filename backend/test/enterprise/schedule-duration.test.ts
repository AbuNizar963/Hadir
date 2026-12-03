import { test } from "node:test";
import assert from "node:assert/strict";
import { expandScheduleOccurrences } from "../../src/enterprise/schedules";
import type { ScheduleAssignment } from "../../src/enterprise/types";

function rotationAssignment(durationMinutes: number): ScheduleAssignment {
  return {
    id: `rotation-${durationMinutes}`,
    employeeId: "employee-long-shift",
    effectiveFrom: "2026-03-01",
    effectiveTo: null,
    policyVersion: "policy-test",
    createdAt: "2026-02-01T00:00:00.000Z",
    createdBy: "test",
    reason: "long-duration regression test",
    schedule: {
      kind: "ROTATION",
      timezone: "Asia/Damascus",
      workDays: [],
      segments: [{ start: "08:00" }],
      rotation: {
        anchorDate: "2026-03-01",
        onDays: 1,
        offDays: 5,
        startTime: "08:00",
        shiftDurationMinutes: durationMinutes,
      },
    },
  };
}

for (const durationMinutes of [36 * 60, 96 * 60, 7 * 24 * 60]) {
  test(`rotation schedule preserves ${durationMinutes / 60}-hour shift duration`, () => {
    const [occurrence] = expandScheduleOccurrences(
      [rotationAssignment(durationMinutes)],
      "2026-03-01",
      "2026-03-01",
      "Asia/Damascus",
    );
    assert.ok(occurrence, "expected one occurrence for the rotation anchor date");
    assert.equal(occurrence.scheduledMinutes, durationMinutes);
    assert.equal(
      occurrence.end.getTime() - occurrence.start.getTime(),
      durationMinutes * 60_000,
    );
  });
}
