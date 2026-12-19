import { requestWithBodyLimit } from "./request-body-limit.js";
import { isAllowedWebPushEndpoint } from "./push";

type Env = {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};
type Actor = { id: string; role: string } | null;

const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
      "cache-control": "no-store",
    },
  });

function pushConfigured(env: Env): boolean {
  return Boolean(
    String(env.VAPID_PUBLIC_KEY || "").trim() &&
    String(env.VAPID_PRIVATE_KEY || "").trim() &&
    String(env.VAPID_SUBJECT || "").trim(),
  );
}

function validKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,256}$/.test(value);
}

/**
 * Register/remove the authenticated user's browser Web Push subscription.
 * The endpoint host is restricted to known browser push services because the
 * Worker later makes an outbound request to this URL.
 */
export async function handlePushSubscriptionApi(
  req: Request,
  env: Env,
  actor: Actor,
  origin: string,
): Promise<Response | null> {
  const path = new URL(req.url).pathname.replace(/\/$/, "") || "/";

  if (path === "/api/push/public-key" && req.method === "GET") {
    const configured = pushConfigured(env);
    return json(
      {
        configured,
        publicKey: configured ? String(env.VAPID_PUBLIC_KEY).trim() : null,
      },
      200,
      origin,
    );
  }

  if (path !== "/api/push/subscription") return null;
  if (req.method !== "POST" && req.method !== "DELETE")
    return json({ error: "Method not allowed" }, 405, origin);
  if (!actor?.id)
    return json({ error: "غير مصرح" }, 401, origin);

  if (req.method === "POST" && !pushConfigured(env))
    return json({ error: "خدمة الإشعارات غير مهيأة" }, 503, origin);

  const bounded = await requestWithBodyLimit(req, 16 * 1024);
  if (!bounded)
    return json({ error: "حجم الطلب أكبر من المسموح" }, 413, origin);

  const body = (await bounded.json().catch(() => null)) as
    | Record<string, unknown>
    | null;
  if (!body || typeof body !== "object" || Array.isArray(body))
    return json({ error: "بيانات الاشتراك غير صالحة" }, 400, origin);

  const requestedUserId = String(body.userId || "").trim();
  if (requestedUserId && requestedUserId !== actor.id)
    return json({ error: "لا يمكن تسجيل اشتراك لمستخدم آخر" }, 403, origin);

  const subscription =
    body.subscription && typeof body.subscription === "object"
      ? (body.subscription as Record<string, unknown>)
      : body;
  const endpoint = String(subscription.endpoint || "").trim();

  if (
    !endpoint ||
    endpoint.length > 2048 ||
    !isAllowedWebPushEndpoint(endpoint)
  )
    return json({ error: "عنوان خدمة الإشعارات غير مدعوم" }, 400, origin);

  if (req.method === "DELETE") {
    const deleted = await env.DB.prepare(
      "DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=?",
    )
      .bind(endpoint, actor.id)
      .run();
    return json(
      { ok: true, removed: Number(deleted.meta?.changes || 0) },
      200,
      origin,
    );
  }

  const keys =
    subscription.keys && typeof subscription.keys === "object"
      ? (subscription.keys as Record<string, unknown>)
      : {};
  const p256dh = keys.p256dh;
  const auth = keys.auth;
  if (!validKey(p256dh) || !validKey(auth))
    return json({ error: "مفاتيح الاشتراك غير صالحة" }, 400, origin);

  const timestamp = new Date().toISOString();
  const result = await env.DB.prepare(
    `INSERT INTO push_subscriptions
       (id,user_id,endpoint,p256dh,auth,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET
       p256dh=excluded.p256dh,
       auth=excluded.auth,
       updated_at=excluded.updated_at
     WHERE push_subscriptions.user_id=excluded.user_id`,
  )
    .bind(
      crypto.randomUUID(),
      actor.id,
      endpoint,
      p256dh,
      auth,
      timestamp,
      timestamp,
    )
    .run();

  if (Number(result.meta?.changes || 0) !== 1)
    return json({ error: "عنوان الاشتراك مسجل لمستخدم آخر" }, 409, origin);

  return json({ ok: true }, 200, origin);
}
