import { test } from "node:test";
import assert from "node:assert/strict";
import { pairEvents } from "../../src/enterprise/pairing";
import { expandScheduleOccurrences } from "../../src/enterprise/schedules";
import { DEFAULT_POLICY } from "../../src/enterprise/types";
import type {
  EffectiveTimeEvent,
  ScheduleAssignment,
} from "../../src/enterprise/types";

const DAY = "2026-03-02";

function splitAssignment(): ScheduleAssignment {
  return {
    id: "split-pairing-test",
    employeeId: "employee-split",
    effectiveFrom: DAY,
    effectiveTo: null,
    policyVersion: "policy-test",
    createdAt: "2026-03-01T00:00:00.000Z",
    createdBy: "test",
    reason: "split-shift pairing regression",
    schedule: {
      kind: "FIXED",
      timezone: "UTC",
      workDays: [0, 1, 2, 3, 4, 5, 6],
      segments: [
        { start: "08:00", end: "12:00" },
        { start: "14:00", end: "18:00" },
      ],
      earlyCheckInWindowMinutes: 120,
      lateCheckOutWindowMinutes: 135,
    },
  };
}

function occurrences() {
  const result = expandScheduleOccurrences(
    [splitAssignment()],
    DAY,
    DAY,
    "UTC",
  );
  assert.equal(result.length, 2);
  return result;
}

function event(
  eventId: string,
  type: EffectiveTimeEvent["effectiveType"],
  occurredAt: string,
  sequence: number,
): EffectiveTimeEvent {
  return {
    eventId,
    employeeId: "employee-split",
    type,
    occurredAt,
    serverReceivedAt: occurredAt,
    timezone: "UTC",
    source: "DEVICE",
    provenance: { deviceId: "split-pairing-test" },
    idempotencyKey: eventId,
    policyVersion: "policy-test",
    engineVersion: "enterprise-attendance-1.0.1",
    sequence,
    createdAt: occurredAt,
    voided: false,
    amended: false,
    effectiveOccurredAt: occurredAt,
    effectiveType: type,
    corrections: [],
  };
}

test("events wholly inside a split-shift rest gap are not paired as work", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("gap-in", "CHECK_IN", "2026-03-02T12:30:00.000Z", 1),
      event("gap-out", "CHECK_OUT", "2026-03-02T13:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["gap-in", "gap-out"],
  );
  assert.equal(result.shifts.length, 2);
  assert.deepEqual(
    result.shifts.map((shift) => shift.workedMinutes),
    [0, 0],
  );
  assert.deepEqual(
    result.shifts.map((shift) => shift.status),
    ["NO_SHOW", "NO_SHOW"],
  );
});

test("a checkout exactly at the previous segment end closes the previous segment", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("morning-in", "CHECK_IN", "2026-03-02T08:00:00.000Z", 1),
      event("morning-boundary-out", "CHECK_OUT", "2026-03-02T12:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.equal(result.unassigned.length, 0);
  assert.equal(result.shifts[0].status, "COMPLETE");
  assert.equal(result.shifts[0].workedMinutes, 240);
  assert.deepEqual(result.shifts[0].eventIds, [
    "morning-in",
    "morning-boundary-out",
  ]);
  assert.equal(result.shifts[1].workedMinutes, 0);
});

test("a check-in exactly at the previous segment end is not counted as work in the rest gap", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("boundary-in", "CHECK_IN", "2026-03-02T12:00:00.000Z", 1),
      event("boundary-out", "CHECK_OUT", "2026-03-02T13:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["boundary-in", "boundary-out"],
  );
  assert.deepEqual(
    result.shifts.map((shift) => shift.workedMinutes),
    [0, 0],
  );
});

test("a gap-local check-in prevents its checkout from extending the previous segment", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("morning-in", "CHECK_IN", "2026-03-02T08:00:00.000Z", 1),
      event("gap-in", "CHECK_IN", "2026-03-02T12:30:00.000Z", 2),
      event("gap-out", "CHECK_OUT", "2026-03-02T13:00:00.000Z", 3),
    ],
    new Date("2026-03-02T13:30:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["gap-in", "gap-out"],
  );
  assert.equal(result.shifts[0].status, "OPEN");
  assert.equal(result.shifts[0].workedMinutes, 0);
  assert.equal(result.shifts[1].status, "SCHEDULED");
  assert.equal(result.shifts[1].workedMinutes, 0);
});

