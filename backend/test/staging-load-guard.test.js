import test from "node:test";
import assert from "node:assert/strict";
import { resolveStagingLoadTarget } from "../load-tests/staging-guard.mjs";

const valid = {
  baseUrl: "https://hadir-api-rollout-stage.abunizar963.workers.dev",
  origin: "https://hadir-stage.pages.dev",
  confirmation: "YES_I_CONFIRM_STAGING_ONLY",
  date: "2026-12-19",
};

test("staging load guard accepts an explicitly confirmed HTTPS stage Worker", () => {
  assert.deepEqual(resolveStagingLoadTarget(valid), {
    baseUrl: "https://hadir-api-rollout-stage.abunizar963.workers.dev",
    origin: "https://hadir-stage.pages.dev",
    date: "2026-12-19",
  });
});

test("staging load guard rejects the production Worker and Pages hostnames", () => {
  assert.throws(
    () => resolveStagingLoadTarget({
      ...valid,
      baseUrl: "https://hadir-api.abunizar963.workers.dev",
    }),
    /Production hosts are forbidden/,
  );
  assert.throws(
    () => resolveStagingLoadTarget({
      ...valid,
      origin: "https://hadir-9rq.pages.dev",
    }),
    /Production hosts are forbidden/,
  );
});

test("staging load guard rejects unmarked hosts and missing confirmation", () => {
  assert.throws(
    () => resolveStagingLoadTarget({
      ...valid,
      baseUrl: "https://hadir-api.abunizar963.workers.dev.evil.example",
    }),
    /must explicitly identify a stage/,
  );
  assert.throws(
    () => resolveStagingLoadTarget({
      ...valid,
      confirmation: "",
    }),
    /Explicit staging-only confirmation/,
  );
});

test("staging load guard rejects insecure URLs, URL credentials, and paths", () => {
  assert.throws(
    () => resolveStagingLoadTarget({ ...valid, baseUrl: "http://hadir-api-stage.example" }),
    /must use HTTPS/,
  );
  assert.throws(
    () => resolveStagingLoadTarget({ ...valid, baseUrl: "https://user:pass@hadir-api-stage.example" }),
    /must not contain credentials/,
  );
  assert.throws(
    () => resolveStagingLoadTarget({ ...valid, origin: "https://hadir-stage.pages.dev/api" }),
    /must be an origin without a path/,
  );
});

test("staging load guard rejects impossible dates", () => {
  for (const date of ["2026-02-30", "2026-13-01", "not-a-date"]) {
    assert.throws(
      () => resolveStagingLoadTarget({ ...valid, date }),
      /real YYYY-MM-DD calendar date/,
    );
  }
});
