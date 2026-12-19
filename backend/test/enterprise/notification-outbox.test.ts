import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import { sendUserPush } from "../../src/push";
import {
  enqueueNotification,
  getNotificationOutboxStatus,
  retryNotificationDeadLetter,
  runNotificationOutbox,
} from "../../src/notification-outbox";

async function addSubscription(
  DB: any,
  id: string,
  userId = "employee-1",
  endpoint = `https://push.example.test/${id}`,
) {
  await DB.prepare(
    "INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      userId,
      endpoint,
      "p256dh",
      "auth",
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();
}

test("notification and per-subscription outbox rows are committed together", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-1");
  await addSubscription(DB, "sub-2");

  const queued = await enqueueNotification(
    DB as any,
    "employee-1",
    {
      title: "Shift update",
      body: "Your shift was updated.",
      url: "/employee",
      type: "info",
    },
    "request-created:test-shift-1",
    "info",
  );

  assert.ok(queued.notificationId);
  assert.equal(queued.queued, 2);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    1,
  );
  assert.equal(
    Number(
      (
        await DB.prepare(
          "SELECT COUNT(*) AS count FROM notification_outbox WHERE notification_id=?",
        )
          .bind(queued.notificationId)
          .first<any>()
      )?.count,
    ),
    2,
  );
});

test("duplicate event keys reuse one notification and do not queue again", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-idempotent");
  const payload = { title: "Request received", body: "We received your request." };

  const first = await enqueueNotification(
    DB as any,
    "employee-1",
    payload,
    "request-created:req-1",
  );
  const retry = await enqueueNotification(
    DB as any,
    "employee-1",
    payload,
    "request-created:req-1",
  );

  assert.equal(retry.notificationId, first.notificationId);
  assert.equal(first.queued, 1);
  assert.equal(retry.queued, 0);

  await addSubscription(DB, "sub-added-after-event");
  const laterRetry = await enqueueNotification(
    DB as any,
    "employee-1",
    payload,
    "request-created:req-1",
  );
  assert.equal(laterRetry.queued, 0);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    1,
  );
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notification_outbox").first<any>())?.count),
    1,
  );
});

test("concurrent enqueue calls for one event create only one notification and delivery", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-concurrent-event");
  const payload = { title: "Decision recorded", body: "The request was approved." };
  const [first, second] = await Promise.all([
    enqueueNotification(DB as any, "employee-1", payload, "request-decision:req-2"),
    enqueueNotification(DB as any, "employee-1", payload, "request-decision:req-2"),
  ]);

  assert.equal(first.notificationId, second.notificationId);
  assert.equal(first.queued + second.queued, 1);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    1,
  );
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notification_outbox").first<any>())?.count),
    1,
  );
});

test("the same event key cannot be reused with different notification content", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-payload-conflict");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Request received", body: "Original event payload." },
    "request-created:req-3",
  );

  await assert.rejects(
    enqueueNotification(
      DB as any,
      "employee-1",
      { title: "Request changed", body: "Different event payload." },
      "request-created:req-3",
    ),
    /NOTIFICATION_IDEMPOTENCY_CONFLICT/,
  );
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    1,
  );
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notification_outbox").first<any>())?.count),
    1,
  );
});

test("an event key is independently deduplicated for each recipient", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-employee", "employee-1");
  await addSubscription(DB, "sub-manager", "manager-1");
  const payload = { title: "Request received", body: "A request was created." };

  const employee = await enqueueNotification(
    DB as any,
    "employee-1",
    payload,
    "request-created:req-4",
  );
  const manager = await enqueueNotification(
    DB as any,
    "manager-1",
    payload,
    "request-created:req-4",
  );

  assert.notEqual(employee.notificationId, manager.notificationId);
  assert.equal(employee.queued, 1);
  assert.equal(manager.queued, 1);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    2,
  );
});

test("transient push failures are retried with backoff and eventually delivered", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-retry");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Approval", body: "Approved." },
    "request-decision:test-1",
    "success",
  );

  const firstAt = new Date(Date.now() + 1_000);
  let attempts = 0;
  const first = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: firstAt,
      send: async () => {
        attempts += 1;
        return { ok: false, configured: true, status: 503 };
      },
    },
  );
  assert.equal(first.claimed, 1);
  assert.equal(first.retried, 1);
  assert.equal(attempts, 1);

  const pending = await DB.prepare(
    "SELECT status,attempts,available_at FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(pending?.status, "pending");
  assert.equal(Number(pending?.attempts), 1);

  const secondAt = new Date(Date.parse(String(pending?.available_at)) + 1_000);
  const second = await runNotificationOutbox(
    { DB: DB as any },
    { now: secondAt, send: async () => ({ ok: true, configured: true }) },
  );
  assert.equal(second.claimed, 1);
  assert.equal(second.delivered, 1);

  const delivered = await DB.prepare(
    "SELECT status,attempts,delivered_at,lease_token FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(delivered?.status, "delivered");
  assert.equal(Number(delivered?.attempts), 1);
  assert.ok(delivered?.delivered_at);
  assert.equal(delivered?.lease_token, null);
});

