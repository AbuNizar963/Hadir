import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "../../src/system-timezone";
import { createTestDb } from "./d1";

test("configured timezone reads a JSON-encoded IANA zone", async () => {
  const { d1 } = createTestDb();
  d1.db.prepare("INSERT INTO settings(key,value) VALUES('timezone',?)").run(
    JSON.stringify("America/New_York"),
  );

  assert.equal(
    await getConfiguredSystemTimeZone(d1 as any),
    "America/New_York",
  );
});

test("configured timezone supports legacy plain-text settings", async () => {
  const { d1 } = createTestDb();
  d1.db.prepare("INSERT INTO settings(key,value) VALUES('timezone',?)").run(
    "Europe/Istanbul",
  );

  assert.equal(
    await getConfiguredSystemTimeZone(d1 as any),
    "Europe/Istanbul",
  );
});

test("invalid stored timezone safely falls back to a valid application timezone", async () => {
  const { d1 } = createTestDb();
  d1.db.prepare("INSERT INTO settings(key,value) VALUES('timezone',?)").run(
    "Mars/Olympus_Mons",
  );

  assert.equal(
    await getConfiguredSystemTimeZone(d1 as any, "America/Los_Angeles"),
    "America/Los_Angeles",
  );
});

test("invalid stored and application timezones fall back to the canonical default", async () => {
  const { d1 } = createTestDb();
  d1.db.prepare("INSERT INTO settings(key,value) VALUES('timezone',?)").run(
    "Mars/Olympus_Mons",
  );

  assert.equal(
    await getConfiguredSystemTimeZone(d1 as any, "Not/A_Timezone"),
    DEFAULT_SYSTEM_TIME_ZONE,
  );
});

test("database failures still validate the application timezone fallback", async () => {
  const unavailableDb = {
    prepare() {
      throw new Error("D1 unavailable");
    },
  };

  assert.equal(
    await getConfiguredSystemTimeZone(unavailableDb as any, "Not/A_Timezone"),
    DEFAULT_SYSTEM_TIME_ZONE,
  );
  assert.equal(
    await getConfiguredSystemTimeZone(unavailableDb as any, "Europe/Istanbul"),
    "Europe/Istanbul",
  );
});