test("a checkout in the rest gap can close a previously opened segment when no gap check-in exists", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("morning-in", "CHECK_IN", "2026-03-02T08:00:00.000Z", 1),
      event("morning-late-out", "CHECK_OUT", "2026-03-02T12:20:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.equal(result.unassigned.length, 0);
  assert.equal(result.shifts[0].status, "COMPLETE");
  assert.equal(result.shifts[0].workedMinutes, 260);
  assert.deepEqual(result.shifts[0].eventIds, [
    "morning-in",
    "morning-late-out",
  ]);
  assert.equal(result.shifts[1].workedMinutes, 0);
});

test("a gap-local early arrival is not silently reassigned to the next segment", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("gap-early-in", "CHECK_IN", "2026-03-02T13:30:00.000Z", 1),
      event("afternoon-out", "CHECK_OUT", "2026-03-02T18:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["gap-early-in"],
  );
  assert.equal(result.shifts[1].workedMinutes, 0);
  assert.ok(
    result.shifts[1].exceptions.some(
      (item) => item.code === "CHECK_OUT_WITHOUT_CHECK_IN",
    ),
  );
});

test("a completed unassigned gap pair does not suppress a later valid next-segment arrival", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("gap-in", "CHECK_IN", "2026-03-02T12:30:00.000Z", 1),
      event("gap-out", "CHECK_OUT", "2026-03-02T13:00:00.000Z", 2),
      event("afternoon-early-in", "CHECK_IN", "2026-03-02T13:55:00.000Z", 3),
      event("afternoon-out", "CHECK_OUT", "2026-03-02T18:00:00.000Z", 4),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["gap-in", "gap-out"],
  );
  assert.equal(result.shifts[1].status, "COMPLETE");
  assert.equal(result.shifts[1].workedMinutes, 245);
  assert.deepEqual(result.shifts[1].eventIds, [
    "afternoon-early-in",
    "afternoon-out",
  ]);
});

test("short early arrival within grace at the next segment remains supported", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("afternoon-early-in", "CHECK_IN", "2026-03-02T13:55:00.000Z", 1),
      event("afternoon-out", "CHECK_OUT", "2026-03-02T18:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.equal(result.unassigned.length, 0);
  assert.equal(result.shifts[1].status, "COMPLETE");
  assert.equal(result.shifts[1].workedMinutes, 245);
});

test("gap early arrival respects the smaller schedule-specific window", () => {
  const assignment = splitAssignment();
  assignment.schedule.earlyCheckInWindowMinutes = 2;
  const limitedOccurrences = expandScheduleOccurrences(
    [assignment],
    DAY,
    DAY,
    "UTC",
  );
  const result = pairEvents(
    limitedOccurrences,
    [
      event("limited-early-in", "CHECK_IN", "2026-03-02T13:55:00.000Z", 1),
      event("limited-afternoon-out", "CHECK_OUT", "2026-03-02T18:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["limited-early-in"],
  );
  assert.equal(result.shifts[1].workedMinutes, 0);
});

test("late checkout in a rest gap respects the schedule checkout window", () => {
  const assignment = splitAssignment();
  assignment.schedule.lateCheckOutWindowMinutes = 10;
  const limitedOccurrences = expandScheduleOccurrences(
    [assignment],
    DAY,
    DAY,
    "UTC",
  );
  const result = pairEvents(
    limitedOccurrences,
    [
      event("morning-in", "CHECK_IN", "2026-03-02T08:00:00.000Z", 1),
      event("too-late-out", "CHECK_OUT", "2026-03-02T12:20:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.deepEqual(
    result.unassigned.map((item) => item.eventId),
    ["too-late-out"],
  );
  assert.equal(result.shifts[0].status, "OPEN");
  assert.equal(result.shifts[0].workedMinutes, 0);
});

test("early check-in before the first segment remains supported", () => {
  const result = pairEvents(
    occurrences(),
    [
      event("early-morning-in", "CHECK_IN", "2026-03-02T07:30:00.000Z", 1),
      event("morning-out", "CHECK_OUT", "2026-03-02T12:00:00.000Z", 2),
    ],
    new Date("2026-03-02T20:00:00.000Z"),
    DEFAULT_POLICY,
  );

  assert.equal(result.unassigned.length, 0);
  assert.equal(result.shifts[0].status, "COMPLETE");
  assert.equal(result.shifts[0].workedMinutes, 270);
});
