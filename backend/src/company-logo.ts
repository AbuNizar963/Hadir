import { requestWithBodyLimit } from "./request-body-limit.js";
import { isSessionExpired } from "./session-expiry";
type Role = "owner" | "manager" | "supervisor" | "staff";
type Actor = { id: string; role: Role };
type Env = { DB: D1Database; PROFILE_IMAGES?: R2Bucket };

const MAX_LOGO_BYTES = 100 * 1024;
const MAX_LOGO_REQUEST_BYTES = 128 * 1024;
const LOGO_CONTENT_TYPE = "image/webp";
const LOGO_KEY_SETTING = "brandLogoR2Key";
const LOGO_URL_SETTING = "brandLogo";
const LOGO_BACKUP_SETTING = "brandLogoDataUrl";
const CURRENT_LOGO_KEY = "company/logo-current.webp";
const SESSION_COOKIE = "hadir_session";

function json(data: unknown, status: number, origin: string): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-credentials": "true",
      vary: "Origin",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
}

function canManage(actor: Actor | null): boolean {
  return actor?.role === "owner" || actor?.role === "manager";
}

function logoUrl(request: Request, version?: string): string {
  const url = new URL(request.url);
  url.pathname = "/api/company/logo";
  url.search = version ? `?v=${encodeURIComponent(version)}` : "";
  return url.toString();
}

