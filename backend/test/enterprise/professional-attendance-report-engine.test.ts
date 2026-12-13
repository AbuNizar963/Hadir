import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyCheckOutOrigin,
  findMissingFactEmployeeDays,
  findMissingFactRanges,
  shouldUseLiveSnapshotForStaleFactCheck,
} from "../../src/professional-attendance-report-engine";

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

test("partial employee/day fact gaps are detected when the date has other facts", () => {
  const expectedRows = [
    { attendanceDay: "2026-12-09", employeeId: "employee-1" },
    { attendanceDay: "2026-12-09", employeeId: "employee-2" },
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
  ];
  const factRows = [
    { attendanceDay: "2026-12-09", employeeId: "employee-1" },
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
  ];

  assert.deepEqual(
    findMissingFactEmployeeDays(expectedRows, factRows),
    ["2026-12-09"],
  );
});

test("employee/day completeness checks ignore only the supplied live day", () => {
  const expectedRows = [
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
    { attendanceDay: "2026-12-11", employeeId: "employee-1" },
  ];

  assert.deepEqual(
    findMissingFactEmployeeDays(expectedRows, [], "2026-12-11"),
    ["2026-12-10"],
  );
});

test("partial fact gaps force a rebuild even when the date has other facts", () => {
  assert.deepEqual(
    findMissingFactRanges(
      "2026-12-09",
      "2026-12-10",
      [{ attendanceDay: "2026-12-09" }, { attendanceDay: "2026-12-10" }],
      undefined,
      ["2026-12-09"],
    ),
    [{ from: "2026-12-09", to: "2026-12-09" }],
  );
});

test("checkout origin distinguishes a real checkout event from a derived time", () => {
  assert.equal(
    classifyCheckOutOrigin("2026-12-11T16:00:00.000Z", [
      { type: "check-in" },
      { type: "check-out" },
    ]),
    "ACTUAL",
  );
  assert.equal(
    classifyCheckOutOrigin("2026-12-11T16:00:00.000Z", [
      { type: "check-in" },
    ]),
    "SCHEDULED_OR_DERIVED",
  );
  assert.equal(classifyCheckOutOrigin(null, [{ type: "check-out" }]), null);
});

test("live current-day reports bypass stale fact rebuild checks only for that day", () => {
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-14",
      "2026-12-14",
      "2026-12-14",
      true,
    ),
    true,
  );
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-13",
      "2026-12-14",
      "2026-12-14",
      true,
    ),
    false,
  );
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-14",
      "2026-12-14",
      "2026-12-14",
      false,
    ),
    false,
  );
});
