import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENGINE_VERSION } from "../../src/enterprise/types";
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

test("contract: engine version matches the runtime", () => {
  assert.equal(contract.engineVersion, ENGINE_VERSION);
  assert.equal(expected.engineVersion, ENGINE_VERSION);
});

const nightWork = contract.scenarios.find((scenario) => scenario.name === "night_work")!;

test("contract: overnight work counts minutes on the following holiday", () => {
  const result = runScenario({ ...nightWork, holidayDates: ["2026-03-03"] }, contract.policy);
  assert.equal(result.evaluations[0].minutes.holiday, 360);
  assert.ok(result.evaluations[0].exceptions.includes("HOLIDAY_WORK"));
});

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


const sameDay = contract.scenarios.find((scenario) => scenario.name === "same_day")!;

test("pairing is deterministic when events arrive out of chronological order", () => {
  const reordered = { ...sameDay, events: [...sameDay.events].reverse() };
  assert.deepEqual(
    runScenario(reordered, contract.policy),
    runScenario(sameDay, contract.policy),
  );
});

const unpaidBreak = contract.scenarios.find((scenario) => scenario.name === "unpaid_break")!;

test("pairing: multiple non-overlapping unpaid breaks are accumulated", () => {
  const scenario = {
    ...unpaidBreak,
    events: [
      unpaidBreak.events[0],
      { eventId: "break-1-start", type: "BREAK_START" as const, occurredAt: "2026-03-02T09:00:00.000Z", source: "WEB" as const },
      { eventId: "break-1-end", type: "BREAK_END" as const, occurredAt: "2026-03-02T09:15:00.000Z", source: "WEB" as const },
      { eventId: "break-2-start", type: "BREAK_START" as const, occurredAt: "2026-03-02T11:00:00.000Z", source: "WEB" as const },
      { eventId: "break-2-end", type: "BREAK_END" as const, occurredAt: "2026-03-02T11:30:00.000Z", source: "WEB" as const },
      unpaidBreak.events[3],
    ],
  };
  const result = runScenario(scenario, contract.policy);
  assert.equal(result.shifts[0].breakMinutes, 45);
  assert.equal(result.shifts[0].workedMinutes, 435);
  assert.ok(!result.shifts[0].exceptions.includes("DUPLICATE_BREAK_START"));
});

test("pairing: overlapping break starts block approval instead of replacing the first start", () => {
  const scenario = {
    ...unpaidBreak,
    events: [
      unpaidBreak.events[0],
      { eventId: "break-start-1", type: "BREAK_START" as const, occurredAt: "2026-03-02T09:00:00.000Z", source: "WEB" as const },
      { eventId: "break-start-2", type: "BREAK_START" as const, occurredAt: "2026-03-02T09:15:00.000Z", source: "WEB" as const },
      { eventId: "break-end", type: "BREAK_END" as const, occurredAt: "2026-03-02T09:30:00.000Z", source: "WEB" as const },
      unpaidBreak.events[3],
    ],
  };
  const result = runScenario(scenario, contract.policy);
  assert.equal(result.shifts[0].breakMinutes, 30);
  assert.ok(result.shifts[0].exceptions.includes("DUPLICATE_BREAK_START"));
  assert.equal(result.evaluations[0].minutes.approved, 0);
});

test("pairing: checkout with an open break is retained but requires manual review", () => {
  const scenario = {
    ...unpaidBreak,
    events: [
      unpaidBreak.events[0],
      { eventId: "break-start", type: "BREAK_START" as const, occurredAt: "2026-03-02T10:00:00.000Z", source: "WEB" as const },
      unpaidBreak.events[3],
    ],
  };
  const result = runScenario(scenario, contract.policy);
  assert.equal(result.shifts[0].actualEnd, "2026-03-02T14:00:00.000Z");
  assert.ok(result.shifts[0].exceptions.includes("OPEN_BREAK_AT_CHECKOUT"));
  assert.equal(result.evaluations[0].minutes.approved, 0);
});
