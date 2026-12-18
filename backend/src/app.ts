import { handleEmployeeAttendance } from "./employee-attendance-gateway";
import { handleEnterpriseApi } from "./enterprise/api";
import { handleHrLeaveApi } from "./hr-leaves";
import { applyMainLocationSettings } from "./main-location-settings";
import { enqueueNotification } from "./notification-outbox";
import { SESSION_COOKIE_MAX_AGE_SECONDS } from "./session-expiry";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
  isValidSystemTimeZone,
} from "./system-timezone";
import {
  readHolidayCalendar,
  readHolidayCountries,
  refreshHolidayCalendar,
} from "./holiday-calendar";
type Env = {
  DB: D1Database;
  JWT_SECRET?: string;
  APP_ORIGIN?: string;
  APP_TIMEZONE?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  HR_LEAVE_ATTACHMENT_RETENTION_DAYS?: string;
  REPORT_ARCHIVES?: R2Bucket;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};
const original = (await import("./recovery")).default;
const uid = () => crypto.randomUUID();

type LifecycleTransferChanges = Record<
  string,
  { from: unknown; to: unknown }
>;

type LifecycleWriteMetadata = {
  effectiveDate: string;
  createdAt: string;
};

async function getLifecycleWriteMetadata(
  db: D1Database,
  fallbackTimezone: string,
): Promise<LifecycleWriteMetadata> {
  const lifecycleTable = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
    )
    .first<{ name: string }>();
  const triggers = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
    )
    .all<{ name: string }>();
  const triggerNames = new Set((triggers.results || []).map((row) => row.name));

  if (
    !lifecycleTable ||
    !triggerNames.has("employee_lifecycle_immutable_update") ||
    !triggerNames.has("employee_lifecycle_immutable_delete")
  ) {
    throw new Error("Employee lifecycle history is not ready for writes.");
  }

  const now = new Date();
  const timezone = await getConfiguredSystemTimeZone(db, fallbackTimezone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value || "00";

  return {
    effectiveDate: `${part("year")}-${part("month")}-${part("day")}`,
    createdAt: now.toISOString(),
  };
}

function buildEmployeeTransferHistoryStatements(
  db: D1Database,
  actor: any,
  employeeId: string,
  transferChanges: LifecycleTransferChanges,
  reason: string,
  metadata: LifecycleWriteMetadata,
  source: string,
  extraData: Record<string, unknown> = {},
): D1PreparedStatement[] {
  const eventData = {
    transferChanges,
    source,
    ...extraData,
  };
  const auditDetail = {
    effectiveDate: metadata.effectiveDate,
    reason,
    transferChanges,
    source,
    ...extraData,
  };

  return [
    db
      .prepare(
        "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .bind(
        uid(),
        employeeId,
        "TRANSFER",
        metadata.effectiveDate,
        JSON.stringify(eventData),
        reason,
        String(actor.id),
        metadata.createdAt,
      ),
    db
      .prepare(
        "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        uid(),
        String(actor.id),
        String(actor.name || actor.username || "مدير النظام"),
        "employee:lifecycle:transfer",
        employeeId,
        JSON.stringify(auditDetail),
        metadata.createdAt,
      ),
  ];
}
const SESSION_COOKIE = "hadir_session";
const SESSION_MAX_AGE = SESSION_COOKIE_MAX_AGE_SECONDS;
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
    env as Parameters<typeof original.fetch>[1],
    {} as ExecutionContext,
  );
  if (!probe.ok) return null;
  return ((await probe.json().catch(() => ({}))) as any).user || null;
}
async function notify(
  env: Env,
  recipientId: string,
  title: string,
  message: string,
  type = "info",
) {
  await enqueueNotification(
    env.DB,
    recipientId,
    { title, body: message, url: "/", tag: `hadir-${type}`, type },
    type,
  );
}

