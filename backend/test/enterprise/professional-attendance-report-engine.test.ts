import { test } from "node:test";
import assert from "node:assert/strict";
import { findMissingFactRanges } from "../../src/professional-attendance-report-engine";

test("missing reporting facts are grouped into contiguous date ranges", () => {
  const rows = [
    { attendanceDay: "2026-12-01" },
    { attendanceDay: "2026-12-02" },
    { attendanceDay: "2026-12-05" },
    { attendanceDay: "2026-12-07" },
  ];

  assert.deepEqual(
    findMissingFactRanges("2026-12-01", "2026-12-08", rows),
    [
      { from: "2026-12-03", to: "2026-12-04" },
      { from: "2026-12-06", to: "2026-12-06" },
      { from: "2026-12-08", to: "2026-12-08" },
    ],
  );
});

test("missing reporting fact ranges cross month and year boundaries safely", () => {
  assert.deepEqual(
    findMissingFactRanges(
      "2026-12-30",
      "2027-01-02",
      [{ attendanceDay: "2026-12-30" }],
    ),
    [{ from: "2026-12-31", to: "2027-01-02" }],
  );
});

test("a supplied live snapshot excludes only its current day from fact backfill", () => {
  const rows = [{ attendanceDay: "2026-12-10" }];

  assert.deepEqual(
    findMissingFactRanges("2026-12-09", "2026-12-11", rows, "2026-12-11"),
    [{ from: "2026-12-09", to: "2026-12-09" }],
  );
});
