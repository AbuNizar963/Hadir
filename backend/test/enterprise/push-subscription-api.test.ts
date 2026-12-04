import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import { handlePushSubscriptionApi } from "../../src/push-subscription-api";
import { isAllowedWebPushEndpoint } from "../../src/push";

const actor = { id: "employee-1", role: "staff" };
const origin = "https://hadir.example";
const configuredEnv = (DB: any) => ({
  DB,
  VAPID_PUBLIC_KEY: "public-vapid-key-for-tests",
  VAPID_PRIVATE_KEY: "private-vapid-key-for-tests",
  VAPID_SUBJECT: "mailto:push@hadir.example",
});
const subscription = (endpoint = "https://fcm.googleapis.com/fcm/send/test-endpoint", p256dh = "abcdefghijklmnopQRSTUVWX") => ({
  endpoint,
  keys: { p256dh, auth: "authKey0123456789ABCDEFG" },
});
const postRequest = (body: unknown) =>
  new Request("https://api.hadir.example/api/push/subscription", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-session" },
    body: JSON.stringify(body),
  });

test("public-key endpoint exposes only the public key when all VAPID settings exist", async () => {
  const { DB } = createTestDb();
  const response = await handlePushSubscriptionApi(
    new Request("https://api.hadir.example/api/push/public-key"),
    configuredEnv(DB),
    null,
    origin,
  );
  assert.equal(response?.status, 200);
  const body = await response!.json() as any;
  assert.equal(body.configured, true);
  assert.equal(body.publicKey, "public-vapid-key-for-tests");
  assert.equal("privateKey" in body, false);
});

test("authenticated browser subscription is persisted and refreshed for its owner", async () => {
  const { DB } = createTestDb();
  const env = configuredEnv(DB);
  const first = await handlePushSubscriptionApi(
    postRequest({ userId: actor.id, subscription: subscription() }),
    env,
    actor,
    origin,
  );
  assert.equal(first?.status, 200);
  assert.deepEqual(await first!.json(), { ok: true });

  const before = await DB.prepare(
    "SELECT id,user_id,p256dh,auth FROM push_subscriptions LIMIT 1",
  ).first<any>();
  assert.equal(before?.user_id, actor.id);
  assert.equal(before?.p256dh, "abcdefghijklmnopQRSTUVWX");

  const refreshed = await handlePushSubscriptionApi(
    postRequest({
      userId: actor.id,
      subscription: subscription(
        "https://fcm.googleapis.com/fcm/send/test-endpoint",
        "ZYXWVUTSRQponmlkjihgfedc",
      ),
    }),
    env,
    actor,
    origin,
  );
  assert.equal(refreshed?.status, 200);
  const after = await DB.prepare(
    "SELECT id,user_id,p256dh FROM push_subscriptions LIMIT 1",
  ).first<any>();
  assert.equal(after?.id, before?.id);
  assert.equal(after?.p256dh, "ZYXWVUTSRQponmlkjihgfedc");
});

test("subscription ownership cannot be transferred by another authenticated user", async () => {
  const { DB } = createTestDb();
  const env = configuredEnv(DB);
  const first = await handlePushSubscriptionApi(
    postRequest({ userId: actor.id, subscription: subscription() }),
    env,
    actor,
    origin,
  );
  assert.equal(first?.status, 200);

  const otherActor = { id: "employee-2", role: "staff" };
  const conflict = await handlePushSubscriptionApi(
    postRequest({ userId: otherActor.id, subscription: subscription() }),
    env,
    otherActor,
    origin,
  );
  assert.equal(conflict?.status, 409);
  const row = await DB.prepare(
    "SELECT user_id FROM push_subscriptions LIMIT 1",
  ).first<any>();
  assert.equal(row?.user_id, actor.id);
});

test("invalid origins, user spoofing, missing auth and missing VAPID fail closed", async () => {
  const { DB } = createTestDb();
  const env = configuredEnv(DB);

  const invalidEndpoint = await handlePushSubscriptionApi(
    postRequest({
      userId: actor.id,
      subscription: subscription("https://127.0.0.1/private"),
    }),
    env,
    actor,
    origin,
  );
  assert.equal(invalidEndpoint?.status, 400);

  const spoofedUser = await handlePushSubscriptionApi(
    postRequest({ userId: "employee-2", subscription: subscription() }),
    env,
    actor,
    origin,
  );
  assert.equal(spoofedUser?.status, 403);

  const unauthenticated = await handlePushSubscriptionApi(
    postRequest({ subscription: subscription() }),
    env,
    null,
    origin,
  );
  assert.equal(unauthenticated?.status, 401);

  const unconfigured = await handlePushSubscriptionApi(
    postRequest({ userId: actor.id, subscription: subscription() }),
    { DB },
    actor,
    origin,
  );
  assert.equal(unconfigured?.status, 503);
});

test("subscription deletion is scoped to the authenticated owner", async () => {
  const { DB } = createTestDb();
  const env = configuredEnv(DB);
  const created = await handlePushSubscriptionApi(
    postRequest({ userId: actor.id, subscription: subscription() }),
    env,
    actor,
    origin,
  );
  assert.equal(created?.status, 200);

  const endpoint = subscription().endpoint;
  const deleteRequest = new Request("https://api.hadir.example/api/push/subscription", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer test-session" },
    body: JSON.stringify({ endpoint }),
  });
  const denied = await handlePushSubscriptionApi(
    deleteRequest.clone(),
    env,
    { id: "employee-2", role: "staff" },
    origin,
  );
  assert.equal(denied?.status, 200);
  assert.equal((await denied!.json() as any).removed, 0);

  const removed = await handlePushSubscriptionApi(
    deleteRequest,
    env,
    actor,
    origin,
  );
  assert.equal(removed?.status, 200);
  assert.equal((await removed!.json() as any).removed, 1);
});

test("push delivery endpoint allowlist rejects non-provider and deceptive hosts", () => {
  assert.equal(isAllowedWebPushEndpoint("https://fcm.googleapis.com/fcm/send/token"), true);
  assert.equal(isAllowedWebPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/token"), true);
  assert.equal(isAllowedWebPushEndpoint("https://web.push.apple.com/token"), true);
  assert.equal(isAllowedWebPushEndpoint("https://wns2.notify.windows.com/w/?token=abc"), true);
  assert.equal(isAllowedWebPushEndpoint("https://fcm.googleapis.com.attacker.test/token"), false);
  assert.equal(isAllowedWebPushEndpoint("http://fcm.googleapis.com/token"), false);
  assert.equal(isAllowedWebPushEndpoint("https://127.0.0.1/private"), false);
});