function avatarKey(employeeId: string) {
  return `employees/${employeeId}/avatar.webp`;
}
function coordinate(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(7)) : NaN;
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
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (path === "/api/deployment/compatibility" && req.method === "GET") {
      try {
        const tableRows = await env.DB
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all<{ name: string }>();
        const tables = new Set((tableRows.results || []).map((row) => row.name));
        const columnChecks = [
          ["attendance", "challenge_id"],
          ["hr_leave_requests", "completed_at"],
          ["hr_leave_attachments", "expires_at"],
        ] as const;
        const missingSchema: string[] = [
          "attendance_challenges",
          "hr_leave_types",
          "hr_leave_ledger",
          "hr_leave_approvals",
          "hr_leave_request_events",
          "employee_lifecycle_events",
          "settings_audit_log",
          "request_review_audit",
          "request_time_intervals",
        ].filter((table) => !tables.has(table));
        for (const [table, column] of columnChecks) {
          if (!tables.has(table)) {
            missingSchema.push(table);
            continue;
          }
          const columns = await env.DB
            .prepare(`PRAGMA table_info("${table}")`)
            .all<{ name: string }>();
          if (!(columns.results || []).some((row) => row.name === column)) {
            missingSchema.push(`${table}.${column}`);
          }
        }
        const requiredTriggers = [
          "employee_lifecycle_immutable_update",
          "employee_lifecycle_immutable_delete",
          "settings_audit_log_immutable_update",
          "settings_audit_log_immutable_delete",
          "request_review_audit_immutable_update",
          "request_review_audit_immutable_delete",
        ] as const;
        const triggerRows = await env.DB
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (?,?,?,?,?,?)",
          )
          .bind(...requiredTriggers)
          .all<{ name: string }>();
        const existingTriggers = new Set(
          (triggerRows.results || []).map((row) => row.name),
        );
        for (const trigger of requiredTriggers) {
          if (!existingTriggers.has(trigger)) missingSchema.push(trigger);
        }
        const ok = missingSchema.length === 0;
        return json(
          {
            ok,
            apiVersion: "hadir-api-0043",
            capabilities: [
              "hr-leave-lifecycle-v2",
              "enterprise-api-v1",
              "attendance-challenge-idempotency-v1",
              "organization-server-clock-v1",
              "versioned-settings-audit-v1",
              "request-review-audit-v1",
              "permission-time-intervals-v1",
              "employee-attendance-policy-v1",
            ],
            missingSchema,
          },
          ok ? 200 : 503,
          origin,
        );
      } catch {
        return json(
          {
            ok: false,
            apiVersion: "hadir-api-0043",
            error: "خدمة النظام غير متاحة مؤقتًا.",
          },
          503,
          origin,
        );
      }
    }
    const actor = await actorFromOriginal(req, env);
    if (path === "/api/employee/attendance-policy" && req.method === "GET") {
      if (!actor || actor.role !== "staff")
        return json({ error: "هذا المسار مخصص للموظفين" }, 403, origin);
      const rows = await env.DB.prepare(
        "SELECT key,value FROM settings WHERE key IN ('allowEarlyCheckIn','earlyCheckInGraceMinutes')",
      ).all<{ key: string; value: string }>();
      const values: Record<string, unknown> = {
        allowEarlyCheckIn: false,
        earlyCheckInGraceMinutes: 30,
      };
      for (const row of rows.results || []) {
        try {
          values[row.key] = JSON.parse(row.value);
        } catch {
          values[row.key] = row.value;
        }
      }
      const allowEarlyCheckIn = values.allowEarlyCheckIn === true;
      const configuredGrace = Number(values.earlyCheckInGraceMinutes);
      const graceMinutes = Number.isFinite(configuredGrace)
        ? Math.min(180, Math.max(0, Math.floor(configuredGrace)))
        : 0;
      return json(
        {
          allowEarlyCheckIn,
          earlyCheckInGraceMinutes: allowEarlyCheckIn ? graceMinutes : 0,
        },
        200,
        origin,
      );
    }
    const publicEmployeeVerification = path.match(
      /^\/api\/public\/employees\/([^/]+)\/verification$/,
    );
    if (publicEmployeeVerification && req.method === "GET") {
      const employeeId = decodeURIComponent(publicEmployeeVerification[1]);
      const employee = await env.DB.prepare(
        "SELECT name,job_number AS jobNumber,status FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>();
      if (!employee)
        return json(
          { verified: false, error: "EMPLOYEE_NOT_FOUND" },
          404,
          origin,
        );
      return json(
        {
          verified: true,
          employee: {
            name: String(employee.name || ""),
            jobNumber: String(employee.jobNumber || ""),
            status: String(employee.status || "") === "active" ? "active" : "inactive",
          },
        },
        200,
        origin,
      );
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const response = await original.fetch(
      req,
      env as unknown as Parameters<typeof original.fetch>[1],
      ctx,
    );
      const clone = response.clone();
      const data = (await clone.json().catch(() => ({}))) as any;
      return withSessionCookie(
        response,
        response.ok && typeof data.token === "string" ? data.token : null,
        origin,
      );
    }
    if (path === "/api/bootstrap/owner" && req.method === "POST") {
      const response = await original.fetch(req, env as unknown as Parameters<typeof original.fetch>[1], ctx);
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
        String(actor.id) !== String(employeeId)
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
        String(actor.id) !== String(employeeId)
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
    if (path === "/api/attendance") {
      const response = await handleEmployeeAttendance(req, env, actor, origin);
      return response || json({ error: "غير مصرح" }, actor ? 403 : 401, origin);
    }
    if (path === "/api/audit" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const limit = Math.min(
        Math.max(Number(url.searchParams.get("limit") || 500), 1),
        2000,
      );
      let scopeSql = "";
      const scopeBindings: unknown[] = [];
      if (actor.role !== "owner") {
        const scope = await env.DB.prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
          .bind(actor.id)
          .first<any>();
        if (!scope?.organization_id) return json([], 200, origin);
        const predicates = ["employee.organization_id=?"];
        scopeBindings.push(scope.organization_id);
        if (scope.branch_id) {
          predicates.push("employee.branch_id=?");
          scopeBindings.push(scope.branch_id);
        }
        if (scope.department_id) {
          predicates.push("employee.department_id=?");
          scopeBindings.push(scope.department_id);
        }
        scopeSql = `WHERE EXISTS (SELECT 1 FROM employees employee WHERE employee.id=a.employee_id AND ${predicates.join(" AND ")})`;
      }
      const rows = await env.DB.prepare(
        `SELECT id,employee_id AS employeeId,job_number AS jobNumber,actor_name AS actorName,action,result,reason,timestamp,device_id AS deviceId,ip,lat,lng,distance_meters AS distanceMeters FROM audit a ${scopeSql} ORDER BY a.timestamp DESC LIMIT ?`,
      )
        .bind(...scopeBindings, limit)
        .all<any>();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/system/timezone" && req.method === "GET") {
      if (!actor) return json({ error: "غير مصرح" }, 403, origin);
      return json(
        {
          timezone: await getConfiguredSystemTimeZone(
            env.DB,
            env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
          ),
          serverNow: new Date().toISOString(),
        },
        200,
        origin,
      );
    }
    if (path === "/api/settings/history" && req.method === "GET") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const key = String(url.searchParams.get("key") || "").trim();
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 200);
      const rows = key
        ? await env.DB.prepare(
            "SELECT id,setting_key AS settingKey,previous_value AS previousValue,new_value AS newValue,actor_id AS actorId,actor_role AS actorRole,reason,redacted,changed_at AS changedAt FROM settings_audit_log WHERE setting_key=? ORDER BY changed_at DESC,id DESC LIMIT ?",
          ).bind(key, limit).all<any>()
        : await env.DB.prepare(
            "SELECT id,setting_key AS settingKey,previous_value AS previousValue,new_value AS newValue,actor_id AS actorId,actor_role AS actorRole,reason,redacted,changed_at AS changedAt FROM settings_audit_log ORDER BY changed_at DESC,id DESC LIMIT ?",
          ).bind(limit).all<any>();
      return json(rows.results || [], 200, origin);
    }
    if (path === "/api/settings/specialties/rename" && req.method === "POST") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const payload = (await req.json().catch(() => ({}))) as {
        oldName?: unknown;
        newName?: unknown;
      };
      const normalizeSpecialty = (value: unknown) =>
        String(value ?? "")
          .normalize("NFC")
          .trim()
          .replace(/\s+/g, " ")
          .toLocaleLowerCase();
      const oldName = String(payload.oldName ?? "")
        .normalize("NFC")
        .trim()
        .replace(/\s+/g, " ");
      const newName = String(payload.newName ?? "")
        .normalize("NFC")
        .trim()
        .replace(/\s+/g, " ");
      const oldKey = normalizeSpecialty(oldName);
      const newKey = normalizeSpecialty(newName);
      if (!oldKey || !newKey || oldName.length > 100 || newName.length > 100)
        return json({ error: "اسم الاختصاص غير صالح." }, 400, origin);
      if (oldKey === newKey)
        return json({ ok: true, updatedEmployees: 0 }, 200, origin);

      const setting = await env.DB.prepare(
        "SELECT value FROM settings WHERE key='specialties' LIMIT 1",
      ).first<{ value: string }>();
      let configuredSpecialties: unknown;
      try {
        configuredSpecialties = setting?.value
          ? JSON.parse(setting.value)
          : [];
      } catch {
        return json({ error: "تعذر قراءة قائمة الاختصاصات المحفوظة." }, 500, origin);
      }
      if (!Array.isArray(configuredSpecialties))
        return json({ error: "قائمة الاختصاصات المحفوظة غير صالحة." }, 500, origin);
      const currentIndex = configuredSpecialties.findIndex(
        (item) => normalizeSpecialty(item) === oldKey,
      );
      if (currentIndex < 0) {
        if (configuredSpecialties.some((item) => normalizeSpecialty(item) === newKey))
          return json({ ok: true, updatedEmployees: 0, alreadyApplied: true }, 200, origin);
        return json({ error: "الاختصاص المراد تعديله غير موجود." }, 404, origin);
      }
      if (
        configuredSpecialties.some(
          (item, index) => index !== currentIndex && normalizeSpecialty(item) === newKey,
        )
      )
        return json({ error: "اسم الاختصاص الجديد موجود بالفعل." }, 409, origin);

      const employees = await env.DB.prepare(
        "SELECT id,specialties_json FROM employees",
      ).all<{ id: string; specialties_json: string }>();
      const statements: D1PreparedStatement[] = [];
      const changedEmployees: Array<{
        id: string;
        previousSpecialties: string;
        nextSpecialties: string;
      }> = [];

      for (const employee of employees.results || []) {
        let specialties: unknown;
        try {
          specialties = JSON.parse(employee.specialties_json || "[]");
        } catch {
          return json(
            { error: "تعذر تعديل الاختصاص بسبب بيانات غير سليمة لأحد الموظفين." },
            500,
            origin,
          );
        }
        if (!Array.isArray(specialties)) continue;

        let changed = false;
        const nextSpecialties: unknown[] = [];
        const seen = new Set<string>();

        for (const item of specialties) {
          const replacement =
            normalizeSpecialty(item) === oldKey ? newName : item;
          if (normalizeSpecialty(item) === oldKey) changed = true;

          const key = normalizeSpecialty(replacement);
          if (!key || seen.has(key)) {
            if (key) changed = true;
            continue;
          }

          seen.add(key);
          nextSpecialties.push(replacement);
        }

        if (!changed) continue;

        const previousValue = JSON.stringify(specialties);
        const nextValue = JSON.stringify(nextSpecialties);
        statements.push(
          env.DB.prepare(
            "UPDATE employees SET specialties_json=? WHERE id=?",
          ).bind(nextValue, employee.id),
        );
        changedEmployees.push({
          id: employee.id,
          previousSpecialties: previousValue,
          nextSpecialties: nextValue,
        });
      }

      if (changedEmployees.length > 0) {
        let lifecycleMetadata: LifecycleWriteMetadata;
        try {
          lifecycleMetadata = await getLifecycleWriteMetadata(
            env.DB,
            env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
          );
        } catch {
          return json(
            { error: "تعذر حفظ سجل الاختصاص التاريخي؛ لم يتم تعديل أي موظف." },
            503,
            origin,
          );
        }

        const reason = "إعادة تسمية اختصاص الموظف وتحديث ارتباطاته";
        for (const employee of changedEmployees) {
          statements.push(
            ...buildEmployeeTransferHistoryStatements(
              env.DB,
              actor,
              employee.id,
              {
                specialties_json: {
                  from: employee.previousSpecialties,
                  to: employee.nextSpecialties,
                },
              },
              reason,
              lifecycleMetadata,
              "specialty-rename",
            ),
          );
        }
      }

      const updatedEmployees = changedEmployees.length;
      const nextConfiguredSpecialties = [...configuredSpecialties];
      nextConfiguredSpecialties[currentIndex] = newName;
      const serialized = JSON.stringify(nextConfiguredSpecialties);
      const changedAt = new Date().toISOString();
      statements.push(
        env.DB.prepare(
          "INSERT INTO settings_audit_log(id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at) VALUES(?,?,?,?,?,?,?,?,?)",
        ).bind(
          uid(),
          "specialties",
          setting?.value ?? null,
          serialized,
          actor.id,
          actor.role,
          "تغيير اسم اختصاص وتحديث الموظفين المرتبطين",
          0,
          changedAt,
        ),
      );
      statements.push(
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES('specialties',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).bind(serialized),
      );
      await env.DB.batch(statements);
      return json({ ok: true, updatedEmployees }, 200, origin);
    }
    if (path === "/api/settings/specialties/delete" && req.method === "POST") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const payload = (await req.json().catch(() => ({}))) as {
        name?: unknown;
      };
      const normalizeSpecialty = (value: unknown) =>
        String(value ?? "")
          .normalize("NFC")
          .trim()
          .replace(/\s+/g, " ")
          .toLocaleLowerCase();
      const specialtyName = String(payload.name ?? "")
        .normalize("NFC")
        .trim()
        .replace(/\s+/g, " ");
      const specialtyKey = normalizeSpecialty(specialtyName);
      if (!specialtyKey || specialtyName.length > 100)
        return json({ error: "اسم الاختصاص غير صالح." }, 400, origin);

      const setting = await env.DB.prepare(
        "SELECT value FROM settings WHERE key='specialties' LIMIT 1",
      ).first<{ value: string }>();
      let configuredSpecialties: unknown;
      try {
        configuredSpecialties = setting?.value
          ? JSON.parse(setting.value)
          : [];
      } catch {
        return json({ error: "تعذر قراءة قائمة الاختصاصات المحفوظة." }, 500, origin);
      }
      if (!Array.isArray(configuredSpecialties))
        return json({ error: "قائمة الاختصاصات المحفوظة غير صالحة." }, 500, origin);
      const currentIndex = configuredSpecialties.findIndex(
        (item) => normalizeSpecialty(item) === specialtyKey,
      );
      if (currentIndex < 0)
        return json({ ok: true, updatedEmployees: 0, alreadyApplied: true }, 200, origin);

      const employees = await env.DB.prepare(
        "SELECT id,specialties_json FROM employees",
      ).all<{ id: string; specialties_json: string }>();
      const statements: D1PreparedStatement[] = [];
      const changedEmployees: Array<{
        id: string;
        previousSpecialties: string;
        nextSpecialties: string;
      }> = [];

      for (const employee of employees.results || []) {
        let specialties: unknown;
        try {
          specialties = JSON.parse(employee.specialties_json || "[]");
        } catch {
          return json(
            { error: "تعذر حذف الاختصاص بسبب بيانات غير سليمة لأحد الموظفين." },
            500,
            origin,
          );
        }
        if (!Array.isArray(specialties)) continue;

        const nextSpecialties = specialties.filter(
          (item) => normalizeSpecialty(item) !== specialtyKey,
        );
        if (nextSpecialties.length === specialties.length) continue;

        statements.push(
          env.DB.prepare(
            "UPDATE employees SET specialties_json=? WHERE id=?",
          ).bind(JSON.stringify(nextSpecialties), employee.id),
        );
        changedEmployees.push({
          id: employee.id,
          previousSpecialties: JSON.stringify(specialties),
          nextSpecialties: JSON.stringify(nextSpecialties),
        });
      }

      if (changedEmployees.length > 0) {
        let lifecycleMetadata: LifecycleWriteMetadata;
        try {
          lifecycleMetadata = await getLifecycleWriteMetadata(
            env.DB,
            env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
          );
        } catch {
          return json(
            { error: "تعذر حفظ سجل الاختصاص التاريخي؛ لم يتم حذف الاختصاص من الموظفين." },
            503,
            origin,
          );
        }

        const reason = "حذف اختصاص الموظف وإلغاء ارتباطاته";
        for (const employee of changedEmployees) {
          statements.push(
            ...buildEmployeeTransferHistoryStatements(
              env.DB,
              actor,
              employee.id,
              {
                specialties_json: {
                  from: employee.previousSpecialties,
                  to: employee.nextSpecialties,
                },
              },
              reason,
              lifecycleMetadata,
              "specialty-delete",
            ),
          );
        }
      }

      const updatedEmployees = changedEmployees.length;
      const nextConfiguredSpecialties = configuredSpecialties.filter(
        (item) => normalizeSpecialty(item) !== specialtyKey,
      );
      const serialized = JSON.stringify(nextConfiguredSpecialties);
      const changedAt = new Date().toISOString();
      statements.push(
        env.DB.prepare(
          "INSERT INTO settings_audit_log(id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at) VALUES(?,?,?,?,?,?,?,?,?)",
        ).bind(
          uid(),
          "specialties",
          setting?.value ?? null,
          serialized,
          actor.id,
          actor.role,
          "حذف اختصاص وإلغاء ارتباطه من الموظفين",
          0,
          changedAt,
        ),
      );
      statements.push(
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES('specialties',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).bind(serialized),
      );
      await env.DB.batch(statements);
      return json({ ok: true, updatedEmployees }, 200, origin);
    }
    if (path === "/api/settings" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const [rows, locationResult] = await Promise.all([
        env.DB.prepare("SELECT key,value FROM settings ORDER BY key").all<any>(),
        env.DB.prepare(
          "SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations ORDER BY name",
        ).all<any>(),
      ]);
      const out: any = {};
      for (const r of rows.results || []) {
        try {
          out[r.key] = JSON.parse(r.value);
        } catch {
          out[r.key] = r.value;
        }
      }
      const locations = locationResult.results || [];
      const normalizedSettings = applyMainLocationSettings(
        { ...out, locations },
        locations,
      );
      return json(normalizedSettings, 200, origin);
    }
    if (path === "/api/settings" && req.method === "PUT") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if ("timezone" in b && !isValidSystemTimeZone(b.timezone))
        return json({ error: "المنطقة الزمنية غير صالحة." }, 400, origin);
      const entries = Object.entries(b).filter(
        ([key]) => key !== "ownerPasswordHash" && key !== "reason",
      );
      if (entries.some(([key]) => !key.trim() || key.length > 120))
        return json({ error: "اسم إعداد غير صالح." }, 400, origin);
      const reason = String(b.reason || "تحديث إعدادات النظام").trim().slice(0, 500) || "تحديث إعدادات النظام";
      const changedAt = new Date().toISOString();
      const statements: D1PreparedStatement[] = [];
      let changed = 0;
      for (const [key, value] of entries) {
        const serialized = JSON.stringify(value);
        const previous = await env.DB.prepare(
          "SELECT value FROM settings WHERE key=? LIMIT 1",
        ).bind(key).first<{ value: string }>();
        if (previous?.value === serialized) continue;
        const redacted = /password|secret|token|api[_-]?key|private[_-]?key|credential/i.test(key);
        statements.push(
          env.DB.prepare(
            "INSERT INTO settings_audit_log(id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at) VALUES(?,?,?,?,?,?,?,?,?)",
          ).bind(
            uid(),
            key,
            redacted ? null : previous?.value ?? null,
            redacted ? null : serialized,
            actor.id,
            actor.role,
            reason,
            redacted ? 1 : 0,
            changedAt,
          ),
        );
        statements.push(
          env.DB.prepare(
            "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          ).bind(key, serialized),
        );
        changed += 1;
      }
      if (statements.length) await env.DB.batch(statements);
      return json({ ok: true, changed }, 200, origin);
    }
    if (path === "/api/holiday-countries" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      return json(
        {
          sourceVersion: "date-holidays-3.25.0",
          countries: await readHolidayCountries(env.DB),
        },
        200,
        origin,
      );
    }
    if (path === "/api/holiday-calendar" && req.method === "GET") {
      if (!actor || !["owner", "manager", "supervisor"].includes(actor.role))
        return json({ error: "غير مصرح" }, 403, origin);
      const country = String(url.searchParams.get("country") || "")
        .trim()
        .toUpperCase();
      const year = Number(
        url.searchParams.get("year") || new Date().getUTCFullYear(),
      );
      return json(
        {
          country,
          year,
          holidays: await readHolidayCalendar(env.DB, country, year),
        },
        200,
        origin,
      );
    }
    if (path === "/api/holiday-calendar/refresh" && req.method === "POST") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const payload = (await req.json().catch(() => ({}))) as {
        country?: string;
        year?: number;
      };
      try {
        const result = await refreshHolidayCalendar(
          env.DB,
          String(payload.country || ""),
          Number(payload.year || new Date().getUTCFullYear()),
        );
        return json(result, 200, origin);
      } catch {
        return json(
          {
            error: "تعذر تحديث تقويم العطل. تحقق من البيانات ثم أعد المحاولة.",
          },
          400,
          origin,
        );
      }
    }
    if (path === "/api/locations" && req.method === "GET") {
      if (
        !actor ||
        !["owner", "manager", "supervisor", "staff"].includes(actor.role)
      )
        return json({ error: "غير مصرح" }, 403, origin);
      const [rows, colorSetting] = await Promise.all([
        env.DB.prepare("SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations ORDER BY name").all<any>(),
        env.DB.prepare("SELECT value FROM settings WHERE key='locationColors' LIMIT 1").first<{ value: string }>(),
      ]);
      let colors: Record<string, string> = {};
      try {
        const parsed = JSON.parse(String(colorSetting?.value || "{}"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) colors = parsed;
      } catch { /* Ignore invalid optional color metadata. */ }
      return json((rows.results || []).map((location: any) => ({
        ...location,
        ...(typeof colors[String(location.id)] === "string" ? { color: colors[String(location.id)] } : {}),
      })), 200, origin);
    }
    if (path === "/api/locations" && req.method === "PUT") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const b = (await req.json().catch(() => ({}))) as any;
      const id = String(b.id || uid()),
        name = String(b.name || "").trim(),
        lat = coordinate(b.lat),
        lng = coordinate(b.lng),
        radiusMeters = Number(Number(b.radiusMeters).toFixed(2)),
        color = typeof b.color === "string" && /^#[\da-f]{6}$/i.test(b.color) ? b.color.toLowerCase() : "";
      if (!name || name.length > 120 || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
        !Number.isFinite(lng) || lng < -180 || lng > 180 ||
        !Number.isFinite(radiusMeters) || radiusMeters <= 0)
        return json({ error: "بيانات الموقع غير صحيحة" }, 400, origin);
      const colorSetting = await env.DB.prepare(
        "SELECT value FROM settings WHERE key='locationColors' LIMIT 1",
      ).first<{ value: string }>();
      try {
        const parsed = JSON.parse(String(colorSetting?.value || "{}"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Invalid location color map");
        }
      } catch {
        return json(
          { error: "تعذر قراءة ألوان المواقع؛ لم يتم حفظ أي تغيير" },
          409,
          origin,
        );
      }

      const existingLocation = await env.DB.prepare(
        "SELECT id,name FROM locations WHERE id=? LIMIT 1",
      ).bind(id).first<{ id: string; name: string }>();
      const isRename = Boolean(existingLocation && existingLocation.name !== name);
      const assignedEmployees = isRename
        ? await env.DB.prepare(
            "SELECT id FROM employees WHERE location_id=?",
          ).bind(id).all<{ id: string }>()
        : { results: [] as Array<{ id: string }> };

      let lifecycleMetadata: LifecycleWriteMetadata | null = null;
      if (isRename && (assignedEmployees.results || []).length > 0) {
        try {
          lifecycleMetadata = await getLifecycleWriteMetadata(
            env.DB,
            env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
          );
        } catch {
          return json(
            { error: "تعذر حفظ اسم الموقع في السجل التاريخي؛ لم يتم تغيير الموقع." },
            503,
            origin,
          );
        }
      }

      const statements: D1PreparedStatement[] = [];
      if (isRename && lifecycleMetadata) {
        const reason = "إعادة تسمية موقع العمل";
        const eventData = JSON.stringify({
          transferChanges: { location_id: { from: id, to: id } },
          locationNames: {
            from: existingLocation?.name || null,
            to: name,
          },
          source: "location-rename",
        });
        const auditDetail = JSON.stringify({
          effectiveDate: lifecycleMetadata.effectiveDate,
          reason,
          transferChanges: { location_id: { from: id, to: id } },
          locationNames: {
            from: existingLocation?.name || null,
            to: name,
          },
          source: "location-rename",
        });

        statements.push(
          env.DB.prepare(
            "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) SELECT lower(hex(randomblob(16))),id,'TRANSFER',?,?,?,?,? FROM employees WHERE location_id=?",
          ).bind(
            lifecycleMetadata.effectiveDate,
            eventData,
            reason,
            actor.id,
            lifecycleMetadata.createdAt,
            id,
          ),
          env.DB.prepare(
            "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) SELECT lower(hex(randomblob(16))),?,?,?,id,?,? FROM employees WHERE location_id=?",
          ).bind(
            actor.id,
            actor.name,
            "employee:lifecycle:transfer",
            auditDetail,
            lifecycleMetadata.createdAt,
            id,
          ),
        );
      }

      statements.push(
        env.DB.prepare(
          "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,lat=excluded.lat,lng=excluded.lng,radius_meters=excluded.radius_meters",
        ).bind(id, name, lat, lng, radiusMeters),
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES('locationColors','{}') ON CONFLICT(key) DO NOTHING",
        ),
        env.DB.prepare(
          "UPDATE settings SET value=json_patch(value,json_object(?,?)) WHERE key='locationColors'",
        ).bind(id, color || null),
      );

      try {
        await env.DB.batch(statements);
      } catch {
        return json(
          { error: "تعذر حفظ الموقع ولونه وسجله التاريخي؛ لم تكتمل العملية" },
          409,
          origin,
        );
      }

      return json(
        {
          ok: true,
          location: {
            id,
            name,
            lat,
            lng,
            radiusMeters,
            ...(color ? { color } : {}),
          },
        },
        200,
        origin,
      );
    }
    if (path.startsWith("/api/locations/") && req.method === "DELETE") {
      if (!actor || !["owner", "manager"].includes(actor.role))
        return json({ error: "المالك أو المدير فقط" }, 403, origin);
      const id = decodeURIComponent(path.slice("/api/locations/".length)).trim();
      if (!id || id === "main")
        return json({ error: "لا يمكن حذف المقر الرئيسي أو معرّف موقع غير صالح" }, 400, origin);
      const location = await env.DB.prepare(
        "SELECT id,name FROM locations WHERE id=? LIMIT 1",
      ).bind(id).first<{ id: string; name: string }>();
      if (!location) return json({ error: "موقع العمل غير موجود" }, 404, origin);

      const lifecycle = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
      ).first<{ name: string }>();
      const immutableTriggers = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
      ).all<{ name: string }>();
      const triggerNames = new Set((immutableTriggers.results || []).map((row) => row.name));
      if (!lifecycle || !triggerNames.has("employee_lifecycle_immutable_update") || !triggerNames.has("employee_lifecycle_immutable_delete"))
        return json({ error: "يلزم إكمال ترقية السجل التاريخي قبل حذف موقع العمل" }, 503, origin);

      const colorSetting = await env.DB.prepare(
        "SELECT value FROM settings WHERE key='locationColors' LIMIT 1",
      ).first<{ value: string }>();
      try {
        const parsed = JSON.parse(String(colorSetting?.value || "{}"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Invalid location color map");
        }
      } catch {
        return json(
          { error: "تعذر قراءة ألوان المواقع؛ لم يتم حذف الموقع أو نقل الموظفين" },
          409,
          origin,
        );
      }

      const employees = await env.DB.prepare(
        "SELECT id FROM employees WHERE location_id=?",
      ).bind(id).all<{ id: string }>();
      const now = new Date().toISOString();
      const timezone = await getConfiguredSystemTimeZone(
        env.DB,
        env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
      );
      const dateParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(new Date(now));
      const datePart = (type: string) => dateParts.find((part) => part.type === type)?.value || "00";
      const effectiveDate = `${datePart("year")}-${datePart("month")}-${datePart("day")}`;
      const reason = "حذف موقع العمل ونقل الموظف تلقائياً إلى المقر الرئيسي";
      const headquarters = await env.DB.prepare(
        "SELECT name FROM locations WHERE id='main' LIMIT 1",
      ).first<{ name: string }>();
      if (!headquarters)
        return json({ error: "تعذر تحديد المقر الرئيسي؛ لم يتم حذف الموقع" }, 409, origin);
      const transferData = JSON.stringify({
        transferChanges: { location_id: { from: id, to: "main" } },
        locationNames: { from: location.name, to: headquarters.name },
        source: "location-delete",
      });
      const auditDetail = JSON.stringify({
        effectiveDate,
        reason,
        transferChanges: { location_id: { from: id, to: "main" } },
      });
      const statements: D1PreparedStatement[] = [
        env.DB.prepare(
          "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) SELECT lower(hex(randomblob(16))),id,'TRANSFER',?,?,?,?,? FROM employees WHERE location_id=?",
        ).bind(effectiveDate, transferData, reason, actor.id, now, id),
        env.DB.prepare(
          "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) SELECT lower(hex(randomblob(16))),?,?,?,id,?,? FROM employees WHERE location_id=?",
        ).bind(actor.id, actor.name, "employee:lifecycle:transfer", auditDetail, now, id),
        env.DB.prepare("UPDATE employees SET location_id='main' WHERE location_id=?").bind(id),
        env.DB.prepare("DELETE FROM locations WHERE id=? AND id<>'main'").bind(id),
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES('locationColors','{}') ON CONFLICT(key) DO NOTHING",
        ),
        env.DB.prepare(
          "UPDATE settings SET value=json_patch(value,json_object(?,NULL)) WHERE key='locationColors'",
        ).bind(id),
      ];
      try {
        await env.DB.batch(statements);
      } catch {
        return json({ error: "تعذر حذف الموقع أو نقل موظفيه؛ لم تكتمل العملية" }, 409, origin);
      }
      return json({ ok: true, reassignedEmployees: (employees.results || []).length }, 200, origin);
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
      const b = (await req.json().catch(() => ({}))) as { id?: string };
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
    const hrLeaveResponse = await handleHrLeaveApi(req, env, actor, origin);
    if (hrLeaveResponse) return hrLeaveResponse;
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
          env,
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
            env,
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
        env,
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
    const enterpriseResponse = await handleEnterpriseApi(
      req,
      env,
      actor,
      origin,
    );
    if (enterpriseResponse) return enterpriseResponse;
    const response = await original.fetch(req, env as unknown as Parameters<typeof original.fetch>[1], ctx);
    return response;
  },
};
