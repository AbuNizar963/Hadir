import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculatePermissionShiftAdjustment,
  type ApprovedPermissionInterval,
} from "../../src/permission-intervals";

const shiftStart = "2026-03-02T06:00:00.000Z";
const shiftEnd = "2026-03-02T14:00:00.000Z";

function interval(startAt: string, endAt: string): ApprovedPermissionInterval {
  return { startAt, endAt };
}

test("permission at shift start moves the effective arrival boundary only", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [interval("2026-03-02T06:00:00.000Z", "2026-03-02T07:00:00.000Z")],
  );

  assert.equal(result.coveredMinutes, 60);
  assert.equal(result.fullyCovered, false);
  assert.equal(result.effectiveStart?.toISOString(), "2026-03-02T07:00:00.000Z");
  assert.equal(result.effectiveEnd?.toISOString(), shiftEnd);
});

test("permission at shift end moves the effective checkout boundary only", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [interval("2026-03-02T13:00:00.000Z", "2026-03-02T14:00:00.000Z")],
  );

  assert.equal(result.coveredMinutes, 60);
  assert.equal(result.fullyCovered, false);
  assert.equal(result.effectiveStart?.toISOString(), shiftStart);
  assert.equal(result.effectiveEnd?.toISOString(), "2026-03-02T13:00:00.000Z");
});

test("internal permission reduces expected and enclosed worked minutes", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [interval("2026-03-02T10:00:00.000Z", "2026-03-02T11:00:00.000Z")],
    shiftStart,
    shiftEnd,
  );

  assert.equal(result.coveredMinutes, 60);
  assert.equal(result.excusedWorkedMinutes, 60);
  assert.equal(result.effectiveStart?.toISOString(), shiftStart);
  assert.equal(result.effectiveEnd?.toISOString(), shiftEnd);
});

test("permission is not deducted from worked time when attendance proves presence", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [interval("2026-03-02T10:00:00.000Z", "2026-03-02T11:00:00.000Z")],
    shiftStart,
    "2026-03-02T10:30:00.000Z",
  );

  assert.equal(result.coveredMinutes, 60);
  assert.equal(result.excusedWorkedMinutes, 0);
});

test("overlapping and adjacent intervals are merged without double counting", () => {
  const result = calculatePermissionShiftAdjustment(shiftStart, shiftEnd, [
    interval("2026-03-02T06:00:00.000Z", "2026-03-02T07:00:00.000Z"),
    interval("2026-03-02T06:30:00.000Z", "2026-03-02T07:30:00.000Z"),
    interval("2026-03-02T07:30:00.000Z", "2026-03-02T08:00:00.000Z"),
  ]);

  assert.equal(result.coveredMinutes, 120);
  assert.equal(result.effectiveStart?.toISOString(), "2026-03-02T08:00:00.000Z");
});

test("a permission crossing midnight is evaluated as absolute instants", () => {
  const result = calculatePermissionShiftAdjustment(
    "2026-03-02T20:00:00.000Z",
    "2026-03-03T04:00:00.000Z",
    [interval("2026-03-03T03:00:00.000Z", "2026-03-03T04:00:00.000Z")],
  );

  assert.equal(result.coveredMinutes, 60);
  assert.equal(result.effectiveEnd?.toISOString(), "2026-03-03T03:00:00.000Z");
});

test("multi-day shift intervals are clipped and measured across calendar days", () => {
  const result = calculatePermissionShiftAdjustment(
    "2026-03-01T20:00:00.000Z",
    "2026-03-04T04:00:00.000Z",
    [
      interval(
        "2026-03-02T22:30:00.000Z",
        "2026-03-03T01:00:00.000Z",
      ),
    ],
  );

  assert.equal(result.coveredMinutes, 150);
  assert.equal(result.fullyCovered, false);
  assert.equal(
    result.effectiveStart?.toISOString(),
    "2026-03-01T20:00:00.000Z",
  );
  assert.equal(
    result.effectiveEnd?.toISOString(),
    "2026-03-04T04:00:00.000Z",
  );
});

test("permission covering the complete shift is a full-shift exemption", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [interval("2026-03-02T05:30:00.000Z", "2026-03-02T14:30:00.000Z")],
  );

  assert.equal(result.coveredMinutes, 480);
  assert.equal(result.fullyCovered, true);
});

test("invalid and zero-length intervals are ignored safely", () => {
  const result = calculatePermissionShiftAdjustment(
    shiftStart,
    shiftEnd,
    [
      interval("invalid", "2026-03-02T08:00:00.000Z"),
      interval("2026-03-02T09:00:00.000Z", "2026-03-02T09:00:00.000Z"),
    ],
  );

  assert.equal(result.coveredMinutes, 0);
  assert.equal(result.fullyCovered, false);
});