function requestToken(req: Request): string {
  const authorization = req.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) return bearer;

  const cookie = req.headers.get("cookie") || "";
  const item = cookie
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${SESSION_COOKIE}=`));
  return item ? decodeURIComponent(item.slice(SESSION_COOKIE.length + 1)) : "";
}

async function authenticatedActor(
  req: Request,
  env: Env,
): Promise<Actor | null> {
  const raw = requestToken(req);
  if (!raw) return null;
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(raw),
    );
    let binary = "";
    for (const byte of new Uint8Array(digest))
      binary += String.fromCharCode(byte);
    const tokenHash = btoa(binary)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const session = await env.DB.prepare(
      `SELECT user_id AS userId,
              user_type AS userType,
              created_at AS createdAt,
              last_seen_at AS lastSeenAt,
              revoked_at AS revokedAt
         FROM auth_sessions
        WHERE token_hash=?
        LIMIT 1`,
    )
      .bind(tokenHash)
      .first<{
        userId: string;
        userType: string;
        createdAt: string;
        lastSeenAt: string;
        revokedAt: string | null;
      }>();
    if (!session || session.revokedAt || session.userType !== "admin") return null;
    if (isSessionExpired(session.createdAt, session.lastSeenAt)) {
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")
        .bind(new Date().toISOString(), tokenHash).run().catch(() => undefined);
      return null;
    }
    const row = await env.DB.prepare(
      "SELECT id,role,active FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    )
      .bind(session.userId)
      .first<{ id: string; role: Role; active: number }>();
    return row ? { id: String(row.id), role: row.role } : null;
  } catch {
    return null;
  }
}

export async function handleCompanyLogoRequest(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname.replace(/\/$/, "") !== "/api/company/logo") return null;
  if (req.method === "OPTIONS")
    return new Response(null, {
      status: 204,
      headers: {
        ...(origin ? { "access-control-allow-origin": origin } : {}),
        "access-control-allow-credentials": "true",
        vary: "Origin",
        "access-control-allow-headers":
          "content-type, authorization, x-device-id",
        "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      },
    });
  if (!env.PROFILE_IMAGES)
    return json({ error: "R2 binding PROFILE_IMAGES غير موجود" }, 503, origin);

  if (req.method === "GET") {
    // R2 is authoritative. Never use the D1 pointer to choose the current logo,
    // because a legacy/stale D1 value can otherwise resurrect the old image.
    const object = await env.PROFILE_IMAGES.get(CURRENT_LOGO_KEY);
    if (object) {
      const headers = new Headers({
        ...(origin ? { "access-control-allow-origin": origin } : {}),
        "access-control-allow-credentials": "true",
        vary: "Origin",
        "cache-control": "no-store",
      });
      object.writeHttpMetadata(headers);
      headers.set("content-type", LOGO_CONTENT_TYPE);
      headers.set("etag", object.httpEtag);
      return new Response(object.body, { status: 200, headers });
    }
    return new Response(null, {
      status: 404,
      headers: {
        ...(origin ? { "access-control-allow-origin": origin } : {}),
        vary: "Origin",
        "cache-control": "no-store",
      },
    });
  }

  const resolvedActor = actor || (await authenticatedActor(req, env));
  if (!canManage(resolvedActor))
    return json({ error: "غير مصرح" }, 403, origin);

  if (req.method === "POST") {
    const contentType = (req.headers.get("content-type") || "")
      .split(";", 1)[0]
      .toLowerCase();
    if (contentType !== "multipart/form-data")
      return json(
        { error: "يجب إرسال الشعار بصيغة multipart/form-data" },
        415,
        origin,
      );
    const boundedRequest = await requestWithBodyLimit(
      req,
      MAX_LOGO_REQUEST_BYTES,
    );
    if (!boundedRequest)
      return json(
        { error: "حجم الطلب يتجاوز الحد المسموح للشعار" },
        413,
        origin,
      );
    const form = await boundedRequest.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File))
      return json({ error: "ملف الشعار مطلوب" }, 400, origin);
    if (file.type !== LOGO_CONTENT_TYPE)
      return json({ error: "يجب أن يكون الشعار بصيغة WebP" }, 415, origin);
    if (file.size <= 0 || file.size > MAX_LOGO_BYTES)
      return json(
        { error: "حجم الشعار يجب أن يكون أقل من 100 كيلوبايت" },
        413,
        origin,
      );

    // One durable canonical R2 object is used for the current company logo.
    // This prevents a D1 write-limit from orphaning the image after upload.
    const key = CURRENT_LOGO_KEY;
    const publicUrl = logoUrl(req, key);
    const bytes = new Uint8Array(await file.arrayBuffer());

    await env.PROFILE_IMAGES.put(key, bytes, {
      httpMetadata: {
        contentType: LOGO_CONTENT_TYPE,
        cacheControl: "public, max-age=31536000",
      },
      customMetadata: {
        purpose: "company-logo",
        uploadedBy: resolvedActor?.id || "unknown",
      },
    });

    const storedObject = await env.PROFILE_IMAGES.head(key);
    if (!storedObject) {
      console.error("company logo R2 persistence verification failed", key);
      return json(
        { error: "تعذر التحقق من حفظ شعار الشركة في R2" },
        502,
        origin,
      );
    }

    const encodedVersion = encodeURIComponent(storedObject.httpEtag);
    const versionedPublicUrl = logoUrl(req, encodedVersion);

    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).bind(LOGO_KEY_SETTING, key),
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).bind(LOGO_URL_SETTING, versionedPublicUrl),
      ]);
    } catch (error) {
      // R2 is already the authoritative store and the object was verified.
      // Never delete it because D1 may be temporarily read-only after its limit.
      console.error(
        "company logo settings update failed; preserving R2 object",
        key,
        error,
      );
      return json(
        {
          ok: true,
          r2Saved: true,
          settingsUpdated: false,
          url: versionedPublicUrl,
          key,
          size: file.size,
          contentType: LOGO_CONTENT_TYPE,
          warning:
            "تم حفظ ملف الشعار نفسه في R2، لكن تعذر تحديث إعدادات D1 مؤقتًا",
        },
        200,
        origin,
      );
    }

    return json(
      {
        ok: true,
        r2Saved: true,
        settingsUpdated: true,
        url: versionedPublicUrl,
        key,
        size: file.size,
        contentType: LOGO_CONTENT_TYPE,
      },
      200,
      origin,
    );
  }

  if (req.method === "DELETE") {
    // R2 is authoritative for the current logo. Report every storage failure
    // instead of claiming a complete deletion when one side is still present.
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE key=? LIMIT 1",
    )
      .bind(LOGO_KEY_SETTING)
      .first<{ value: string }>();
    const key = String(row?.value || "").trim();
    try {
      await env.PROFILE_IMAGES.delete(CURRENT_LOGO_KEY);
      if (key && key !== CURRENT_LOGO_KEY) {
        await env.PROFILE_IMAGES.delete(key);
      }
    } catch (error) {
      console.error("company logo R2 delete failed", error);
      return json(
        { ok: false, r2Deleted: false, settingsCleaned: false },
        502,
        origin,
      );
    }
    try {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM settings WHERE key=?").bind(
          LOGO_KEY_SETTING,
        ),
        env.DB.prepare("DELETE FROM settings WHERE key=?").bind(
          LOGO_URL_SETTING,
        ),
        env.DB.prepare("DELETE FROM settings WHERE key=?").bind(
          LOGO_BACKUP_SETTING,
        ),
      ]);
    } catch (error) {
      console.error("company logo D1 cleanup failed after R2 deletion", error);
      return json(
        {
          ok: true,
          r2Deleted: true,
          settingsCleaned: false,
          warning: "تم حذف الشعار من R2 لكن تعذر تنظيف مرجعه في D1.",
        },
        200,
        origin,
      );
    }
    return json(
      { ok: true, r2Deleted: true, settingsCleaned: true },
      200,
      origin,
    );
  }

  return json({ error: "الطريقة غير مدعومة" }, 405, origin);
}
