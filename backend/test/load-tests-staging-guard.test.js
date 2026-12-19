import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveStagingLoadTarget } from "../load-tests/staging-guard.mjs";

const confirmation = "YES_I_CONFIRM_STAGING_ONLY";
const stagingUrl = "https://hadir-api-rollout-stage.abunizar963.workers.dev";
const stagingOrigin = "https://preview-hadir.example.test";

function target(overrides = {}) {
  return resolveStagingLoadTarget({
    baseUrl: stagingUrl,
    origin: stagingOrigin,
    confirmation,
    date: "2026-12-19",
    ...overrides,
  });
}

test("staging load guard accepts only the dedicated Hadir staging Worker", () => {
  assert.deepEqual(target(), {
    baseUrl: stagingUrl,
    origin: stagingOrigin,
    date: "2026-12-19",
  });
});

test("staging load guard rejects another hostname even when it contains staging", () => {
  assert.throws(
    () => target({ baseUrl: "https://attacker-staging.example.com" }),
    /dedicated Hadir staging Worker hostname/,
  );
});

test("staging load guard rejects per-deployment production Pages aliases", () => {
  assert.throws(
    () => target({ origin: "https://fa38fa98.hadir-9rq.pages.dev" }),
    /Production hosts are forbidden/,
  );
  assert.throws(
    () => target({ origin: "https://another-deployment.hadir-9rq.pages.dev" }),
    /Production hosts are forbidden/,
  );
});

test("staging load guard rejects the production Worker", () => {
  assert.throws(
    () => target({ baseUrl: "https://hadir-api.abunizar963.workers.dev" }),
    /Production hosts are forbidden/,
  );
});

test("staging load guard rejects non-standard ports", () => {
  assert.throws(
    () => target({ baseUrl: stagingUrl + ":8443" }),
    /standard HTTPS port/,
  );
});

test("staging load guard requires explicit confirmation and a real calendar date", () => {
  assert.throws(
    () => target({ confirmation: "" }),
    /Explicit staging-only confirmation/,
  );
  assert.throws(
    () => target({ date: "2026-02-30" }),
    /real YYYY-MM-DD calendar date/,
  );
});
