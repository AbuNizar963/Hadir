import { handleEnterpriseApi } from "./enterprise/api";
import { handleHrLeaveApi } from "./hr-leaves";
import { mirrorLegacyAttendanceEvent } from "./enterprise/mirror";
type Env = {
  DB: D1Database;
  JWT_SECRET?: string;
  APP_ORIGIN?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
};
const original = (await import("./recovery")).default;
const uid = () => crypto.randomUUID();
const SESSION_COOKIE = "hadir_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 365 * 5;
const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
function requestOrigin(req: Request, env: Env) {
  const configured = String(env.APP_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  const incoming = String(req.headers.get("origin") || "")
    .trim()
    .replace(/\/$/, "");
  return configured || incoming || "*";
}
function withSessionCookie(
  response: Response,
  token: string | null,
  origin = "*",
): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "true");
  headers.set(
    "access-control-allow-headers",
    "content-type, authorization, x-device-id",
  );
  headers.set(
    "access-control-allow-methods",
    "GET,POST,PATCH,PUT,DELETE,OPTIONS",
  );
  if (token)
    headers.set(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=None`,
    );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
async function actorFromOriginal(req: Request, env: Env) {
  const url = new URL(req.url);
  url.pathname = "/api/me";
  url.search = "";
  const probe = await original.fetch(
    new Request(url, { method: "GET", headers: req.headers }),
    env,
    {} as ExecutionContext,
  );
  if (!probe.ok) return null;
  return ((await probe.json().catch(() => ({}))) as any).user || null;
}
async function ensureWorkflowSchema(db: D1Database) {
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,recipient_id TEXT NOT NULL DEFAULT '',user_id TEXT,title TEXT,body TEXT,message TEXT,severity TEXT NOT NULL DEFAULT 'info',type TEXT NOT NULL DEFAULT 'info',read_at TEXT,created_at TEXT NOT NULL)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id,read_at,created_at DESC)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id,created_at DESC)",
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS employee_checkout_policies(employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_employee_checkout_policy_updated ON employee_checkout_policies(updated_at DESC)",
    ),
  ]);
}
async function notify(
  db: D1Database,
  recipientId: string,
  title: string,
  message: string,
  type = "info",
) {
  const recipient = String(recipientId || "").trim();
  if (!recipient) throw new Error("NOTIFICATION_RECIPIENT_REQUIRED");
  await db
    .prepare(
      "INSERT INTO notifications(id,recipient_id,user_id,title,body,message,severity,type,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      uid(),
      recipient,
      recipient,
      title,
      message,
      message,
      type,
      type,
      new Date().toISOString(),
    )
    .run();
}
function avatarKey(employeeId: string) {
  return `employees/${employeeId}/avatar.webp`;
}
const EARTH_RADIUS_METERS = 6371000;
function coordinate(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(7)) : NaN;
}
function distanceMeters(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
) {
  const lat1 = (aLat * Math.PI) / 180,
    lat2 = (bLat * Math.PI) / 180,
    dLat = ((bLat - aLat) * Math.PI) / 180,
    dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Number(
    (
      EARTH_RADIUS_METERS *
      2 *
      Math.atan2(
        Math.sqrt(Math.min(1, Math.max(0, h))),
        Math.sqrt(1 - Math.min(1, Math.max(0, h))),
      )
    ).toFixed(2),
  );
}
async function currentEmployeeLocation(db: D1Database, employeeId: string) {
  const employee = await db
    .prepare(
      "SELECT id,job_number AS jobNumber,name,location_id AS locationId,status,schedule_type AS scheduleType,work_start_time AS workStartTime,work_end_time AS workEndTime,work_days_json AS workDaysJson FROM employees WHERE id=? AND status='active' LIMIT 1",
    )
    .bind(employeeId)
    .first<any>();
  if (!employee) return null;
  const rows = await db
    .prepare(
      "SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations ORDER BY name",
    )
    .all<any>();
  const list = rows.results || [];
  const selected =
    (employee.locationId
      ? list.find((x: any) => String(x.id) === String(employee.locationId))
      : null) ||
    list.find((x: any) => String(x.id) === "main") ||
    list[0];
  if (!selected) return null;
  const lat = coordinate(selected.lat),
    lng = coordinate(selected.lng),
    radius = Number(Number(selected.radiusMeters).toFixed(2));
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(radius) ||
    radius <= 0
  )
    return null;
  return {
    employee,
    location: {
      id: String(selected.id),
      name: String(selected.name || "الموقع"),
      lat,
      lng,
      radiusMeters: radius,
    },
  };
}
function damascusClock(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Damascus",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value || 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return hour * 60 + minute;
}
function approvedEarlyCheckoutToday(
  requests: any[],
  employeeId: string,
  now: Date,
) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Damascus",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return requests.some(
    (r: any) =>
      String(r.employeeId || "") === String(employeeId) &&
      String(r.type || "").toLowerCase() === "checkout" &&
      ["approved", "confirmed"].includes(
        String(r.status || "").toLowerCase(),
      ) &&
      String(r.createdAt || "").slice(0, 10) === today,
  );
}
async function earlyCheckoutMinutes(db: D1Database, employeeId: string) {
  const row = await db
    .prepare(
      "SELECT early_checkout_minutes AS earlyCheckoutMinutes FROM employee_checkout_policies WHERE employee_id=? LIMIT 1",
    )
    .bind(employeeId)
    .first<any>();
  const value = Number(row?.earlyCheckoutMinutes);
  return Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), 1440)
    : 0;
}
async function handleAttendance(
  req: Request,
  env: Env,
  actor: any,
  origin: string,
) {
  if (actor?.role !== "staff")
    return json({ error: "الموظف فقط يستطيع تسجيل الحضور" }, 403, origin);
  if (req.method === "GET") {
    const limit = Math.min(
      Math.max(Number(new URL(req.url).searchParams.get("limit") || 100), 1),
      500,
    );
    const rows = await env.DB.prepare(
      "SELECT id,employee_id AS employeeId,job_number AS jobNumber,employee_name AS employeeName,type,timestamp,lat,lng,distance_meters AS distanceMeters,device_id AS deviceId,ip,qr_code AS qrCode,location_id AS locationId FROM attendance WHERE employee_id=? ORDER BY timestamp DESC LIMIT ?",
    )
      .bind(actor.id, limit)
      .all<any>();
    return json(rows.results || [], 200, origin);
  }
  if (req.method !== "POST")
    return json({ error: "الطريقة غير مدعومة" }, 405, origin);
  const b = (await req.json().catch(() => ({}))) as any;
  const type = String(b.type || "");
  if (type !== "check-in" && type !== "check-out")
    return json({ error: "نوع الحضور غير صحيح" }, 400, origin);
  const lat = coordinate(b.lat),
    lng = coordinate(b.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  )
    return json({ error: "إحداثيات GPS غير صالحة" }, 400, origin);
  const fresh = await currentEmployeeLocation(env.DB, actor.id);
  if (!fresh)
    return json({ error: "لا يوجد موقع عمل صالح محفوظ في D1" }, 409, origin);
  const distance = distanceMeters(
    lat,
    lng,
    fresh.location.lat,
    fresh.location.lng,
  );
  if (distance > fresh.location.radiusMeters)
    return json(
      {
        error: `أنت خارج نطاق موقع العمل. المسافة ${distance} م، والنطاق ${fresh.location.radiusMeters} م.`,
      },
      403,
      origin,
    );
  const last = await env.DB.prepare(
    "SELECT type,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC LIMIT 1",
  )
    .bind(actor.id)
    .first<any>();
  if (last?.type === type)
    return json(
      {
        error:
          type === "check-in"
            ? "تم تسجيل الحضور بالفعل"
            : "تم تسجيل الانصراف بالفعل",
      },
      409,
      origin,
    );
  if (type === "check-out" && last?.type !== "check-in")
    return json(
      { error: "لا يمكن تسجيل الانصراف قبل تسجيل الحضور" },
      409,
      origin,
    );
  if (type === "check-out") {
    const endText = String(fresh.employee.workEndTime || "").trim();
    const endMatch = /^(\d{1,2}):(\d{2})/.exec(endText);
    if (endMatch) {
      const endMinutes = Number(endMatch[1]) * 60 + Number(endMatch[2]);
      const nowMinutes = damascusClock(new Date());
      if (nowMinutes < endMinutes) {
        const earlyMinutes = await earlyCheckoutMinutes(env.DB, actor.id);
        const insideConfiguredWindow =
          earlyMinutes > 0 &&
          nowMinutes >= Math.max(0, endMinutes - earlyMinutes);
        if (!insideConfiguredWindow) {
          const requests = await env.DB.prepare(
            "SELECT employee_id AS employeeId,type,status,created_at AS createdAt FROM requests WHERE employee_id=? AND type='checkout' ORDER BY created_at DESC LIMIT 50",
          )
            .bind(actor.id)
            .all<any>();
          if (
            !approvedEarlyCheckoutToday(
              requests.results || [],
              actor.id,
              new Date(),
            )
          )
            return json({ error: "لم ينتهِ وقت دوامك بعد" }, 403, origin);
        }
      }
    }
  }
  const deviceId =
    String(req.headers.get("x-device-id") || b.deviceId || "unknown").trim() ||
    "unknown";
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const id = uid();
  const timestamp = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      actor.id,
      fresh.employee.jobNumber,
      fresh.employee.name,
      type,
      timestamp,
      lat,
      lng,
      distance,
      deviceId,
      ip,
      String(b.qrCode || ""),
      fresh.location.id,
    )
    .run();
  await mirrorLegacyAttendanceEvent(env.DB, {
    id,
    employeeId: actor.id,
    type,
    timestamp,
    timezone: "Asia/Damascus",
    sourceHint: deviceId,
    internal: false,
    deviceId,
    ip,
    qrCode: String(b.qrCode || ""),
  });
  await env.DB.prepare(
    "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip,lat,lng,distance_meters) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      uid(),
      actor.id,
      fresh.employee.jobNumber,
      fresh.employee.name,
      type,
      "success",
      null,
      timestamp,
      deviceId,
      ip,
      lat,
      lng,
      distance,
    )
    .run()
    .catch(() => undefined);
  return json(
    {
      ok: true,
      record: {
        id,
        employeeId: actor.id,
        jobNumber: fresh.employee.jobNumber,
        employeeName: fresh.employee.name,
        type,
        timestamp,
        lat,
        lng,
        distanceMeters: distance,
        deviceId,
        ip,
        qrCode: String(b.qrCode || ""),
        locationId: fresh.location.id,
      },
    },
    201,
    origin,
  );
}
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const origin = requestOrigin(req, env);
    if (req.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
          "access-control-allow-headers":
            "content-type, authorization, x-device-id",
          "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
          "access-control-max-age": "86400",
        },
      });
    if (!env.DB)
      return json({ ok: false, error: "D1 binding DB غير موجود" }, 503, origin);
    await ensureWorkflowSchema(env.DB);
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    const actor = await actorFromOriginal(req, env);
    if (path === "/api/auth/login" && req.method === "POST") {
      const response = await original.fetch(req, env, ctx);
      const clone = response.clone();
      const data = (await clone.json().catch(() => ({}))) as any;
      return withSessionCookie(
        response,
        response.ok && typeof data.token === "string" ? data.token : null,
        origin,
      );
    }
    if (path === "/api/bootstrap/owner" && req.method === "POST") {
      const response = await original.fetch(req, env, ctx);
      const clone = response.clone();
      const data = (await clone.json().catch(() => ({}))) as any;
      return withSessionCookie(
        response,
        response.ok && typeof data.token === "string" ? data.token : null,
        origin,
      );
    }
    const avatarMatch = path.match(/^\/api\/employees\/([^/]+)\/avatar$/);
    if (avatarMatch && req.method === "POST") {
      if (!env.PROFILE_IMAGES)
        return json(
          { ok: false, error: "R2 binding PROFILE_IMAGES غير موجود" },
          503,
          origin,
        );
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      const employeeId = decodeURIComponent(avatarMatch[1]);
      if (
        ["staff", "supervisor"].includes(String(actor.role)) &&
        String(actor.id) !== String(employeeId)
      )
        return json({ error: "لا يمكنك تعديل صورة موظف آخر" }, 403, origin);
      if (
        !["staff", "supervisor", "owner", "manager"].includes(
          String(actor.role),
        )
      )
        return json({ error: "غير مصرح" }, 403, origin);
      const employee = await env.DB.prepare(
        "SELECT id,avatar FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>();
      if (!employee) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
      const contentType = req.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("multipart/form-data"))
        return json({ error: "MULTIPART_FORM_DATA_REQUIRED" }, 415, origin);
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File))
        return json({ error: "IMAGE_FILE_REQUIRED" }, 400, origin);
      if (file.type !== "image/webp")
        return json({ error: "WEBP_REQUIRED" }, 415, origin);
      if (file.size === 0 || file.size > 100 * 1024)
        return json(
          { error: "IMAGE_TOO_LARGE", maxBytes: 100 * 1024 },
          413,
          origin,
        );
      const key = avatarKey(employeeId);
      await env.PROFILE_IMAGES.put(key, await file.arrayBuffer(), {
        httpMetadata: {
          contentType: "image/webp",
          cacheControl: "private, max-age=31536000, immutable",
        },
        customMetadata: { employeeId, uploadedBy: actor.id },
      });
      try {
        await env.DB.prepare("UPDATE employees SET avatar=? WHERE id=?")
          .bind(key, employeeId)
          .run();
      } catch (error) {
        await env.PROFILE_IMAGES.delete(key).catch(() => undefined);
        return json(
          {
            error: "AVATAR_DB_UPDATE_FAILED",
            detail: error instanceof Error ? error.message : String(error),
          },
          500,
          origin,
        );
      }
      return json(
        { ok: true, key, size: file.size, contentType: "image/webp" },
        200,
        origin,
      );
    }
    if (avatarMatch && req.method === "GET") {
      if (!env.PROFILE_IMAGES)
        return json(
          { ok: false, error: "R2 binding PROFILE_IMAGES غير موجود" },
          503,
          origin,
        );
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      const employeeId = decodeURIComponent(avatarMatch[1]);
      if (
        ["staff", "supervisor"].includes(String(actor.role)) &&
        actor.id !== String(employeeId)
      )
        return json({ error: "غير مصرح" }, 403, origin);
      const row = await env.DB.prepare(
        "SELECT avatar FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<{ avatar: string | null }>();
      if (!row) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
      if (!row.avatar)
        return new Response(null, {
          status: 404,
          headers: { "access-control-allow-origin": origin },
        });
      const object = await env.PROFILE_IMAGES.get(row.avatar);
      if (!object)
        return new Response(null, {
          status: 404,
          headers: { "access-control-allow-origin": origin },
        });
      const headers = new Headers({
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "cache-control": "private, max-age=300",
      });
      object.writeHttpMetadata(headers);
      headers.set("etag", object.httpEtag);
      return new Response(object.body, { status: 200, headers });
    }
    if (avatarMatch && req.method === "DELETE") {
      if (!env.PROFILE_IMAGES)
        return json(
          { ok: false, error: "R2 binding PROFILE_IMAGES غير موجود" },
          503,
          origin,
        );
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      const employeeId = decodeURIComponent(avatarMatch[1]);
      if (
        ["staff", "supervisor"].includes(String(actor.role)) &&
        actor.id !== String(employeeId)
      )
        return json({ error: "لا يمكنك حذف صورة موظف آخر" }, 403, origin);
      if (
        !["staff", "supervisor", "owner", "manager"].includes(
          String(actor.role),
        )
      )
        return json({ error: "غير مصرح" }, 403, origin);
      const row = await env.DB.prepare(
        "SELECT id,avatar FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>();
      if (!row) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
      if (row.avatar) await env.PROFILE_IMAGES.delete(row.avatar);
      await env.DB.prepare("UPDATE employees SET avatar=NULL WHERE id=?")
        .bind(employeeId)
        .run();
      return json({ ok: true }, 200, origin);
    }
    if (path === "/api/employee-checkout-policies" && req.method === "GET") {
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      if (actor.role === "staff") {
        const minutes = await earlyCheckoutMinutes(env.DB, actor.id);
        return json(
          [{ id: actor.id, earlyCheckoutMinutes: minutes }],
          200,
          origin,
        );
      }
      if (!["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const rows = await env.DB.prepare(
        "SELECT employee_id AS id,early_checkout_minutes AS earlyCheckoutMinutes FROM employee_checkout_policies ORDER BY updated_at DESC",
      ).all<any>();
      return json(rows.results || [], 200, origin);
    }
    const checkoutPolicyMatch = path.match(
      /^\/api\/employees\/([^/]+)\/checkout-policy$/,
    );
    if (checkoutPolicyMatch && req.method === "PUT") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const employeeId = decodeURIComponent(checkoutPolicyMatch[1]);
      const exists = await env.DB.prepare(
        "SELECT id FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>();
      if (!exists) return json({ error: "الموظف غير موجود" }, 404, origin);
      const b = (await req.json().catch(() => ({}))) as any;
      const minutesRaw = Number(b.earlyCheckoutMinutes);
      if (!Number.isFinite(minutesRaw) || minutesRaw < 0)
        return json(
          { error: "مدة السماح بالانصراف المبكر غير صحيحة" },
          400,
          origin,
        );
      const minutes = Math.min(Math.floor(minutesRaw), 1440);
      await env.DB.prepare(
        "INSERT INTO employee_checkout_policies(employee_id,early_checkout_minutes,updated_at) VALUES(?,?,?) ON CONFLICT(employee_id) DO UPDATE SET early_checkout_minutes=excluded.early_checkout_minutes,updated_at=excluded.updated_at",
      )
        .bind(employeeId, minutes, new Date().toISOString())
        .run();
      return json(
        { ok: true, id: employeeId, earlyCheckoutMinutes: minutes },
        200,
        origin,
      );
    }
    if (path === "/api/attendance")
      return handleAttendance(req, env, actor, origin);
    if (path === "/api/audit" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const limit = Math.min(
        Math.max(Number(url.searchParams.get("limit") || 500), 1),
        2000,
      );
      const rows = await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,job_number AS jobNumber,actor_name AS actorName,action,result,reason,timestamp,device_id AS deviceId,ip,lat,lng,distance_meters AS distanceMeters FROM audit ORDER BY timestamp DESC LIMIT ?",
      )
        .bind(limit)
        .all<any>();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/settings" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const rows = await env.DB.prepare(
        "SELECT key,value FROM settings ORDER BY key",
      ).all<any>();
      const out: any = {};
      for (const r of rows.results || []) {
        try {
          out[r.key] = JSON.parse(r.value);
        } catch {
          out[r.key] = r.value;
        }
      }
      return json(out, 200, origin);
    }
    if (path === "/api/settings" && req.method === "PUT") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const entries = Object.entries(b).filter(
        ([k]) => k !== "ownerPasswordHash",
      );
      for (const [key, value] of entries)
        await env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
          .bind(key, JSON.stringify(value))
          .run();
      return json({ ok: true }, 200, origin);
    }
    if (path === "/api/locations" && req.method === "GET") {
      if (
        !actor ||
        !["owner", "manager", "supervisor", "staff"].includes(actor.role)
      )
        return json({ error: "غير مصرح" }, 403, origin);
      const rows = await env.DB.prepare(
        "SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations ORDER BY name",
      ).all<any>();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/locations" && req.method === "PUT") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const b = (await req.json().catch(() => ({}))) as any;
      const id = String(b.id || uid()),
        name = String(b.name || "").trim(),
        lat = coordinate(b.lat),
        lng = coordinate(b.lng),
        radiusMeters = Number(Number(b.radiusMeters).toFixed(2));
      if (
        !name ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        !Number.isFinite(radiusMeters) ||
        radiusMeters <= 0
      )
        return json({ error: "بيانات الموقع غير صحيحة" }, 400, origin);
      await env.DB.prepare(
        "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,lat=excluded.lat,lng=excluded.lng,radius_meters=excluded.radius_meters",
      )
        .bind(id, name, lat, lng, radiusMeters)
        .run();
      return json(
        { ok: true, location: { id, name, lat, lng, radiusMeters } },
        200,
        origin,
      );
    }
    if (path.startsWith("/api/locations/") && req.method === "DELETE") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const id = decodeURIComponent(path.slice("/api/locations/".length));
      await env.DB.prepare(
        "UPDATE employees SET location_id=NULL WHERE location_id=?",
      )
        .bind(id)
        .run();
      await env.DB.prepare("DELETE FROM locations WHERE id=?").bind(id).run();
      return json({ ok: true }, 200, origin);
    }
    if (path === "/api/notifications" && req.method === "GET") {
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      const rows = await env.DB.prepare(
        "SELECT id,recipient_id AS userId,title,body AS message,type,read_at AS readAt,created_at AS createdAt FROM notifications WHERE recipient_id=? ORDER BY created_at DESC LIMIT 100",
      )
        .bind(actor.id)
        .all();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/notifications/read" && req.method === "POST") {
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      const b = (await req.json().catch(() => ({}))) as any;
      if (b.id)
        await env.DB.prepare(
          "UPDATE notifications SET read_at=? WHERE id=? AND recipient_id=?",
        )
          .bind(new Date().toISOString(), String(b.id), actor.id)
          .run();
      else
        await env.DB.prepare(
          "UPDATE notifications SET read_at=? WHERE recipient_id=? AND read_at IS NULL",
        )
          .bind(new Date().toISOString(), actor.id)
          .run();
      return json({ ok: true }, 200, origin);
    }
    const requestMatch = path.match(/^\/api\/requests\/([^/]+)$/);
    const confirmMatch = path.match(/^\/api\/requests\/([^/]+)\/confirm$/);
    if (path === "/api/requests" && req.method === "GET") {
      if (
        !actor ||
        !["owner", "manager", "supervisor", "staff"].includes(actor.role)
      )
        return json({ error: "غير مصرح" }, 401, origin);
      const rows =
        actor.role === "staff"
          ? await env.DB.prepare(
              "SELECT id,employee_id AS employeeId,employee_name AS employeeName,job_number AS jobNumber,type,reason,status,created_at AS createdAt FROM requests WHERE employee_id=? ORDER BY created_at DESC LIMIT 200",
            )
              .bind(actor.id)
              .all()
          : await env.DB.prepare(
              "SELECT id,employee_id AS employeeId,employee_name AS employeeName,job_number AS jobNumber,type,reason,status,created_at AS createdAt FROM requests ORDER BY created_at DESC LIMIT 500",
            ).all();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/requests" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as any;
      const type = String(b.type || b.requestType || "");
      if (!["permission", "leave", "checkout"].includes(type))
        return json({ error: "نوع الطلب غير صحيح" }, 400, origin);
      const staffCreator = actor?.role === "staff";
      const adminCreator =
        !!actor &&
        ["owner", "manager"].includes(actor.role) &&
        Boolean(String(b.employeeId || "").trim());
      if (!staffCreator && !adminCreator)
        return json({ error: "لا تملك صلاحية إنشاء الطلب" }, 403, origin);
      const employeeId = staffCreator
        ? String(actor.id)
        : String(b.employeeId).trim();
      const employee = await env.DB.prepare(
        "SELECT id,job_number AS jobNumber,name FROM employees WHERE id=? AND status='active' LIMIT 1",
      )
        .bind(employeeId)
        .first<any>();
      if (!employee) return json({ error: "الموظف غير موجود" }, 404, origin);
      const id = uid(),
        createdAt = new Date().toISOString(),
        reason = String(b.reason || "").trim(),
        status = adminCreator ? "approved" : "pending";
      await env.DB.prepare(
        "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
        .bind(
          id,
          employee.id,
          employee.name,
          employee.jobNumber,
          type,
          reason,
          status,
          createdAt,
        )
        .run();
      if (adminCreator) {
        await notify(
          env.DB,
          employee.id,
          "تسجيل طلب إداري",
          `${actor.name || "الإدارة"} سجّل ${type === "permission" ? "استئذان" : type === "leave" ? "إجازة" : "طلب انصراف"} في حسابك.`,
          "success",
        ).catch(() => undefined);
      } else {
        const admins = await env.DB.prepare(
          "SELECT id FROM admin_accounts WHERE active=1 AND role IN ('owner','manager')",
        ).all<any>();
        for (const a of admins.results || [])
          await notify(
            env.DB,
            a.id,
            "طلب موظف جديد",
            `${employee.name} أرسل طلب ${type === "permission" ? "استئذان" : type === "leave" ? "إجازة" : "انصراف"}.`,
            "info",
          );
      }
      return json(
        {
          ok: true,
          id,
          status,
          employeeId: employee.id,
          type,
          reason,
          createdAt,
        },
        201,
        origin,
      );
    }
    if (requestMatch && req.method === "PATCH") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const id = requestMatch[1];
      const b = (await req.json().catch(() => ({}))) as any;
      const status = String(b.status || "");
      if (!["approved", "rejected"].includes(status))
        return json({ error: "حالة غير صحيحة" }, 400, origin);
      const r = await env.DB.prepare(
        "SELECT employee_id AS employeeId FROM requests WHERE id=? AND status='pending' LIMIT 1",
      )
        .bind(id)
        .first<any>();
      if (!r)
        return json({ error: "الطلب غير موجود أو تمت مراجعته" }, 409, origin);
      await env.DB.prepare(
        "UPDATE requests SET status=? WHERE id=? AND status='pending'",
      )
        .bind(status, id)
        .run();
      await notify(
        env.DB,
        r.employeeId,
        status === "approved" ? "تمت الموافقة" : "تم رفض الطلب",
        status === "approved"
          ? "تمت الموافقة من قبل المدير أو المالك، يمكنك الآن تأكيد العملية."
          : "تم رفض طلبك من قبل المدير أو المالك.",
        status === "approved" ? "success" : "warning",
      );
      return json({ ok: true, status }, 200, origin);
    }
    if (confirmMatch && req.method === "POST") {
      if (!actor || actor.role !== "staff")
        return json({ error: "غير مصرح" }, 403, origin);
      const id = confirmMatch[1];
      const result = await env.DB.prepare(
        "UPDATE requests SET status='confirmed' WHERE id=? AND employee_id=? AND status='approved'",
      )
        .bind(id, actor.id)
        .run();
      if (!result.meta.changes)
        return json(
          { error: "لا يمكن التأكيد قبل موافقة المدير" },
          403,
          origin,
        );
      return json({ ok: true, status: "confirmed" }, 200, origin);
    }
    const hrLeaveResponse = await handleHrLeaveApi(req, env, actor, origin);
    if (hrLeaveResponse) return hrLeaveResponse;
    const enterpriseResponse = await handleEnterpriseApi(req, env, ctx);
    if (enterpriseResponse) return enterpriseResponse;
    const response = await original.fetch(req, env, ctx);
    return response;
  },
};
