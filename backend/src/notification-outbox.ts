import {
  sendUserPush,
  type PushSubscriptionData,
} from "./push";

export type NotificationPushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  type?: string;
};

export type NotificationOutboxEnv = {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};

type OutboxRow = {
  id: string;
  notification_id: string;
  subscription_id: string;
  payload_json: string;
  attempts: number;
  endpoint: string | null;
  p256dh: string | null;
  auth: string | null;
};

type PushResult = Awaited<ReturnType<typeof sendUserPush>>;
type PushSender = (
  env: NotificationOutboxEnv,
  subscription: PushSubscriptionData,
  payload: NotificationPushPayload,
) => Promise<PushResult>;

const MAX_ATTEMPTS = 8;
const MAX_BATCH_SIZE = 50;
const OUTBOX_SEND_CONCURRENCY = 5;
const LEASE_MINUTES = 10;
const CONFIG_RETRY_MINUTES = 15;
const MAX_PROVIDER_RETRY_AFTER_MS = 24 * 60 * 60_000;

function isoAfter(value: Date, minutes: number): string {
  return new Date(value.getTime() + minutes * 60_000).toISOString();
}

function changed(result: { meta?: { changes?: number } } | undefined): number {
  return Number(result?.meta?.changes || 0);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function mapLimit<T>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.min(limit, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        const item = items[index];
        if (item === undefined) return;
        await mapper(item);
      }
    }),
  );
}

/**
 * Persist the in-app notification and one durable push-delivery row per
 * currently registered subscription in the same D1 transaction.
 */
export async function enqueueNotification(
  db: D1Database,
  recipientId: string,
  payload: NotificationPushPayload,
  idempotencyKey: string,
  severity = "info",
): Promise<{ notificationId: string; queued: number }> {
  const recipient = String(recipientId || "").trim();
  const eventKey = String(idempotencyKey || "").trim();
  const title = String(payload.title || "").trim();
  const body = String(payload.body || "");
  if (!recipient) throw new Error("NOTIFICATION_RECIPIENT_REQUIRED");
  if (!title) throw new Error("NOTIFICATION_TITLE_REQUIRED");
  if (!eventKey) throw new Error("NOTIFICATION_IDEMPOTENCY_KEY_REQUIRED");
  if (eventKey.length > 200)
    throw new Error("NOTIFICATION_IDEMPOTENCY_KEY_TOO_LONG");

  const createdAt = new Date().toISOString();
  const type = String(payload.type || severity || "info");
  const persistedPayload: NotificationPushPayload = {
    title,
    body,
    url: payload.url || "/",
    tag: payload.tag || `hadir-${type}`,
    type,
  };
  const payloadJson = JSON.stringify(persistedPayload);
  const dedupeKey = `push:${eventKey}`;
  const idempotencyPayload = JSON.stringify({
    severity,
    payload: persistedPayload,
  });
  const idempotencyFingerprint = await sha256Hex(
    JSON.stringify({
      recipient,
      eventKey: dedupeKey,
      payload: idempotencyPayload,
    }),
  );
  const notificationId = `push_${idempotencyFingerprint}`;

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO notification_event_dedup
          (event_key,recipient_id,notification_id,created_at)
         VALUES (?,?,?,?)
         ON CONFLICT(event_key,recipient_id) DO NOTHING`,
      )
      .bind(dedupeKey, recipient, notificationId, createdAt),
    db
      .prepare(
        `INSERT INTO notifications
          (id,recipient_id,user_id,title,body,message,severity,type,created_at)
         SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`,
      )
      .bind(notificationId, recipient, recipient, title, body, body, severity, type, createdAt),
    db
      .prepare(
        `INSERT INTO notification_outbox
          (id,notification_id,subscription_id,payload_json,status,attempts,
           available_at,created_at,updated_at)
         SELECT lower(hex(randomblob(16))), ?, id, ?, 'pending', 0, ?, ?, ?
         FROM push_subscriptions
         WHERE user_id = ? AND changes()=1`,
      )
      .bind(notificationId, payloadJson, createdAt, createdAt, createdAt, recipient),
  ]);

  const existing = await db
    .prepare(
      `SELECT notification_id
         FROM notification_event_dedup
        WHERE event_key=? AND recipient_id=? LIMIT 1`,
    )
    .bind(dedupeKey, recipient)
    .first<{ notification_id: string }>();
  if (!existing) throw new Error("NOTIFICATION_IDEMPOTENCY_RECORD_MISSING");
  if (existing.notification_id !== notificationId)
    throw new Error("NOTIFICATION_IDEMPOTENCY_CONFLICT");

  return {
    notificationId: existing.notification_id,
    queued: changed(results[2]),
  };
}

function parsePayload(raw: string): NotificationPushPayload | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const title = String(value.title || "").trim();
    if (!title) return null;
    return {
      title,
      body: String(value.body || ""),
      url: String(value.url || "/"),
      tag: String(value.tag || "hadir-notification"),
      type: String(value.type || "info"),
    };
  } catch {
    return null;
  }
}

async function markDeadLetter(
  env: NotificationOutboxEnv,
  row: OutboxRow,
  leaseToken: string,
  at: string,
  reason: string,
): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE notification_outbox
       SET status='dead_letter', dead_lettered_at=?, last_error=?,
           lease_token=NULL, lease_until=NULL, updated_at=?
     WHERE id=? AND status='processing' AND lease_token=?`,
  )
    .bind(at, reason, at, row.id, leaseToken)
    .run();
  return changed(result) === 1;
}

