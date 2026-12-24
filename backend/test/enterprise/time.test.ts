import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  dayKey,
  isDateKey,
  holidayMinutes,
  localDateTimeToInstant,
  minutesBetween,
  overlapMinutes,
  nightMinutes,
  roundMinutes,
  zoneOffsetMs,
} from "../../src/enterprise/time";

test("Damascus keeps a fixed UTC+3 offset", () => {
  assert.equal(zoneOffsetMs(new Date("2026-07-01T12:00:00Z"), "Asia/Damascus"), 3 * 60 * 60 * 1000);
});

test("New York spring-forward wall time does not exist", () => {
  const resolved = localDateTimeToInstant("2026-03-08", "02:30", "America/New_York");
  assert.equal(resolved.resolution, "nonexistent");
  assert.equal(resolved.instant.toISOString(), "2026-03-08T07:30:00.000Z");
});

test("New York fall-back wall time is ambiguous and the earlier instant wins", () => {
  const resolved = localDateTimeToInstant("2026-11-01", "01:30", "America/New_York");
  assert.equal(resolved.resolution, "ambiguous");
  assert.equal(resolved.instant.toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(resolved.alternatives.length, 2);
});

test("calendar day uses the requested zone, not UTC", () => {
  assert.equal(dayKey("2026-03-02T22:30:00Z", "Asia/Damascus"), "2026-03-03");
  assert.equal(dayKey("2026-03-02T22:30:00Z", "UTC"), "2026-03-02");
});

test("addDays crosses month and year boundaries", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

test("night minutes are computed across midnight", () => {
  const minutes = nightMinutes(
    new Date("2026-03-02T18:55:00Z"),
    new Date("2026-03-03T03:10:00Z"),
    "Asia/Damascus",
    { start: "22:00", end: "06:00" },
  );
  assert.equal(minutes, 480);
});

test("holiday minutes only count the holiday local day", () => {
  const minutes = holidayMinutes(
    new Date("2026-03-04T06:00:00Z"),
    new Date("2026-03-04T14:00:00Z"),
    "Asia/Damascus",
    new Set(["2026-03-04"]),
  );
  assert.equal(minutes, 480);
});

test("rounding policy is deterministic", () => {
  assert.equal(roundMinutes(487, "NEAREST", 15), 480);
  assert.equal(roundMinutes(488, "NEAREST", 15), 495);
  assert.equal(roundMinutes(487, "NONE", 15), 487);
});

test("date keys reject impossible calendar dates", () => {
  assert.equal(isDateKey("2026-02-28"), true);
  assert.equal(isDateKey("2024-02-29"), true);
  assert.equal(isDateKey("2026-02-29"), false);
  assert.equal(isDateKey("2026-02-30"), false);
  assert.equal(isDateKey("2026-13-01"), false);
  assert.equal(isDateKey("2026-00-10"), false);
});

test("duration and overlap helpers round fractional minutes", () => {
  const start = new Date("2026-03-01T08:00:00.000Z");
  const end = new Date(start.getTime() + 59_000);
  assert.equal(minutesBetween(start, end), 1);
  assert.equal(overlapMinutes(start, end, start, end), 1);
  assert.equal(minutesBetween(start, new Date(start.getTime() + 29_000)), 0);
});

test("local wall-clock cache preserves exact, ambiguous, and nonexistent resolutions", () => {
  const originalFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  let formatCalls = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function (
    this: Intl.DateTimeFormat,
    date?: Date,
  ) {
    formatCalls += 1;
    return originalFormatToParts.call(this, date);
  };

  const cases = [
    {
      date: "2040-05-17",
      time: "08:43",
      timezone: "Europe/London",
      resolution: "exact",
    },
    {
      date: "2028-11-05",
      time: "01:30",
      timezone: "America/New_York",
      resolution: "ambiguous",
    },
    {
      date: "2028-03-12",
      time: "02:30",
      timezone: "America/New_York",
      resolution: "nonexistent",
    },
  ] as const;

  try {
    for (const entry of cases) {
      const callsBeforeMiss = formatCalls;
      const first = localDateTimeToInstant(
        entry.date,
        entry.time,
        entry.timezone,
      );
      assert.equal(first.resolution, entry.resolution);
      const callsAfterMiss = formatCalls;
      assert.ok(
        callsAfterMiss > callsBeforeMiss,
        "each scenario must exercise the uncached DST resolution path",
      );

      const expectedInstant = first.instant.toISOString();
      const expectedAlternatives = first.alternatives.map((value) =>
        value.toISOString(),
      );

      first.instant.setTime(0);
      for (const alternative of first.alternatives) alternative.setTime(0);

      const second = localDateTimeToInstant(
        entry.date,
        entry.time,
        entry.timezone,
      );
      assert.equal(
        formatCalls,
        callsAfterMiss,
        "a cache hit must not repeat Intl wall-clock resolution",
      );
      assert.equal(second.resolution, entry.resolution);
      assert.equal(second.instant.toISOString(), expectedInstant);
      assert.deepEqual(
        second.alternatives.map((value) => value.toISOString()),
        expectedAlternatives,
      );
      assert.notEqual(first.instant, second.instant);
      if (second.alternatives.length) {
        assert.notEqual(first.alternatives[0], second.alternatives[0]);
      }
    }
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = originalFormatToParts;
  }
});
