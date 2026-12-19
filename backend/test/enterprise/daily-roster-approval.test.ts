import assert from "node:assert/strict";
import test from "node:test";
import {
  dailyRosterSnapshot,
  dailyRosterEmployeeIds,
} from "../../src/daily-roster-approval.ts";

test("daily roster snapshots use one JSON bind for large specialty lists", async () => {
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

  assert.deepEqual(bindValues, [[
    "2026-12-01",
    "2027-01-01",
    JSON.stringify([...specialties].sort()),
  ]]);
  assert.ok(bindValues[0].length <= 100);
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
    [" Emergency ", "Emergency", "", "Nursing"],
  );

  assert.deepEqual(bindValues, [[
    "2026-12-01",
    "2027-01-01",
    JSON.stringify(["Emergency", "Nursing"]),
  ]]);
});

test("daily roster employee IDs use one JSON bind and normalize, deduplicate, and sort results", async () => {
  const specialties = Array.from({ length: 205 }, (_, index) => `specialty-${index + 1}`);
  const bindValues: unknown[][] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindValues.push(values);
        return {
          all: async () => ({
            results: [
              { employeeId: "shared-employee" },
              { employeeId: "employee-2" },
              { employeeId: "shared-employee" },
              { employeeId: " employee-1 " },
            ],
          }),
        };
      },
    }),
  };

  const ids = await dailyRosterEmployeeIds(db as any, "2026-12", specialties);

  assert.equal(bindValues.length, 1);
  assert.equal(bindValues[0].length, 3);
  assert.deepEqual(bindValues[0], [
    "2026-12-01",
    "2027-01-01",
    JSON.stringify([...specialties].sort()),
  ]);
  assert.deepEqual(ids, ["employee-1", "employee-2", "shared-employee"]);
});
