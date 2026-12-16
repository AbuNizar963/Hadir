import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import test from "node:test";

const source = readFileSync(resolve(process.cwd(), "src/workforce.ts"), "utf8");

function anomalyQuery() {
  const routeStart = source.indexOf('if (pathname === "/api/anomalies/scan" && method === "POST")');
  const routeEnd = source.indexOf('if (pathname === "/api/escape-events" && method === "POST")', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "anomaly scan route must exist");
  const route = source.slice(routeStart, routeEnd);
  const statementMarker = "const rejectedCounts = await env.DB.prepare(";
  const statementStart = route.indexOf(statementMarker);
  assert.ok(statementStart >= 0, "anomaly scan must use one grouped aggregate query");
  const sqlStart = route.indexOf('"', statementStart + statementMarker.length);
  const sqlEnd = route.indexOf('"', sqlStart + 1);
  assert.ok(sqlStart >= 0 && sqlEnd > sqlStart, "aggregate SQL must be a complete string literal");
  return { route, sql: route.slice(sqlStart + 1, sqlEnd) };
}

test("anomaly scan aggregates rejected actions in one query and batches event inserts", () => {
  const { route, sql } = anomalyQuery();
  assert.ok(sql.includes("GROUP BY a.employee_id HAVING COUNT(*)>=3"));
  assert.ok(sql.includes("e.status='active'"));
  assert.ok(route.includes("env.DB.batch(inserts.slice(offset, offset + 50))"));
  assert.ok(!route.includes("for (const e of es"));
});

test("anomaly aggregate query counts only active employees and the seven-day rejection window", () => {
  const { sql } = anomalyQuery();
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE employees (id TEXT PRIMARY KEY, status TEXT NOT NULL);");
  db.exec("CREATE TABLE audit (employee_id TEXT NOT NULL, result TEXT NOT NULL, timestamp TEXT NOT NULL);");
  db.exec("INSERT INTO employees VALUES ('active-1', 'active'), ('inactive-1', 'suspended');");
  db.exec("INSERT INTO audit VALUES " +
    "('active-1', 'rejected', datetime('now', '-1 day'))," +
    "('active-1', 'rejected', datetime('now', '-2 day'))," +
    "('active-1', 'rejected', datetime('now', '-3 day'))," +
    "('active-1', 'rejected', datetime('now', '-8 day'))," +
    "('inactive-1', 'rejected', datetime('now', '-1 day'))," +
    "('inactive-1', 'rejected', datetime('now', '-2 day'))," +
    "('inactive-1', 'rejected', datetime('now', '-3 day'));");
  const result = db.prepare(sql).all();
  assert.deepEqual(result.map((row) => ({ ...row })), [{ employeeId: "active-1", rejectedCount: 3 }]);
  db.close();
});
