import { test } from "node:test";
import assert from "node:assert/strict";
import { dateKey, localDateTime } from "../../src/attendance-period";
import { DEFAULT_SYSTEM_TIME_ZONE } from "../../src/system-timezone";

test("attendance period defaults to the canonical system timezone", () => {
  assert.equal(DEFAULT_SYSTEM_TIME_ZONE, "Asia/Damascus");
  assert.equal(dateKey(new Date("2026-03-02T22:30:00.000Z")), "2026-03-03");
});

test("attendance period resolves default wall-clock times in the canonical zone", () => {
  assert.equal(
    localDateTime("2026-03-03", "01:30").toISOString(),
    "2026-03-02T22:30:00.000Z",
  );
});

test("attendance period honors an explicitly configured timezone", () => {
  assert.equal(
    dateKey(new Date("2026-03-02T22:30:00.000Z"), "UTC"),
    "2026-03-02",
  );
});
