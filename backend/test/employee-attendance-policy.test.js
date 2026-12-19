import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("employee attendance policy is exposed only to authenticated staff", async () => {
  const source = await readFile(
    new URL("../src/index.ts", import.meta.url),
    "utf8",
  );
  const route = source.match(
    /path === "\/api\/employee\/attendance-policy"[\s\S]*?(?=if \(path === "\/api\/admins")/,
  )?.[0];

  assert.ok(route, "employee attendance policy route must exist");
  assert.match(route, /actor\.role !== "staff"/);
  assert.match(route, /SELECT key,value FROM settings WHERE key IN \('allowEarlyCheckIn','earlyCheckInGraceMinutes'\)/);
  assert.match(route, /values\.allowEarlyCheckIn === true/);
  assert.match(route, /Math\.min\(\s*180/);
  assert.match(route, /earlyCheckInGraceMinutes: allowEarlyCheckIn \? graceMinutes : 0/);
});
