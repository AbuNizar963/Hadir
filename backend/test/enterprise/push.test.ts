import assert from "node:assert/strict";
import test from "node:test";
import type {
  PushPayload,
  SendPushOptions,
  VapidConfig,
} from "@mmmike/web-push/send";
import {
  isAllowedWebPushEndpoint,
  sendUserPush,
  type PushEnv,
  type PushSubscriptionData,
} from "../../src/push";

const env: PushEnv = {
  VAPID_PUBLIC_KEY: "public-key",
  VAPID_PRIVATE_KEY: "private-key",
  VAPID_SUBJECT: "mailto:ops@example.test",
};

const subscription: PushSubscriptionData = {
  endpoint: "https://fcm.googleapis.com/fcm/send/test-subscription",
  keys: { p256dh: "p256dh-key", auth: "auth-key" },
};

const payload = {
  title: "Shift update",
  body: "Your shift was updated.",
};

test("a provider false result is classified as an expired 404/410 subscription", async () => {
  let timeoutMs = 0;
  const sender = async (
    _subscription: PushSubscriptionData,
    _payload: PushPayload,
    _vapid: VapidConfig,
    options?: SendPushOptions,
  ): Promise<boolean> => {
    timeoutMs = Number(options?.timeoutMs || 0);
    return false;
  };

  const result = await sendUserPush(env, subscription, payload, sender);

  assert.deepEqual(result, {
    ok: false,
    configured: true,
    status: 410,
    error: "PUSH_SUBSCRIPTION_GONE",
  });
  assert.equal(timeoutMs, 15_000);
});

test("successful provider acceptance is returned as delivered", async () => {
  const result = await sendUserPush(
    env,
    subscription,
    payload,
    async () => true,
  );

  assert.deepEqual(result, { ok: true, configured: true });
});

test("provider Retry-After metadata is preserved for the outbox", async () => {
  const result = await sendUserPush(
    env,
    subscription,
    payload,
    async () => {
      throw Object.assign(new Error("Rate limited"), {
        statusCode: 429,
        retryAfterMs: 180_000,
      });
    },
  );

  assert.deepEqual(result, {
    ok: false,
    configured: true,
    status: 429,
    error: "PUSH_PROVIDER_FAILED",
    retryAfterMs: 180_000,
  });
});

test("missing VAPID configuration defers without calling the provider", async () => {
  let called = false;
  const result = await sendUserPush(
    {},
    subscription,
    payload,
    async () => {
      called = true;
      return true;
    },
  );

  assert.deepEqual(result, { ok: false, configured: false });
  assert.equal(called, false);
});

test("unsupported push endpoints are rejected before the provider call", async () => {
  let called = false;
  const result = await sendUserPush(
    env,
    { ...subscription, endpoint: "https://127.0.0.1/private" },
    payload,
    async () => {
      called = true;
      return true;
    },
  );

  assert.equal(isAllowedWebPushEndpoint("https://127.0.0.1/private"), false);
  assert.deepEqual(result, {
    ok: false,
    configured: true,
    status: 400,
    error: "PUSH_ENDPOINT_NOT_ALLOWED",
  });
  assert.equal(called, false);
});