test("retry backoff adds bounded deterministic jitter", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-jitter");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Jitter", body: "Retry." },
    "test:jitter-1",
  );

  const at = new Date(Date.now() + 1_000);
  const result = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: at,
      random: () => 0.5,
      send: async () => ({ ok: false, configured: true, status: 503 }),
    },
  );

  assert.equal(result.retried, 1);
  const pending = await DB.prepare(
    "SELECT available_at FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(Date.parse(String(pending?.available_at)) - at.getTime(), 67_500);
});

test("429 Retry-After takes precedence over shorter exponential backoff", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-retry-after");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Rate limit", body: "Retry later." },
    "test:retry-after-1",
  );

  const at = new Date(Date.now() + 1_000);
  const result = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: at,
      random: () => 0,
      send: async () => ({
        ok: false,
        configured: true,
        status: 429,
        error: "PUSH_PROVIDER_FAILED",
        retryAfterMs: 180_000,
      }),
    },
  );

  assert.equal(result.retried, 1);
  const pending = await DB.prepare(
    "SELECT available_at FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(Date.parse(String(pending?.available_at)) - at.getTime(), 180_000);
});

test("provider Retry-After is capped to a safe 24-hour maximum", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-retry-after-cap");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Rate limit cap", body: "Retry later." },
    "test:retry-after-cap-1",
  );

  const at = new Date(Date.now() + 1_000);
  const result = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: at,
      random: () => 0,
      send: async () => ({
        ok: false,
        configured: true,
        status: 429,
        error: "PUSH_PROVIDER_FAILED",
        retryAfterMs: 7 * 24 * 60 * 60_000,
      }),
    },
  );

  assert.equal(result.retried, 1);
  const pending = await DB.prepare(
    "SELECT available_at FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(Date.parse(String(pending?.available_at)) - at.getTime(), 24 * 60 * 60_000);
});

test("missing VAPID configuration defers delivery without consuming retry attempts", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-unconfigured");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Notice", body: "Body." },
    "test:unconfigured-1",
  );

  const at = new Date(Date.now() + 1_000);
  const result = await runNotificationOutbox({ DB: DB as any }, { now: at });
  assert.equal(result.deferred, 1);

  const row = await DB.prepare(
    "SELECT status,attempts,last_error,available_at FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(row?.status, "pending");
  assert.equal(Number(row?.attempts), 0);
  assert.equal(row?.last_error, "PUSH_NOT_CONFIGURED");
  assert.ok(Date.parse(String(row?.available_at)) > at.getTime());
});

test("expired push subscriptions enter dead-letter and can be replayed after resubscription", async () => {
  const { DB } = createTestDb();
  await addSubscription(
    DB,
    "sub-gone",
    "employee-1",
    "https://fcm.googleapis.com/fcm/send/sub-gone",
  );
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Device notice", body: "Notice." },
    "test:device-notice-1",
  );

  const delivered = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: new Date(Date.now() + 1_000),
      send: async (_env, currentSubscription, currentPayload) =>
        sendUserPush(
          {
            VAPID_PUBLIC_KEY: "public-key",
            VAPID_PRIVATE_KEY: "private-key",
            VAPID_SUBJECT: "mailto:ops@example.test",
          },
          currentSubscription,
          currentPayload,
          async () => false,
        ),
    },
  );
  assert.equal(delivered.deadLettered, 1);

  const dead = await DB.prepare(
    "SELECT id,status,last_error,dead_lettered_at,attempts FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(dead?.status, "dead_letter");
  assert.equal(dead?.last_error, "PUSH_HTTP_410");
  assert.ok(dead?.dead_lettered_at);
  assert.equal(Number(dead?.attempts), 1);
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM push_subscriptions").first<any>())?.count),
    0,
  );

  await addSubscription(DB, "sub-replacement");
  assert.equal(
    await retryNotificationDeadLetter(DB as any, String(dead?.id)),
    true,
  );
  const replay = await DB.prepare(
    "SELECT status,attempts,last_error,dead_lettered_at,subscription_id FROM notification_outbox LIMIT 1",
  ).first<any>();
  assert.equal(replay?.status, "pending");
  assert.equal(Number(replay?.attempts), 0);
  assert.equal(replay?.last_error, null);
  assert.equal(replay?.dead_lettered_at, null);
  assert.equal(replay?.subscription_id, "sub-replacement");
});

test("push delivery concurrency stays within the configured batch bound", async () => {
  const { DB } = createTestDb();
  for (let index = 0; index < 12; index += 1) {
    await addSubscription(DB, `sub-concurrent-${index}`);
  }
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Batch", body: "Bounded delivery." },
    "test:batch-1",
  );

  let active = 0;
  let peak = 0;
  const result = await runNotificationOutbox(
    { DB: DB as any },
    {
      now: new Date(Date.now() + 1_000),
      send: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return { ok: true, configured: true };
      },
    },
  );

  assert.equal(result.claimed, 12);
  assert.equal(result.delivered, 12);
  assert.ok(peak > 1);
  assert.ok(peak <= 5);
});

