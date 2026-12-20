import { test } from "node:test";
import assert from "node:assert/strict";
import {
  combineEvaluations,
  emptyEvaluationMinutes,
} from "../../src/enterprise/evaluation";

function evaluation(
  shiftId: string,
  scheduledStart: string,
  scheduledEnd: string,
  actualStart: string | null,
  actualEnd: string | null,
) {
  return {
    shiftId,
    scheduledStart,
    scheduledEnd,
    actualStart,
    actualEnd,
    status: "PRESENT",
    minutes: emptyEvaluationMinutes(),
    exceptions: [],
  } as any;
}

test("combining split-shift evaluations keeps the earliest check-in and latest checkout", () => {
  const first = evaluation(
    "split-am",
    "2026-12-20T08:00:00.000Z",
    "2026-12-20T12:00:00.000Z",
    "2026-12-20T08:04:00.000Z",
    "2026-12-20T12:02:00.000Z",
  );
  const second = evaluation(
    "split-pm",
    "2026-12-20T14:00:00.000Z",
    "2026-12-20T18:00:00.000Z",
    "2026-12-20T14:01:00.000Z",
    "2026-12-20T18:07:00.000Z",
  );

  const row = combineEvaluations(
    { id: "employee-1", name: "Test", jobNumber: "100" },
    "2026-12-20",
    [first, second],
  );

  assert.equal(row.actualStart, "2026-12-20T08:04:00.000Z");
  assert.equal(row.actualEnd, "2026-12-20T18:07:00.000Z");
  assert.equal(row.scheduledStart, "2026-12-20T08:00:00.000Z");
  assert.equal(row.scheduledEnd, "2026-12-20T18:00:00.000Z");
  assert.deepEqual(row.shiftIds, ["split-am", "split-pm"]);
});

test("combining split-shift evaluations sums every minute bucket and deduplicates exceptions", () => {
  const first = evaluation(
    "split-am",
    "2026-12-20T08:00:00.000Z",
    "2026-12-20T12:00:00.000Z",
    "2026-12-20T08:00:00.000Z",
    "2026-12-20T12:00:00.000Z",
  );
  first.minutes.scheduled = 240;
  first.minutes.expected = 230;
  first.minutes.actual = 235;
  first.minutes.late = 5;
  first.minutes.overtime = 10;
  first.minutes.approved = 235;
  first.minutes.payable = 230;
  first.status = "PRESENT";
  first.exceptions = [{ code: "LATE_ARRIVAL" }, { code: "OVERTIME" }] as any;

  const second = evaluation(
    "split-pm",
    "2026-12-20T14:00:00.000Z",
    "2026-12-20T18:00:00.000Z",
    "2026-12-20T14:00:00.000Z",
    "2026-12-20T18:00:00.000Z",
  );
  second.minutes.scheduled = 240;
  second.minutes.expected = 240;
  second.minutes.actual = 225;
  second.minutes.earlyLeave = 15;
  second.minutes.holiday = 225;
  second.minutes.approved = 225;
  second.minutes.payable = 220;
  second.status = "ABSENT";
  second.exceptions = [{ code: "EARLY_LEAVE" }, { code: "OVERTIME" }] as any;

  const row = combineEvaluations(
    { id: "employee-1", name: "Test", jobNumber: "100" },
    "2026-12-20",
    [second, first],
  );

  assert.equal(row.status, "ABSENT");
  assert.equal(row.minutes.scheduled, 480);
  assert.equal(row.minutes.expected, 470);
  assert.equal(row.minutes.actual, 460);
  assert.equal(row.minutes.late, 5);
  assert.equal(row.minutes.earlyLeave, 15);
  assert.equal(row.minutes.overtime, 10);
  assert.equal(row.minutes.holiday, 225);
  assert.equal(row.minutes.approved, 460);
  assert.equal(row.minutes.payable, 450);
  assert.deepEqual(row.exceptions, [
    "EARLY_LEAVE",
    "LATE_ARRIVAL",
    "OVERTIME",
  ]);
  assert.equal(row.scheduledStart, "2026-12-20T08:00:00.000Z");
  assert.equal(row.scheduledEnd, "2026-12-20T18:00:00.000Z");
});

test("combining evaluations preserves null actual bounds when no segment has attendance", () => {
  const row = combineEvaluations(
    { id: "employee-1", name: "Test", jobNumber: "100" },
    "2026-12-20",
    [
      evaluation(
        "split-am",
        "2026-12-20T08:00:00.000Z",
        "2026-12-20T12:00:00.000Z",
        null,
        null,
      ),
      evaluation(
        "split-pm",
        "2026-12-20T14:00:00.000Z",
        "2026-12-20T18:00:00.000Z",
        null,
        null,
      ),
    ],
  );

  assert.equal(row.actualStart, null);
  assert.equal(row.actualEnd, null);
  assert.equal(row.scheduledStart, "2026-12-20T08:00:00.000Z");
  assert.equal(row.scheduledEnd, "2026-12-20T18:00:00.000Z");
});
