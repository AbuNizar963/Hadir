import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSessionExpired,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_MAX_AGE_MS,
} from "../../src/session-expiry";

test("session expiry uses the shared maximum age and idle timeout boundaries", () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  const iso = (value: number) => new Date(value).toISOString();

  assert.equal(
    isSessionExpired(iso(now - SESSION_MAX_AGE_MS), iso(now), now),
    false,
  );
  assert.equal(
    isSessionExpired(iso(now - SESSION_MAX_AGE_MS - 1), iso(now), now),
    true,
  );
  assert.equal(
    isSessionExpired(iso(now - 1), iso(now - SESSION_IDLE_TIMEOUT_MS), now),
    false,
  );
  assert.equal(
    isSessionExpired(iso(now - 1), iso(now - SESSION_IDLE_TIMEOUT_MS - 1), now),
    true,
  );
});

test("session timestamps too far in the future fail closed", () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  const future = new Date(now + 6 * 60 * 1000).toISOString();

  assert.equal(isSessionExpired(future, future, now), true);
});

test("malformed or missing session timestamps fail closed", () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  assert.equal(isSessionExpired(null, new Date(now).toISOString(), now), true);
  assert.equal(isSessionExpired("not-a-date", "not-a-date", now), true);
});
