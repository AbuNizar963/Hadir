import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const httpScript = readFileSync(
  resolve(process.cwd(), "load-tests/read-only-staging.k6.js"),
  "utf8",
);
const realtimeScript = readFileSync(
  resolve(process.cwd(), "load-tests/realtime-staging.k6.js"),
  "utf8",
);
const guardSource = readFileSync(
  resolve(process.cwd(), "load-tests/staging-guard.mjs"),
  "utf8",
);

test("HTTP load workload uses only GET requests during the VU phase", () => {
  const start = httpScript.indexOf("export default function (data)");
  const end = httpScript.indexOf("export function teardown(data)", start);
  assert.ok(start >= 0 && end > start);
  const vuWorkload = httpScript.slice(start, end);
  assert.match(vuWorkload, /readEndpoint\(/);
  assert.match(httpScript, /const response = http\.get\(/);
  assert.doesNotMatch(vuWorkload, /http\.(?:post|put|patch|del)\s*\(/);
  assert.match(vuWorkload, /api\/employees\?page=1&pageSize=20/);
  assert.match(vuWorkload, /api\/manager\/daily-status/);
  assert.match(vuWorkload, /api\/manager\/attendance-center/);
});

test("HTTP workload verifies current organization day before attendance-center load", () => {
  assert.match(httpScript, /api\/system\/timezone/);
  assert.match(httpScript, /target\.date !== currentOrganizationDay/);
  assert.match(httpScript, /historical attendance-center requests are excluded/);
});

test("load workloads include only explicit staging VU levels up to 1000", () => {
  for (const script of [httpScript, realtimeScript]) {
    assert.match(script, /\[25, 100, 250, 500, 1000\]/);
    assert.match(script, /HADIR_MAX_VUS/);
    assert.match(script, /HADIR_STAGING_CONFIRM/);
    assert.doesNotMatch(
      script,
      /hadir-9rq\.pages\.dev|hadir-api\.abunizar963\.workers\.dev/,
    );
  }
  assert.match(guardSource, /YES_I_CONFIRM_STAGING_ONLY/);
});

test("Realtime workload opens the authenticated realtime endpoint and holds the socket", () => {
  const start = realtimeScript.indexOf("export default function (data)");
  const end = realtimeScript.indexOf("export function teardown(data)", start);
  assert.ok(start >= 0 && end > start);
  const vuWorkload = realtimeScript.slice(start, end);
  assert.match(vuWorkload, /ws\.connect\s*\(/);
  assert.match(vuWorkload, /"\/api\/realtime"/);
  assert.match(vuWorkload, /cookie:\s*"hadir_session="\s*\+\s*encodeURIComponent\(token\)/);
  assert.doesNotMatch(vuWorkload, /\/api\/realtime\?token=/);
  assert.match(vuWorkload, /socket\.setTimeout/);
  assert.doesNotMatch(vuWorkload, /http\.(?:post|put|patch|del)\s*\(/);
});

test("k6 workload files are valid JavaScript modules", () => {
  for (const file of [
    "load-tests/read-only-staging.k6.js",
    "load-tests/realtime-staging.k6.js",
    "load-tests/staging-guard.mjs",
  ]) {
    execFileSync(process.execPath, ["--check", resolve(process.cwd(), file)], {
      stdio: "pipe",
    });
  }
});
