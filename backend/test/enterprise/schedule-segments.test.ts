import { test } from "node:test";
import assert from "node:assert/strict";
import { expandScheduleOccurrences, validateSchedule } from "../../src/enterprise/schedules";
import type { ScheduleAssignment, WorkSchedule } from "../../src/enterprise/types";

function assignment(schedule: WorkSchedule, effectiveFrom: string): ScheduleAssignment {
  return {
    id: "schedule-segments-test",
    employeeId: "employee-segments",
    effectiveFrom,
    effectiveTo: null,
    policyVersion: "policy-test",
    createdAt: `${effectiveFrom}T00:00:00.000Z`,
    createdBy: "test",
    reason: "schedule segment validation",
    schedule,
  };
}

test("rejects overlapping segments after applying day offsets and overnight ends", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "UTC",
    workDays: [1],
    segments: [
      { start: "22:00", end: "02:00", dayOffset: 0 },
      { start: "01:00", end: "03:00", dayOffset: 1 },
    ],
  };

  const issues = validateSchedule(schedule);
  assert.ok(issues.some((issue) => issue.code === "SEGMENTS_OVERLAP"));
});

test("accepts non-overlapping overnight and next-day segments", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "UTC",
    workDays: [1],
    segments: [
      { start: "22:00", end: "02:00", dayOffset: 0 },
      { start: "10:00", end: "12:00", dayOffset: 1 },
    ],
  };

  assert.deepEqual(validateSchedule(schedule), []);
  const occurrences = expandScheduleOccurrences(
    [assignment(schedule, "2026-03-02")],
    "2026-03-02",
    "2026-03-02",
    "UTC",
  );
  assert.equal(occurrences.length, 2);
  assert.deepEqual(
    occurrences.map((item) => [
      item.start.toISOString(),
      item.end.toISOString(),
    ]),
    [
      ["2026-03-02T22:00:00.000Z", "2026-03-03T02:00:00.000Z"],
      ["2026-03-03T10:00:00.000Z", "2026-03-03T12:00:00.000Z"],
    ],
  );
});

test("rejects malformed segment offsets duration break and paid-break flags", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "UTC",
    workDays: [1],
    segments: [
      {
        start: "08:00",
        end: "12:00",
        dayOffset: -1,
        durationMinutes: 15.5,
        breakMinutes: -5,
        paidBreak: "yes" as any,
      },
    ],
  };
  const codes = validateSchedule(schedule).map((issue) => issue.code);
  assert.ok(codes.includes("SEGMENT_DAY_OFFSET_INVALID"));
  assert.ok(codes.includes("SEGMENT_DURATION_INVALID"));
  assert.ok(codes.includes("SEGMENT_BREAK_INVALID"));
  assert.ok(codes.includes("SEGMENT_PAID_BREAK_INVALID"));
});

test("rejects an invalid time zone before expanding schedule segments", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "Mars/Olympus_Mons",
    workDays: [1],
    segments: [{ start: "08:00", end: "12:00" }],
  };
  assert.ok(
    validateSchedule(schedule).some(
      (issue) => issue.code === "SCHEDULE_TIMEZONE_INVALID",
    ),
  );
});

test("reports nonexistent local times in a split schedule during spring DST transition", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "Europe/Berlin",
    workDays: [0],
    segments: [
      { start: "01:30", end: "02:30" },
      { start: "04:00", end: "05:00" },
    ],
  };

  const occurrences = expandScheduleOccurrences(
    [assignment(schedule, "2026-03-29")],
    "2026-03-29",
    "2026-03-29",
    "Europe/Berlin",
  );
  assert.equal(occurrences.length, 2);
  assert.ok(
    occurrences.some((item) => item.warnings.includes("NONEXISTENT_LOCAL_TIME")),
  );
});

test("reports ambiguous local times in a split schedule during autumn DST transition", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "Europe/Berlin",
    workDays: [0],
    segments: [
      { start: "02:30", end: "03:30" },
      { start: "10:00", end: "11:00" },
    ],
  };

  const occurrences = expandScheduleOccurrences(
    [assignment(schedule, "2026-10-25")],
    "2026-10-25",
    "2026-10-25",
    "Europe/Berlin",
  );
  assert.equal(occurrences.length, 2);
  assert.ok(
    occurrences.some((item) => item.warnings.includes("AMBIGUOUS_LOCAL_TIME")),
  );
});

test("keeps a next-day split segment attached to its base date across the spring DST jump", () => {
  const schedule: WorkSchedule = {
    kind: "SPLIT",
    timezone: "Europe/Berlin",
    workDays: [6],
    segments: [
      { start: "22:00", end: "01:00", dayOffset: 0 },
      { start: "03:30", end: "05:30", dayOffset: 1 },
    ],
  };

  const occurrences = expandScheduleOccurrences(
    [assignment(schedule, "2026-03-28")],
    "2026-03-28",
    "2026-03-28",
    "Europe/Berlin",
  );

  assert.equal(occurrences.length, 2);
  assert.deepEqual(
    occurrences.map((item) => ({
      date: item.date,
      start: item.start.toISOString(),
      end: item.end.toISOString(),
      scheduledMinutes: item.scheduledMinutes,
    })),
    [
      {
        date: "2026-03-28",
        start: "2026-03-28T21:00:00.000Z",
        end: "2026-03-29T00:00:00.000Z",
        scheduledMinutes: 180,
      },
      {
        date: "2026-03-28",
        start: "2026-03-29T01:30:00.000Z",
        end: "2026-03-29T03:30:00.000Z",
        scheduledMinutes: 120,
      },
    ],
  );
});