/**
 * Deliver a bounded batch of due push messages.
 *
 * Delivery is at-least-once: a Worker crash after provider acceptance but
 * before D1 records success can cause a retry. Lease tokens prevent concurrent
 * scheduled invocations from processing the same live lease.
 */
export async function runNotificationOutbox(
  env: NotificationOutboxEnv,
  options: {
    now?: Date;
    limit?: number;
    send?: PushSender;
    random?: () => number;
  } = {},
): Promise<{
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
  deferred: number;
}> {
  const at = options.now || new Date();
  const atIso = at.toISOString();
  const requestedLimit = Number.isFinite(options.limit)
    ? Math.floor(Number(options.limit))
    : MAX_BATCH_SIZE;
  const limit = Math.max(1, Math.min(MAX_BATCH_SIZE, requestedLimit));
  const leaseToken = crypto.randomUUID();
  const leaseUntil = isoAfter(at, LEASE_MINUTES);

  const due = await env.DB.prepare(
    `SELECT id FROM notification_outbox
      WHERE (status='pending' AND available_at<=?)
         OR (status='processing' AND (lease_until IS NULL OR lease_until<=?))
      ORDER BY available_at ASC, created_at ASC
      LIMIT ?`,
  )
    .bind(atIso, atIso, limit)
    .all<{ id: string }>();

  const ids = (due.results || []).map((row) => String(row.id || "")).filter(Boolean);
  if (!ids.length)
    return { claimed: 0, delivered: 0, retried: 0, deadLettered: 0, deferred: 0 };

  await env.DB.batch(
    ids.map((id) =>
      env.DB
        .prepare(
          `UPDATE notification_outbox
              SET status='processing', lease_token=?, lease_until=?, updated_at=?
            WHERE id=?
              AND ((status='pending' AND available_at<=?)
                OR (status='processing' AND (lease_until IS NULL OR lease_until<=?)))`,
        )
        .bind(leaseToken, leaseUntil, atIso, id, atIso, atIso),
    ),
  );

  const claimed = await env.DB.prepare(
    `SELECT o.id,o.notification_id,o.subscription_id,o.payload_json,o.attempts,
            s.endpoint,s.p256dh,s.auth
       FROM notification_outbox o
       LEFT JOIN push_subscriptions s ON s.id=o.subscription_id
      WHERE o.status='processing' AND o.lease_token=?
      ORDER BY o.created_at ASC
      LIMIT ?`,
  )
    .bind(leaseToken, limit)
    .all<OutboxRow>();

  const result = {
    claimed: (claimed.results || []).length,
    delivered: 0,
    retried: 0,
    deadLettered: 0,
    deferred: 0,
  };
  const sender = options.send || sendUserPush;
  const random = options.random || Math.random;

  await mapLimit(claimed.results || [], OUTBOX_SEND_CONCURRENCY, async (row) => {
    if (!row.endpoint || !row.p256dh || !row.auth) {
      if (await markDeadLetter(env, row, leaseToken, atIso, "PUSH_SUBSCRIPTION_MISSING"))
        result.deadLettered += 1;
      return;
    }

    const payload = parsePayload(row.payload_json);
    if (!payload) {
      if (await markDeadLetter(env, row, leaseToken, atIso, "PUSH_PAYLOAD_INVALID"))
        result.deadLettered += 1;
      return;
    }

    let delivery: PushResult;
    try {
      delivery = await sender(
        env,
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        payload,
      );
    } catch {
      delivery = {
        ok: false,
        configured: true,
        status: 0,
        error: "PUSH_DELIVERY_FAILED",
      };
    }

    if (delivery.ok) {
      const updated = await env.DB.prepare(
        `UPDATE notification_outbox
            SET status='delivered', delivered_at=?, last_error=NULL,
                lease_token=NULL, lease_until=NULL, updated_at=?
          WHERE id=? AND status='processing' AND lease_token=?`,
      )
        .bind(atIso, atIso, row.id, leaseToken)
        .run();
      if (changed(updated) === 1) result.delivered += 1;
      return;
    }

    if (!delivery.configured) {
      const deferredUntil = isoAfter(at, CONFIG_RETRY_MINUTES);
      const updated = await env.DB.prepare(
        `UPDATE notification_outbox
            SET status='pending', available_at=?, last_error='PUSH_NOT_CONFIGURED',
                lease_token=NULL, lease_until=NULL, updated_at=?
          WHERE id=? AND status='processing' AND lease_token=?`,
      )
        .bind(deferredUntil, atIso, row.id, leaseToken)
        .run();
      if (changed(updated) === 1) result.deferred += 1;
      return;
    }

    const status = Number(delivery.status || 0);
    const attempts = Number(row.attempts || 0) + 1;
    const invalidSubscription = status === 404 || status === 410;
    const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
    const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
    const deadLetter = invalidSubscription || permanent || !retryable || attempts >= MAX_ATTEMPTS;
    const errorCode = status ? `PUSH_HTTP_${status}` : "PUSH_DELIVERY_FAILED";

    if (deadLetter) {
      const updated = await env.DB.prepare(
        `UPDATE notification_outbox
            SET status='dead_letter', attempts=?, dead_lettered_at=?,
                last_error=?, lease_token=NULL, lease_until=NULL, updated_at=?
          WHERE id=? AND status='processing' AND lease_token=?`,
      )
        .bind(attempts, atIso, errorCode, atIso, row.id, leaseToken)
        .run();
      if (changed(updated) === 1) {
        result.deadLettered += 1;
        if (invalidSubscription)
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE id=?")
            .bind(row.subscription_id)
            .run();
      }
      return;
    }

    const baseBackoffMs =
      Math.min(360, 2 ** Math.max(0, attempts - 1)) * 60_000;
    const jitterLimitMs = Math.min(60_000, Math.floor(baseBackoffMs * 0.25));
    const randomValue = Number(random());
    const boundedRandom = Number.isFinite(randomValue)
      ? Math.min(0.999999, Math.max(0, randomValue))
      : 0.5;
    const jitterMs = Math.floor(boundedRandom * (jitterLimitMs + 1));
    const exponentialDelayMs = Math.min(360 * 60_000, baseBackoffMs + jitterMs);
    const providerRetryAfterValue = Number(delivery.retryAfterMs);
    const providerRetryAfterMs =
      Number.isFinite(providerRetryAfterValue) && providerRetryAfterValue > 0
        ? Math.min(MAX_PROVIDER_RETRY_AFTER_MS, Math.floor(providerRetryAfterValue))
        : 0;
    const retryDelayMs = Math.max(exponentialDelayMs, providerRetryAfterMs);
    const retryAt = new Date(at.getTime() + retryDelayMs).toISOString();
    const updated = await env.DB.prepare(
      `UPDATE notification_outbox
          SET status='pending', attempts=?, available_at=?, last_error=?,
              lease_token=NULL, lease_until=NULL, updated_at=?
        WHERE id=? AND status='processing' AND lease_token=?`,
    )
      .bind(attempts, retryAt, errorCode, atIso, row.id, leaseToken)
      .run();
    if (changed(updated) === 1) result.retried += 1;
  });

  return result;
}

