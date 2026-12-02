import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadContract, runScenario } from "./harness";

const scenariosPath = resolve(process.cwd(), "../contracts/attendance/v1/scenarios.json");
const expectedPath = resolve(process.cwd(), "../contracts/attendance/v1/expected.json");

const contract = loadContract(scenariosPath);
const expected = JSON.parse(readFileSync(expectedPath, "utf8"));

for (const scenario of contract.scenarios) {
  test(`contract: ${scenario.name}`, () => {
    const actual = runScenario(scenario, contract.policy);
    assert.deepEqual(actual, expected.scenarios[scenario.name]);
  });
}

test("contract: every scenario has golden output", () => {
  for (const scenario of contract.scenarios) {
    assert.ok(expected.scenarios[scenario.name], `missing golden output for ${scenario.name}`);
  }
});

test("contract: overnight shift is attributed to its start day only", () => {
  const result = expected.scenarios.overnight;
  assert.equal(result.shifts.length, 1);
  assert.equal(result.shifts[0].scheduledStart, "2026-03-02T19:00:00.000Z");
  assert.equal(result.shifts[0].scheduledEnd, "2026-03-03T03:00:00.000Z");
  assert.equal(result.shifts[0].workedMinutes, 495);
  assert.deepEqual(result.shifts[0].calendarDays, ["2026-03-02", "2026-03-03"]);
});

test("contract: missing checkout never fabricates a checkout", () => {
  const result = expected.scenarios.missing_checkout;
  assert.equal(result.shifts.length, 1);
  assert.equal(result.shifts[0].actualEnd, null);
  assert.equal(result.shifts[0].status, "OPEN");
  assert.equal(result.evaluations[0].status, "OPEN_SHIFT");
  assert.equal(result.evaluations[0].minutes.approved, 0);
});

test("contract: schedule change keeps earlier days on the earlier assignment", () => {
  const result = expected.scenarios.schedule_change_preserves_past;
  const before = result.evaluations.find((item: any) => item.shiftId.includes("2026-02-10"));
  const after = result.evaluations.find((item: any) => item.shiftId.includes("2026-02-17") && item.status === "PRESENT");
  assert.equal(before.shiftId, "emp-1:A1:2026-02-10:0");
  assert.equal(after.shiftId, "emp-1:A2:2026-02-17:0");
  assert.equal(before.minutes.scheduled, 480);
  assert.equal(after.minutes.scheduled, 480);
});

test("contract: DST gap shifts the schedule forward and flags it", () => {
  const result = expected.scenarios.dst_spring_nonexistent;
  assert.equal(result.occurrences[0].start, "2026-03-08T07:30:00.000Z");
  assert.deepEqual(result.occurrences[0].warnings, ["NONEXISTENT_LOCAL_TIME"]);
  assert.equal(result.occurrences[0].scheduledMinutes, 420);
});

test("contract: DST overlap resolves to the earlier instant and flags it", () => {
  const result = expected.scenarios.dst_fall_ambiguous;
  assert.equal(result.occurrences[0].start, "2026-11-01T05:30:00.000Z");
  assert.deepEqual(result.occurrences[0].warnings, ["AMBIGUOUS_LOCAL_TIME"]);
});
