import assert from "node:assert/strict";
import test from "node:test";
import { dailyRosterSnapshot } from "../../src/daily-roster-approval.ts";

test("daily roster snapshots batch specialty filters below D1's bound limit", async () => {
  const specialties = Array.from({ length: 205 }, (_, index) => `specialty-${index + 1}`);
  const bindCounts: number[] = [];
  const db = {
    prepare: () => ({
      bind: (...values: unknown[]) => {
        bindCounts.push(values.length);
        return { all: async () => ({ results: [] }) };
      },
    }),
  };

  const result = await dailyRosterSnapshot(db as any, "2026-12", specialties);

  assert.deepEqual(bindCounts, [97, 97, 14]);
  assert.ok(bindCounts.every((count) => count <= 100));
  assert.equal(result.count, 0);
});

test("daily roster snapshots deduplicate and normalize specialties", async () => {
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

  assert.deepEqual(bindValues, [["2026-12", "Emergency", "ICU"]]);
});

test("daily roster snapshots preserve a single month query when specialties are omitted", async () => {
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

  assert.deepEqual(bindValues, [["2026-12"]]);
});
