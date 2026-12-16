import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import test from "node:test";

const source = readFileSync(resolve(process.cwd(), "src/workforce.ts"), "utf8");

test("anomaly scan aggregates rejected actions in one query and batches event inserts", () => {
  const routeStart = source.indexOf('if (pathname === "/api/anomalies/scan" && method === "POST")');
  const routeEnd = source.indexOf('if (pathname === "/api/escape-events" && method === "POST")', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = source.slice(routeStart, routeEnd);
  const queryMatch = route.match(/const rejectedCounts = await env\\.DB\\.prepare\\(\\s*"([^"]+)"\\s*\\)/);
  assert.ok(queryMatch, "anomaly scan must use one grouped aggregate query");
  assert.match(queryMatch[1], /GROUP BY a\\.employee_id HAVING COUNT\\(\\*\\)>=3/);
  assert.match(queryMatch[1], /e\\.status='active'/);
  assert.match(route, /env\\.DB\\.batch\\(inserts\\.slice\\(offset, offset \\+ 50\\)\\)/);
  assert.doesNotMatch(route, /for \\(const e of es/);
});

test("anomaly aggregate query counts only active employees and the seven-day rejection window", () => {
  const routeStart = source.indexOf('if (pathname === "/api/anomalies/scan" && method === "POST")');
  const routeEnd = source.indexOf('if (pathname === "/api/escape-events" && method === "POST")', routeStart);
  const route = source.slice(routeStart, routeEnd);
  const queryMatch = route.match(/const rejectedCounts = await env\\.DB\\.prepare\\(\\s*"([^"]+)"\\s*\\)/);
  assert.ok(queryMatch, "grouped query must remain available for behavior verification");

  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE employees (id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE audit (employee_id TEXT NOT NULL, result TEXT NOT NULL, timestamp TEXT NOT NULL);
    INSERT INTO employees VALUES ('active-1', 'active'), ('inactive-1', 'suspended');
    INSERT INTO audit VALUES
      ('active-1', 'rejected', datetime('now', '-1 day')),
      ('active-1', 'rejected', datetime('now', '-2 day')),
      ('active-1', 'rejected', datetime('now', '-3 day')),
      ('active-1', 'rejected', datetime('now', '-8 day')),
      ('inactive-1', 'rejected', datetime('now', '-1 day')),
      ('inactive-1', 'rejected', datetime('now', '-2 day')),
      ('inactive-1', 'rejected', datetime('now', '-3 day'));
  `);
  const result = db.prepare(queryMatch[1]).all();
  assert.deepEqual(result, [{ employeeId: "active-1", rejectedCount: 3 }]);
  db.close();
});