test("concurrent cron invocations cannot claim the same active lease", async () => {
  const { DB } = createTestDb();
  await addSubscription(DB, "sub-race");
  await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Race", body: "One delivery." },
    "test:race-1",
  );

  let sends = 0;
  const options = {
    now: new Date(Date.now() + 1_000),
    send: async () => {
      sends += 1;
      return { ok: true, configured: true };
    },
  };
  const [first, second] = await Promise.all([
    runNotificationOutbox({ DB: DB as any }, options),
    runNotificationOutbox({ DB: DB as any }, options),
  ]);
  assert.equal(first.delivered + second.delivered, 1);
  assert.equal(sends, 1);
});

test("outbox health reports queue depth, oldest age, retry and expired-lease metrics", async () => {
  const { DB } = createTestDb();
  for (let index = 1; index <= 5; index += 1) {
    await addSubscription(DB as any, `sub-metrics-${index}`);
  }
  const queued = await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Queue metrics", body: "Synthetic metrics fixture." },
    "outbox-metrics:synthetic",
  );
  assert.equal(queued.queued, 5);

  const rows = await DB.prepare(
    "SELECT id,subscription_id FROM notification_outbox ORDER BY subscription_id",
  ).all<any>();
  const ids = (rows.results || []).map((row: any) => String(row.id));
  assert.equal(ids.length, 5);

  const now = new Date("2026-12-19T00:00:00.000Z");
  const iso = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const isoAhead = (minutesAhead: number) =>
    new Date(now.getTime() + minutesAhead * 60_000).toISOString();

  await DB.prepare(
    "UPDATE notification_outbox SET status='pending',attempts=0,available_at=?,created_at=?,updated_at=? WHERE id=?",
  ).bind(iso(1), iso(12), iso(12), ids[0]).run();
  await DB.prepare(
    "UPDATE notification_outbox SET status='pending',attempts=2,available_at=?,created_at=?,updated_at=? WHERE id=?",
  ).bind(isoAhead(5), iso(6), iso(6), ids[1]).run();
  await DB.prepare(
    "UPDATE notification_outbox SET status='processing',attempts=1,lease_token='synthetic-lease',lease_until=?,created_at=?,updated_at=? WHERE id=?",
  ).bind(iso(1), iso(8), iso(8), ids[2]).run();
  await DB.prepare(
    "UPDATE notification_outbox SET status='delivered',delivered_at=?,created_at=?,updated_at=? WHERE id=?",
  ).bind(iso(1), iso(3), iso(1), ids[3]).run();
  await DB.prepare(
    "UPDATE notification_outbox SET status='dead_letter',dead_lettered_at=?,created_at=?,updated_at=? WHERE id=?",
  ).bind(iso(1), iso(15), iso(1), ids[4]).run();

  const status = await getNotificationOutboxStatus({ DB: DB as any }, now);
  assert.equal(status.available, true);
  assert.equal(status.pending, 2);
  assert.equal(status.ready, 1);
  assert.equal(status.retrying, 1);
  assert.equal(status.processing, 1);
  assert.equal(status.expiredLeases, 1);
  assert.equal(status.deadLettered, 1);
  assert.equal(status.outstanding, 3);
  assert.equal(status.oldestPendingAt, iso(12));
  assert.equal(status.oldestPendingAgeMs, 12 * 60_000);
  assert.equal(status.oldestProcessingAt, iso(8));
  assert.equal(status.oldestOutstandingAt, iso(12));
  assert.equal(status.oldestOutstandingAgeMs, 12 * 60_000);
});

test("default outbox batch drains at most 50 rows per tick and preserves bounded send concurrency", async () => {
  const { DB } = createTestDb();
  for (let index = 0; index < 60; index += 1) {
    await addSubscription(DB, `sub-capacity-${index}`);
  }
  const queued = await enqueueNotification(
    DB as any,
    "employee-1",
    { title: "Capacity test", body: "Synthetic bounded batch." },
    "test:capacity-60",
  );
  assert.equal(queued.queued, 60);

  const now = new Date(Date.now() + 1_000);
  let active = 0;
  let peak = 0;
  const send = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active -= 1;
    return { ok: true as const, configured: true as const };
  };

  const first = await runNotificationOutbox({ DB: DB as any }, { now, send });
  assert.deepEqual(first, {
    claimed: 50,
    delivered: 50,
    retried: 0,
    deadLettered: 0,
    deferred: 0,
  });
  assert.ok(peak > 1);
  assert.ok(peak <= 5);

  const second = await runNotificationOutbox({ DB: DB as any }, { now, send });
  assert.deepEqual(second, {
    claimed: 10,
    delivered: 10,
    retried: 0,
    deadLettered: 0,
    deferred: 0,
  });

  const status = await getNotificationOutboxStatus({ DB: DB as any }, now);
  assert.equal(status.pending, 0);
  assert.equal(status.processing, 0);
  assert.equal(status.outstanding, 0);
});