/** Requeue one owner-selected dead-letter item without deleting its history. */
export async function retryNotificationDeadLetter(
  db: D1Database,
  id: string,
  at = new Date(),
): Promise<boolean> {
  const timestamp = at.toISOString();
  const result = await db.prepare(
    `UPDATE notification_outbox
        SET subscription_id=(
              SELECT ps.id
                FROM push_subscriptions ps
                JOIN notifications n ON n.recipient_id=ps.user_id
               WHERE n.id=notification_outbox.notification_id
               ORDER BY ps.created_at DESC, ps.id
               LIMIT 1
            ),
            status='pending', attempts=0, available_at=?, last_error=NULL,
            dead_lettered_at=NULL, lease_token=NULL, lease_until=NULL, updated_at=?
      WHERE id=? AND status='dead_letter'
        AND EXISTS (
          SELECT 1
            FROM push_subscriptions ps
            JOIN notifications n ON n.recipient_id=ps.user_id
           WHERE n.id=notification_outbox.notification_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM notification_outbox other
           WHERE other.id<>notification_outbox.id
             AND other.notification_id=notification_outbox.notification_id
             AND other.subscription_id=(
               SELECT ps.id
                 FROM push_subscriptions ps
                 JOIN notifications n ON n.recipient_id=ps.user_id
                WHERE n.id=notification_outbox.notification_id
                ORDER BY ps.created_at DESC, ps.id
                LIMIT 1
             )
        )`,
  )
    .bind(timestamp, timestamp, id)
    .run();
  return changed(result) === 1;
}

