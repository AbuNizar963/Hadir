import { test } from "node:test";
import assert from "node:assert/strict";
import { expandScheduleOccurrences } from "../../src/enterprise/schedules";
import { assignEventToOccurrence, pairEvents } from "../../src/enterprise/pairing";
import { DEFAULT_POLICY } from "../../src/enterprise/types";
import type { EffectiveTimeEvent } from "../../src/enterprise/types";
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

for (const durationMinutes of [24 * 60, 36 * 60, 48 * 60, 72 * 60, 96 * 60, 7 * 24 * 60]) {
  test(`rotation schedule preserves ${durationMinutes / 60}-hour shift duration`, () => {
    const occurrence = expandScheduleOccurrences(
      [rotationAssignment(durationMinutes)],
      "2026-03-01",
      "2026-03-01",
      "Asia/Damascus",
    ).find((item) => item.date === "2026-03-01");
    assert.ok(occurrence, "expected one occurrence for the rotation anchor date");
    assert.equal(occurrence.scheduledMinutes, durationMinutes);
    assert.equal(
      occurrence.end.getTime() - occurrence.start.getTime(),
      durationMinutes * 60_000,
    );

    const event = (eventId: string, type: "CHECK_IN" | "CHECK_OUT", at: Date): EffectiveTimeEvent => ({
      eventId,
      employeeId: "employee-long-shift",
      type,
      occurredAt: at.toISOString(),
      serverReceivedAt: at.toISOString(),
      timezone: "Asia/Damascus",
      source: "DEVICE",
      provenance: { deviceId: "test-device" },
      idempotencyKey: eventId,
      policyVersion: "policy-test",
      engineVersion: "enterprise-attendance-1.0.0",
      sequence: type === "CHECK_IN" ? 1 : 2,
      createdAt: at.toISOString(),
      voided: false,
      amended: false,
      effectiveOccurredAt: at.toISOString(),
      effectiveType: type,
      corrections: [],
    });
    const paired = pairEvents(
      [occurrence],
      [
        event("long-shift-in", "CHECK_IN", occurrence.start),
        event("long-shift-out", "CHECK_OUT", occurrence.end),
      ],
      new Date(occurrence.end.getTime() + 60_000),
      DEFAULT_POLICY,
    );
    assert.equal(paired.shifts.length, 1);
    assert.equal(paired.shifts[0].status, "COMPLETE");
    assert.equal(paired.shifts[0].workedMinutes, durationMinutes);
  });
}


for (const durationHours of [96, 168]) {
  test(`open ${durationHours}-hour rotations are not overdue before scheduled end`, () => {
    const durationMinutes = durationHours * 60;
    const occurrence = expandScheduleOccurrences(
      [rotationAssignment(durationMinutes)],
      "2026-03-01",
      "2026-03-01",
      "Asia/Damascus",
    ).find((item) => item.date === "2026-03-01");
    assert.ok(occurrence, "expected one occurrence for the rotation anchor date");

    const checkIn: EffectiveTimeEvent = {
      eventId: `open-${durationHours}-in`,
      employeeId: "employee-long-shift",
      type: "CHECK_IN",
      occurredAt: occurrence.start.toISOString(),
      serverReceivedAt: occurrence.start.toISOString(),
      timezone: "Asia/Damascus",
      source: "DEVICE",
      provenance: { deviceId: "test-device" },
      idempotencyKey: `open-${durationHours}-in-key`,
      policyVersion: "policy-test",
      engineVersion: "enterprise-attendance-1.0.1",
      sequence: 1,
      createdAt: occurrence.start.toISOString(),
      voided: false,
      amended: false,
      effectiveOccurredAt: occurrence.start.toISOString(),
      effectiveType: "CHECK_IN",
      corrections: [],
    };
    const statusAt = (asOf: Date) =>
      pairEvents([occurrence], [checkIn], asOf, DEFAULT_POLICY).shifts[0].status;

    assert.equal(statusAt(new Date(occurrence.end.getTime() - 60_000)), "OPEN");
    assert.equal(statusAt(new Date(occurrence.end.getTime() + 60_000)), "OPEN");
    assert.equal(statusAt(new Date(occurrence.end.getTime() + 24 * 60 * 60_000 - 60_000)), "OPEN");
    assert.equal(statusAt(new Date(occurrence.end.getTime() + 24 * 60 * 60_000)), "MISSING_CHECK_OUT");
    assert.equal(statusAt(new Date(occurrence.end.getTime() + 72 * 60 * 60_000 - 60_000)), "MISSING_CHECK_OUT");
    assert.equal(statusAt(new Date(occurrence.end.getTime() + 72 * 60 * 60_000)), "OVERDUE_OPEN_SHIFT");
  });
}


