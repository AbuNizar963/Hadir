import assert from "node:assert/strict";
import test from "node:test";
import { listDailyRosterEmployees } from "../../src/enterprise/api.ts";

test("daily roster employee reads stay within D1's 100-bound-parameter limit", async () => {
  const employeeIds = Array.from(
    { length: 205 },
    (_, index) => `employee-${index + 1}`,
  );
  const batchSizes: number[] = [];
  const db = {
    prepare: () => ({
      bind: (...parameters: unknown[]) => {
        batchSizes.push(parameters.length);
        return {
          all: async () => ({ results: [] }),
        };
      },
    }),
  };

  await listDailyRosterEmployees(db as any, employeeIds);

  assert.deepEqual(batchSizes, [96, 96, 13]);
  assert.ok(batchSizes.every((size) => size <= 100));
});

test("daily roster employee reads normalize and deduplicate IDs before batching", async () => {
  const batchSizes: number[] = [];
  const db = {
    prepare: () => ({
      bind: (...parameters: unknown[]) => {
        batchSizes.push(parameters.length);
        return {
          all: async () => ({ results: [] }),
        };
      },
    }),
  };

  await listDailyRosterEmployees(
    db as any,
    [" employee-1 ", "employee-1", "", "employee-2"],
  );

  assert.deepEqual(batchSizes, [2]);
});

test("daily roster employee reads do not issue a query for an empty ID list", async () => {
  let queryCount = 0;
  const db = {
    prepare: () => {
      queryCount += 1;
      return {
        bind: () => ({
          all: async () => ({ results: [] }),
        }),
      };
    },
  };

  const rows = await listDailyRosterEmployees(db as any, []);

  assert.deepEqual(rows, []);
  assert.equal(queryCount, 0);
});