/** Read bounded queue-health metrics without returning delivery payloads or endpoints. */
export async function getNotificationOutboxStatus(
  env: NotificationOutboxEnv,
  now = new Date(),
) {
  try {
    const nowIso = now.toISOString();
    const result = await env.DB.prepare(
      `SELECT status, COUNT(*) AS count,
              MIN(created_at) AS oldestCreatedAt,
              SUM(CASE WHEN status='pending' AND available_at<=? THEN 1 ELSE 0 END) AS ready,
              SUM(CASE WHEN status='pending' AND attempts>0 THEN 1 ELSE 0 END) AS retrying,
              SUM(CASE WHEN status='processing'
                AND (lease_until IS NULL OR lease_until<=?) THEN 1 ELSE 0 END) AS expiredLeases
         FROM notification_outbox
        WHERE status IN ('pending','processing','dead_letter')
        GROUP BY status`,
    )
      .bind(nowIso, nowIso)
      .all<any>();
    const byStatus = new Map<string, any>();
    for (const row of result.results || []) byStatus.set(String(row.status), row);

    const pending = byStatus.get("pending") || {};
    const processing = byStatus.get("processing") || {};
    const deadLetter = byStatus.get("dead_letter") || {};
    const oldestPendingAt = pending.oldestCreatedAt || null;
    const oldestProcessingAt = processing.oldestCreatedAt || null;
    const oldestOutstandingAt = [oldestPendingAt, oldestProcessingAt]
      .filter((value): value is string => Boolean(value))
      .sort()[0] || null;
    const ageMs = (value: string | null) => {
      if (!value) return 0;
      const timestamp = Date.parse(value);
      return Number.isFinite(timestamp) ? Math.max(0, now.getTime() - timestamp) : 0;
    };
    const pendingCount = Number(pending.count || 0);
    const processingCount = Number(processing.count || 0);
    const deadLetteredCount = Number(deadLetter.count || 0);

    return {
      available: true,
      pending: pendingCount,
      ready: Number(pending.ready || 0),
      retrying: Number(pending.retrying || 0),
      processing: processingCount,
      expiredLeases: Number(processing.expiredLeases || 0),
      deadLettered: deadLetteredCount,
      outstanding: pendingCount + processingCount,
      oldestPendingAt,
      oldestPendingAgeMs: ageMs(oldestPendingAt),
      oldestProcessingAt,
      oldestOutstandingAt,
      oldestOutstandingAgeMs: ageMs(oldestOutstandingAt),
    };
  } catch {
    return {
      available: false,
      pending: 0,
      ready: 0,
      retrying: 0,
      processing: 0,
      expiredLeases: 0,
      deadLettered: 0,
      outstanding: 0,
      oldestPendingAt: null,
      oldestPendingAgeMs: 0,
      oldestProcessingAt: null,
      oldestOutstandingAt: null,
      oldestOutstandingAgeMs: 0,
    };
  }
}
