import { test } from "node:test";
import assert from "node:assert/strict";
import { handleWorkforce } from "../../src/workforce";

test("workforce live paginates employees and keeps global summary totals", async () => {
  const employeeQuery =
    "SELECT e.id,e.job_number AS jobNumber,e.name,e.status,e.role";
  let employeeSql = "";
  const db = {
    prepare(sql: string) {
      employeeSql = sql.includes(employeeQuery) ? sql : employeeSql;
      return {
        bind(..._args: unknown[]) {
          return {
            async all() {
              if (sql.includes(employeeQuery))
                return {
                  results: [
                    { id: "emp-21", name: "Employee 21", status: "active" },
                    { id: "emp-22", name: "Employee 22", status: "inactive" },
                  ],
                };
              if (sql.includes("GROUP BY type"))
                return { results: [{ type: "check-in", count: 7 }] };
              return { results: [] };
            },
            async first() {
              if (sql.includes("COUNT(*) AS total")) return { total: 45, active: 40 };
              return null;
            },
            async run() {
              return { meta: { changes: 0 } };
            },
          };
        },
        async all() {
          if (sql.includes("GROUP BY type"))
            return { results: [{ type: "check-in", count: 7 }] };
          return { results: [] };
        },
        async first() {
          if (sql.includes("COUNT(*) AS total")) return { total: 45, active: 40 };
          return null;
        },
      };
    },
  } as any;

  const response = await handleWorkforce(
    new Request("https://hadir.local/api/workforce/live?page=2&pageSize=20"),
    { DB: db },
    { id: "manager-1", role: "manager" },
    "/api/workforce/live",
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  assert.equal(payload.employees.length, 2);
  assert.deepEqual(payload.pagination, {
    page: 2,
    pageSize: 20,
    total: 45,
    totalPages: 3,
  });
  assert.deepEqual(payload.summary, {
    total: 45,
    active: 40,
    checkedIn: 7,
    checkedOut: 0,
  });
  assert.match(employeeSql, /ORDER BY e\.name,e\.id\s+LIMIT \? OFFSET \?/);
});

test("workforce live rejects unsafe pagination values", async () => {
  const db = { prepare() { throw new Error("database must not be queried"); } } as any;
  const response = await handleWorkforce(
    new Request("https://hadir.local/api/workforce/live?page=1&pageSize=101"),
    { DB: db },
    { id: "manager-1", role: "manager" },
    "/api/workforce/live",
  );
  assert.equal(response.status, 400);

  const unsafeOffset = await handleWorkforce(
    new Request(
      "https://hadir.local/api/workforce/live?page=9007199254740991&pageSize=100",
    ),
    { DB: db },
    { id: "manager-1", role: "manager" },
    "/api/workforce/live",
  );
  assert.equal(unsafeOffset.status, 400);
});

test("workforce live defaults to 20 employees when pagination is omitted", async () => {
  let employeeBindings: unknown[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          if (sql.includes("FROM employees e") && sql.includes("ORDER BY e.name,e.id")) {
            employeeBindings = args;
          }
          return {
            async all() {
              return { results: [] };
            },
            async first() {
              if (sql.includes("COUNT(*) AS total")) return { total: 45, active: 40 };
              return null;
            },
          };
        },
        async all() {
          return { results: [] };
        },
        async first() {
          if (sql.includes("COUNT(*) AS total")) return { total: 45, active: 40 };
          return null;
        },
      };
    },
  } as any;

  const response = await handleWorkforce(
    new Request("https://hadir.local/api/workforce/live"),
    { DB: db },
    { id: "manager-1", role: "manager" },
    "/api/workforce/live",
  );

  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  assert.deepEqual(payload.pagination, {
    page: 1,
    pageSize: 20,
    total: 45,
    totalPages: 3,
  });
  assert.deepEqual(employeeBindings, ["manager", "manager-1", 20, 0]);
});
