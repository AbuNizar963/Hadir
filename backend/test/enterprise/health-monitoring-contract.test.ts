import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const apiSource = readFileSync(
  resolve(process.cwd(), "src/index.ts"),
  "utf8",
);
const monitoringWorkflow = readFileSync(
  resolve(process.cwd(), "../.github/workflows/production-monitoring.yml"),
  "utf8",
);

test("API health response exposes the D1 status consumed by production monitoring", () => {
  const healthRouteStart = apiSource.indexOf(
    'if (path === "/api/health" && req.method === "GET")',
  );
  const healthRouteEnd = apiSource.indexOf(
    'if (path === "/api/bootstrap" && req.method === "GET")',
    healthRouteStart,
  );

  assert.ok(healthRouteStart >= 0, "API health route must exist");
  assert.ok(healthRouteEnd > healthRouteStart, "API health route must be bounded");
  const healthRoute = apiSource.slice(healthRouteStart, healthRouteEnd);

  assert.match(healthRoute, /await env\.DB\.prepare\("SELECT 1 AS ok"\)\.first\(\)/);
  assert.match(healthRoute, /database:\s*"D1"/);
  assert.match(healthRoute, /d1:\s*true/);
});

test("production monitoring checks the explicit D1 health field", () => {
  assert.match(
    monitoringWorkflow,
    /payload\.get\("ok"\) is not True or payload\.get\("d1"\) is not True/,
  );
});