test("default late-checkout window stays aligned with Dart when policy grace changes", () => {
  const occurrence = expandScheduleOccurrences(
    [rotationAssignment(8 * 60)],
    "2026-03-01",
    "2026-03-01",
    "Asia/Damascus",
  )[0];
  assert.ok(occurrence);
  const at = new Date(occurrence.end.getTime() + 140 * 60_000);
  const event: EffectiveTimeEvent = {
    eventId: "late-window-default",
    employeeId: "employee-long-shift",
    type: "CHECK_OUT",
    occurredAt: at.toISOString(),
    serverReceivedAt: at.toISOString(),
    timezone: "Asia/Damascus",
    source: "DEVICE",
    provenance: { deviceId: "test-device" },
    idempotencyKey: "late-window-default",
    policyVersion: "policy-test",
    engineVersion: "enterprise-attendance-1.0.1",
    sequence: 2,
    createdAt: at.toISOString(),
    voided: false,
    amended: false,
    effectiveOccurredAt: at.toISOString(),
    effectiveType: "CHECK_OUT",
    corrections: [],
  };
  const customPolicy = { ...DEFAULT_POLICY, overtimeGraceMinutes: 30 };
  assert.equal(assignEventToOccurrence(event, [occurrence], customPolicy), null);
});

test("negative late-checkout window is clamped to zero", () => {
  const assignment = rotationAssignment(8 * 60);
  assignment.schedule.lateCheckOutWindowMinutes = -1;
  const occurrence = expandScheduleOccurrences(
    [assignment],
    "2026-03-01",
    "2026-03-01",
    "Asia/Damascus",
  )[0];
  assert.ok(occurrence);
  const at = occurrence.end;
  const event: EffectiveTimeEvent = {
    eventId: "late-window-boundary",
    employeeId: "employee-long-shift",
    type: "CHECK_OUT",
    occurredAt: at.toISOString(),
    serverReceivedAt: at.toISOString(),
    timezone: "Asia/Damascus",
    source: "DEVICE",
    provenance: { deviceId: "test-device" },
    idempotencyKey: "late-window-boundary",
    policyVersion: "policy-test",
    engineVersion: "enterprise-attendance-1.0.1",
    sequence: 2,
    createdAt: at.toISOString(),
    voided: false,
    amended: false,
    effectiveOccurredAt: at.toISOString(),
    effectiveType: "CHECK_OUT",
    corrections: [],
  };
  assert.equal(assignEventToOccurrence(event, [occurrence], DEFAULT_POLICY)?.occurrenceId, occurrence.occurrenceId);
});


test("worked minutes round fractional minutes consistently with Dart", () => {
  const occurrence = expandScheduleOccurrences(
    [rotationAssignment(8 * 60)],
    "2026-03-01",
    "2026-03-01",
    "Asia/Damascus",
  )[0];
  assert.ok(occurrence);
  const event = (eventId: string, type: "CHECK_IN" | "CHECK_OUT", at: Date): EffectiveTimeEvent => ({
    eventId,
    employeeId: "employee-long-shift",
    type,
    occurredAt: at.toISOString(),
    serverReceivedAt: at.toISOString(),
    timezone: "Asia/Damascus",
    source: "DEVICE",
    provenance: { deviceId: "test-device" },
    idempotencyKey: eventId,
    policyVersion: "policy-test",
    engineVersion: "enterprise-attendance-1.0.1",
    sequence: type === "CHECK_IN" ? 1 : 2,
    createdAt: at.toISOString(),
    voided: false,
    amended: false,
    effectiveOccurredAt: at.toISOString(),
    effectiveType: type,
    corrections: [],
  });
  const paired = pairEvents(
    [occurrence],
    [
      event("rounding-in", "CHECK_IN", occurrence.start),
      event("rounding-out", "CHECK_OUT", new Date(occurrence.start.getTime() + 59_000)),
    ],
    new Date(occurrence.start.getTime() + 60_000),
    DEFAULT_POLICY,
  );
  assert.equal(paired.shifts[0].workedMinutes, 1);
});



test("negative absence delay is clamped to the scheduled start", () => {
  const occurrence = expandScheduleOccurrences(
    [rotationAssignment(8 * 60)],
    "2026-03-01",
    "2026-03-01",
    "Asia/Damascus",
  )[0];
  assert.ok(occurrence);
  const negativePolicy = { ...DEFAULT_POLICY, absenceAfterMinutes: -60 };
  assert.equal(
    pairEvents([occurrence], [], new Date(occurrence.start.getTime() - 60_000), negativePolicy).shifts[0].status,
    "SCHEDULED",
  );
  assert.equal(
    pairEvents([occurrence], [], occurrence.start, negativePolicy).shifts[0].status,
    "NO_SHOW",
  );
});

