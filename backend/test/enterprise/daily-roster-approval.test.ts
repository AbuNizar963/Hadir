import assert from "node:assert/strict";
import test from "node:test";
import {
  dailyRosterSnapshot,
  listDailyRosterEmployeeIds,
} from "../../src/daily-roster-approval.ts";

test("daily roster snapshots batch specialties with month range bindings below D1's limit", async () => {
  const specialties = Array.from({ length: 205 }, (_, index) => `specialty-${index + 1}`);
  const bindValues: unknown[][] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindValues.push(values);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };

  const result = await dailyRosterSnapshot(db as any, "2026-12", specialties);

  assert.deepEqual(bindValues.map((values) => values.length), [98, 98, 15]);
  assert.ok(bindValues.every((values) => values.length <= 100));
  assert.deepEqual(bindValues[0].slice(0, 2), ["2026-12-01", "2027-01-01"]);
  assert.equal(result.count, 0);
});

test("daily roster snapshots normalize and deduplicate specialty filters", async () => {
  const bindValues: unknown[][] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindValues.push(values);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };

  await dailyRosterSnapshot(
    db as any,
    "2026-12",
    [" Emergency ", "Emergency", "", "ICU"],
  );

  assert.deepEqual(bindValues, [[
    "2026-12-01",
    "2027-01-01",
    "Emergency",
    "ICU",
  ]]);
});

test("daily roster snapshots keep one bounded month query when specialties are omitted", async () => {
  const bindValues: unknown[][] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindValues.push(values);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };

  await dailyRosterSnapshot(db as any, "2026-12");

  assert.deepEqual(bindValues, [["2026-12-01", "2027-01-01"]]);
});

test("daily roster recipient employee IDs are batched, deduplicated and sorted", async () => {
  const specialties = Array.from({ length: 205 }, (_, index) => `specialty-${index + 1}`);
  const bindValues: unknown[][] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindValues.push(values);
        const rows = [
          { employeeId: "shared-employee" },
          ...values.slice(2).map((specialty) => ({
            employeeId: `employee-${String(specialty).split("-")[1]}`,
          })),
        ];
        return { all: async () => ({ results: rows }) };
      },
    }),
  };

  const employeeIds = await listDailyRosterEmployeeIds(
    db as any,
    "2026-12",
    specialties,
  );

  assert.deepEqual(bindValues.map((values) => values.length), [98, 98, 15]);
  assert.ok(bindValues.every((values) => values.length <= 100));
  assert.equal(employeeIds.length, 206);
  assert.equal(employeeIds.filter((id) => id === "shared-employee").length, 1);
  assert.deepEqual(employeeIds, [...employeeIds].sort());
});
