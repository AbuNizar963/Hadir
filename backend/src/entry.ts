import { administratorCanAccessEmployee } from "./organizational-scope";
import { requestWithBodyLimit } from "./request-body-limit.js";
import app from "./app";
import { HadirRealtime } from "./realtime";
import {
  bindEmployeeDevice,
  clearEmployeeDevice,
  deviceStatus,
  registrationOptions,
  verifyRegistration,
} from "./deviceSecurity";
import { handleWorkforce } from "./workforce";
import { handleEmployeeAttendance } from "./employee-attendance-gateway";
import { handleAdministrativeAttendancePreparation } from "./attendance-engine-admin-commands";
import { createDiagnosticEvent, normalizeRequestId, safeErrorSummary } from "./diagnostics";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import { isSessionExpired } from "./session-expiry";
import { getAttendanceDerivativeRebuildStatus } from "./attendance-engine-central";
import {
  broadcastScopedRealtimeEvent,
  resolveRealtimeScope,
  realtimeShardName,
  type RealtimeScope,
  type ScopedRealtimeEnv,
} from "./realtime-routing";

type Env = {
  REALTIME: DurableObjectNamespace;
  DB: D1Database;
  JWT_SECRET?: string;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_ORIGIN?: string;
  ENVIRONMENT?: string;
  DEV_DIAGNOSTICS_ENABLED?: string;
  WORKER_VERSION?: string;
};
const SESSION_COOKIE = "hadir_session";
const cors = (origin: string) => ({
  ...(origin ? { "access-control-allow-origin": origin } : {}),
  "access-control-allow-credentials": "true",
  vary: "Origin",
  "access-control-allow-headers": "content-type, authorization, x-device-id, x-request-id, x-idempotency-key",
  "access-control-expose-headers": "x-request-id",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
  "access-control-max-age": "86400",
  "cache-control": "no-store",
});
function responseOrigin(request: Request, env: Env): string {
  return resolveAllowedOrigin(request, env, true);
}
function readCookie(request: Request, name: string): string | null {
  const cookies = request.headers.get("cookie") || "";
  const item = cookies
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}
async function hashToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest))
    binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
async function actorIdFromSession(
  request: Request,
  env: Env,
): Promise<string | null> {
  const token = (
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    readCookie(request, SESSION_COOKIE) ||
    ""
  ).trim();
  if (!token || !env.DB) return null;
  try {
    const tokenHash = await hashToken(token);
    const row = await env.DB.prepare(
      `SELECT user_id AS userId,
              created_at AS createdAt,
              last_seen_at AS lastSeenAt,
              revoked_at AS revokedAt
         FROM auth_sessions
        WHERE token_hash=?
        LIMIT 1`,
    )
      .bind(tokenHash)
      .first<{ userId: string; createdAt: string; lastSeenAt: string; revokedAt: string | null }>();
    if (!row || row.revokedAt) return null;
    const current = Date.now();
    if (isSessionExpired(row.createdAt, row.lastSeenAt, current)) {
      await env.DB.prepare(
        "UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
      ).bind(new Date(current).toISOString(), tokenHash).run().catch(() => undefined);
      return null;
    }
    return row.userId || null;
  } catch {
    return null;
  }
}
async function actorFromSession(
  request: Request,
  env: Env,
): Promise<any | null> {
  const id = await actorIdFromSession(request, env);
  if (!id) return null;
  return env.DB.prepare(
    "SELECT id,job_number AS jobNumber,name,status,role,device_id AS deviceId,device_label AS deviceLabel FROM employees WHERE id=? LIMIT 1",
  )
    .bind(id)
    .first<any>();
}
async function actorForAdministrativeAction(
  request: Request,
  env: Env,
): Promise<any | null> {
  try {
    const url = new URL(request.url);
    url.pathname = "/api/me";
    url.search = "";
    const probe = await app.fetch(
      new Request(url, { method: "GET", headers: request.headers }),
      env,
      {} as ExecutionContext,
    );
    if (probe.ok) {
      const data = (await probe.json().catch(() => ({}))) as any;
      if (data?.user) return data.user;
    }
  } catch (error) {
    console.warn(
      "External identity probe failed; using the validated session fallback.",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  return actorFromSession(request, env);
}
async function broadcast(
  env: Env,
  payload: Record<string, unknown>,
  scope: RealtimeScope,
  recipientUserId?: string,
) {
  if (!env.REALTIME) return;
  const result = await broadcastScopedRealtimeEvent(
    env as ScopedRealtimeEnv,
    payload as Parameters<typeof broadcastScopedRealtimeEvent>[1],
    scope,
    recipientUserId,
  );
  if (!result.ok) {
    console.warn("Realtime broadcast partially failed.", {
      type: payload.type,
      failedShards: result.failedShards,
    });
  }
}
function validDeviceId(value: string | null): value is string {
  return Boolean(
    value && value.trim().length >= 8 && value.trim().length <= 200,
  );
}
function readDeviceCookie(request: Request) {
  const cookies = request.headers.get("cookie") || "";
  const item = cookies
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith("hadir_device_id="));
  return item
    ? decodeURIComponent(item.slice("hadir_device_id=".length))
    : null;
}
function createDeviceId() {
  return `dev-cookie-${crypto.randomUUID()}`;
}
async function ensureDeviceIdentity(
  request: Request,
): Promise<{ request: Request; deviceId: string; setCookie: boolean }> {
  const headerId = request.headers.get("x-device-id")?.trim() || null;
  const cookieId = readDeviceCookie(request);
  const deviceId = validDeviceId(headerId)
    ? headerId
    : validDeviceId(cookieId)
      ? cookieId
      : createDeviceId();
  const headers = new Headers(request.headers);
  headers.set("x-device-id", deviceId);
  if (
    new URL(request.url).pathname === "/api/auth/login" &&
    request.method === "POST" &&
    (request.headers.get("content-type") || "").includes("application/json")
  ) {
    const body = (await request
      .clone()
      .json()
      .catch(() => null)) as Record<string, unknown> | null;
    const nextBody = body
      ? JSON.stringify({
          ...body,
          deviceId: String(body.deviceId || "").trim() || deviceId,
          deviceLabel: String(body.deviceLabel || "").trim() || "متصفح الهاتف",
        })
      : undefined;
    return {
      request: new Request(request, { headers, body: nextBody }),
      deviceId,
      setCookie: !validDeviceId(cookieId) || cookieId !== deviceId,
    };
  }
  return {
    request: new Request(request, { headers }),
    deviceId,
    setCookie: !validDeviceId(cookieId) || cookieId !== deviceId,
  };
}
function addDeviceCookie(
  response: Response,
  deviceId: string,
  setCookie: boolean,
  origin: string,
): Response {
  const headers = new Headers(response.headers);
  if (origin) headers.set("access-control-allow-origin", origin);
  else headers.delete("access-control-allow-origin");
  headers.set("access-control-allow-credentials", "true");
  headers.set("vary", "Origin");
  headers.set("access-control-expose-headers", "x-request-id");
  headers.set(
    "access-control-allow-headers",
    "content-type, authorization, x-device-id, x-request-id, x-idempotency-key",
  );
  headers.set(
    "access-control-allow-methods",
    "GET,POST,PATCH,PUT,DELETE,OPTIONS",
  );
  headers.set("cache-control", "no-store");
  if (setCookie)
    headers.append(
      "Set-Cookie",
      `hadir_device_id=${encodeURIComponent(deviceId)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure; HttpOnly`,
    );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function errorResponse(error: unknown, origin: string, request: Request, durationMs: number) {
  const requestId = normalizeRequestId(request.headers.get("x-request-id"));
  const pathname = new URL(request.url).pathname;
  const event = createDiagnosticEvent({
    level: "error",
    code: "WORKER_UNHANDLED_ERROR",
    service: "worker",
    phase: "worker.fetch",
    operation: `${request.method} ${pathname}`,
    requestId,
    actorRole: "unknown",
    durationMs: Math.max(0, Math.min(durationMs, 86400000)),
    outcome: "failed",
    errorName: error instanceof Error ? error.name : "UnknownError",
    errorMessage: safeErrorSummary(error),
  });
  console.error(JSON.stringify(event));
  return new Response(JSON.stringify({
    ok: false,
    error: "Internal Worker error",
    code: event.code,
    requestId,
  }), {
    status: 500,
    headers: {
      ...cors(origin),
      "content-type": "application/json; charset=utf-8",
      "x-request-id": requestId,
    },
  });
}

export { HadirRealtime };
async function handleRequest(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const startedAt = Date.now();
    const origin = responseOrigin(request, env);
    const originRejection = rejectUntrustedOrigin(request, env, true);
    if (originRejection) return originRejection;
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(origin) });
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/realtime" && request.method === "GET") {
        const realtimeActor = await actorForAdministrativeAction(request, env);
        if (!realtimeActor?.id)
          return new Response("غير مصرح", {
            status: 401,
            headers: cors(origin),
          });
        if (!env.REALTIME)
          return new Response("Realtime غير مفعّل", {
            status: 503,
            headers: cors(origin),
          });
        const scope = await resolveRealtimeScope(env.DB, realtimeActor);
        if (!scope)
          return new Response("نطاق المؤسسة أو الفرع غير صالح", {
            status: 403,
            headers: cors(origin),
          });
        const userId = String(realtimeActor.id);
        const response = await env.REALTIME.get(
          env.REALTIME.idFromName(realtimeShardName(userId)),
        ).fetch(
          new Request(
            `https://realtime/connect?userId=${encodeURIComponent(userId)}` +
              `&organizationId=${encodeURIComponent(scope.organizationId)}` +
              `&branchId=${encodeURIComponent(scope.branchId || "")}` +
              `&departmentId=${encodeURIComponent(scope.departmentId || "")}` +
              `&role=${encodeURIComponent(scope.role)}`,
            { method: "GET", headers: request.headers },
          ),
        );
        return response.status === 101
          ? response
          : new Response("Realtime connection failed", {
              status: 502,
              headers: cors(origin),
            });
      }
      const prepared = await ensureDeviceIdentity(request);
      const mutation =
        ["POST", "PUT", "PATCH", "DELETE"].includes(request.method) &&
        url.pathname.startsWith("/api/");
      if (url.pathname === "/api/auth/login" && request.method === "POST") {
        const loginBody = (await prepared.request
          .clone()
          .json()
          .catch(() => ({}))) as any;
        const response = await app.fetch(prepared.request, env, ctx);
        const data = (await response
          .clone()
          .json()
          .catch(() => ({}))) as any;
        if (
          response.ok &&
          data.kind === "employee" &&
          data.user?.id &&
          typeof data.token === "string"
        ) {
          const fingerprint = String(loginBody.deviceFingerprint || "").trim();
          const deviceId = String(
            loginBody.deviceId || prepared.deviceId,
          ).trim();
          const label = String(loginBody.deviceLabel || "متصفح الهاتف").trim();
          const result = await bindEmployeeDevice(
            env,
            String(data.user.id),
            deviceId,
            label,
            fingerprint,
          );
          if (!result.bound) {
            const logoutRequest = new Request(
              new URL("/api/auth/logout", request.url),
              {
                method: "POST",
                headers: new Headers({
                  authorization: `Bearer ${data.token}`,
                  "content-type": "application/json",
                  origin: origin,
                }),
                body: "{}",
              },
            );
            await app.fetch(logoutRequest, env, ctx).catch(() => undefined);
            await env.DB.prepare(
              "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
            )
              .bind(
                crypto.randomUUID(),
                data.user.id,
                data.user.jobNumber || data.user.username || "",
                data.user.name || "",
                "device-bind",
                "rejected",
                "الجهاز أو بصمة المتصفح غير مطابقة للجهاز المسجل",
                new Date().toISOString(),
                deviceId,
                request.headers.get("CF-Connecting-IP") || "unknown",
              )
              .run()
              .catch(() => undefined);
            return addDeviceCookie(
              new Response(
                JSON.stringify({
                  ok: false,
                  code: fingerprint
                    ? "DEVICE_ALREADY_BOUND"
                    : "DEVICE_IDENTITY_UNAVAILABLE",
                  error: fingerprint
                    ? "هذا الحساب مرتبط بهاتف آخر. راجع الإدارة لفك ربط الجهاز."
                    : "تعذر التحقق من هوية هذا الجهاز. حدّث الصفحة ثم أعد المحاولة، ولا ترسل طلب فك ربط الجهاز.",
                }),
                {
                  status: 403,
                  headers: {
                    ...cors(origin),
                    "content-type": "application/json; charset=utf-8",
                  },
                },
              ),
              prepared.deviceId,
              prepared.setCookie,
              origin,
            );
          }
        }
        return addDeviceCookie(
          response,
          prepared.deviceId,
          prepared.setCookie,
          origin,
        );
      }

      if (url.pathname === "/api/dev/diagnostics/health" && request.method === "GET") {
        if (env.ENVIRONMENT !== "development" || env.DEV_DIAGNOSTICS_ENABLED !== "true")
          return new Response("Not found", { status: 404, headers: cors(origin) });

        const diagnosticActor = await actorForAdministrativeAction(request, env);
        if (!diagnosticActor || diagnosticActor.role !== "owner")
          return new Response(JSON.stringify({ ok: false, code: "AUTH_FORBIDDEN" }), {
            status: 403,
            headers: { ...cors(origin), "content-type": "application/json; charset=utf-8" },
          });

        try {
          const quickCheck = await env.DB.prepare("PRAGMA quick_check").first<Record<string, unknown>>();
          const quickValue = quickCheck ? String(Object.values(quickCheck)[0] || "").toLowerCase() : "";
          const foreignKeys = await env.DB.prepare("PRAGMA foreign_key_check").all();
          const schema = await env.DB.prepare("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1").first<{ name: string }>();
          const derivativeRebuild = await getAttendanceDerivativeRebuildStatus(env);
          const healthy = quickValue === "ok" && (foreignKeys.results || []).length === 0;
          return new Response(JSON.stringify({
            ok: healthy,
            workerVersion: env.WORKER_VERSION || "development",
            schemaVersion: schema?.name || "unknown",
            d1: { quickCheck: quickValue === "ok", foreignKeyCheck: (foreignKeys.results || []).length === 0 },
            attendanceDerivatives: derivativeRebuild,
            r2: {
              profileImages: Boolean(env.PROFILE_IMAGES),
              leaveAttachments: Boolean(env.LEAVE_ATTACHMENTS),
              reportArchives: Boolean(env.REPORT_ARCHIVES),
            },
            phases: ["owner.verify", "d1.quick_check", "d1.foreign_key_check", "d1.schema"],
            checkedAt: new Date().toISOString(),
          }), {
            status: healthy ? 200 : 503,
            headers: { ...cors(origin), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
          });
        } catch {
          return new Response(JSON.stringify({ ok: false, code: "DEV_DIAGNOSTICS_CHECK_FAILED" }), {
            status: 503,
            headers: { ...cors(origin), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
          });
        }
      }

      const actor = await actorFromSession(request, env);
      if (url.pathname === "/api/attendance") {
        const attendanceResponse = await handleEmployeeAttendance(
          prepared.request,
          env,
          actor,
          origin,
        );
        if (attendanceResponse)
          return addDeviceCookie(
            attendanceResponse,
            prepared.deviceId,
            prepared.setCookie,
            origin,
          );
      }
      const workforceActor =
        url.pathname === "/api/notifications" ||
        url.pathname === "/api/notifications/read" ||
        url.pathname.startsWith("/api/notifications/outbox/") ||
        url.pathname === "/api/violations" ||
        url.pathname.startsWith("/api/violations/") ||
        url.pathname === "/api/workforce/live" ||
        url.pathname === "/api/device-rebind-requests" ||
        url.pathname === "/api/workforce/reset" ||
        url.pathname === "/api/workforce/reset-test-data"
          ? await actorForAdministrativeAction(request, env)
          : actor;
      if (
        url.pathname === "/api/notifications" ||
        url.pathname === "/api/notifications/read" ||
        url.pathname.startsWith("/api/notifications/outbox/") ||
        url.pathname === "/api/violations" ||
        url.pathname.startsWith("/api/violations/") ||
        url.pathname === "/api/workforce/live" ||
        url.pathname === "/api/device-rebind-requests" ||
        url.pathname === "/api/workforce/reset" ||
        url.pathname === "/api/workforce/reset-test-data"
      ) {
        const workforceResponse = await handleWorkforce(
          prepared.request,
          env,
          workforceActor,
          url.pathname,
        );
        if (workforceResponse.status !== 404)
          return addDeviceCookie(
            workforceResponse,
            prepared.deviceId,
            prepared.setCookie,
            origin,
          );
      }
      if (url.pathname === "/api/device/status" && request.method === "GET") {
        if (!actor || actor.role !== "staff")
          return new Response(JSON.stringify({ error: "غير مصرح" }), {
            status: 403,
            headers: { ...cors(origin), "content-type": "application/json" },
          });
        return new Response(JSON.stringify(await deviceStatus(env, actor.id)), {
          status: 200,
          headers: { ...cors(origin), "content-type": "application/json" },
        });
      }
      if (
        url.pathname === "/api/device/passkey/registration/options" &&
        request.method === "GET"
      ) {
        if (!actor || actor.role !== "staff")
          return new Response(JSON.stringify({ error: "غير مصرح" }), {
            status: 403,
            headers: { ...cors(origin), "content-type": "application/json" },
          });
        const options = await registrationOptions(
          env,
          actor.id,
          actor.jobNumber,
          actor.name,
        );
        return new Response(JSON.stringify(options), {
          status: 200,
          headers: { ...cors(origin), "content-type": "application/json" },
        });
      }
      if (
        url.pathname === "/api/device/passkey/registration/verify" &&
        request.method === "POST"
      ) {
        if (!actor || actor.role !== "staff")
          return new Response(JSON.stringify({ error: "غير مصرح" }), {
            status: 403,
            headers: { ...cors(origin), "content-type": "application/json" },
          });
        const boundedRequest = await requestWithBodyLimit(request, 64 * 1024);
        if (!boundedRequest)
          return new Response(
            JSON.stringify({
              error: "حجم بيانات مفتاح الجهاز يتجاوز الحد المسموح",
            }),
            {
              status: 413,
              headers: { ...cors(origin), "content-type": "application/json" },
            },
          );
        const body = await boundedRequest.json().catch(() => null);
        if (!body)
          return new Response(
            JSON.stringify({ error: "بيانات مفتاح الجهاز غير صالحة" }),
            {
              status: 400,
              headers: { ...cors(origin), "content-type": "application/json" },
            },
          );
        const result = await verifyRegistration(env, actor.id, body);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { ...cors(origin), "content-type": "application/json" },
        });
      }

      if (
        url.pathname === "/api/manager/attendance" &&
        request.method === "POST"
      ) {
        const admin = await actorForAdministrativeAction(request, env);
        const attendanceResponse =
          await handleAdministrativeAttendancePreparation(
            prepared.request,
            env,
            admin,
          );
        if (attendanceResponse.status !== 404) {
          if (attendanceResponse.ok) {
            const scope = await resolveRealtimeScope(env.DB, admin);
            if (scope) ctx.waitUntil(
              broadcast(env, {
                type: "cloud-data-changed",
                timestamp: new Date().toISOString(),
                path: "/api/attendance",
                method: "POST",
              }, scope),
            );
          }
          return addDeviceCookie(
            attendanceResponse,
            prepared.deviceId,
            prepared.setCookie,
            origin,
          );
        }
      }

      const deviceReset = url.pathname.match(
        /^\/api\/employees\/([^/]+)\/device$/,
      );
      if (deviceReset && request.method === "DELETE") {
        const admin = await actorForAdministrativeAction(request, env);
        if (
          !admin ||
          !["owner", "manager", "supervisor"].includes(
            String(admin.role).toLowerCase(),
          )
        )
          return new Response(
            JSON.stringify({ error: "المالك أو المدير أو المشرف فقط" }),
            {
              status: 403,
              headers: { ...cors(origin), "content-type": "application/json" },
            },
          );
        const employeeId = decodeURIComponent(deviceReset[1]);
        const employee = await env.DB.prepare(
          "SELECT id,job_number AS jobNumber,name,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM employees WHERE id=? LIMIT 1",
        )
          .bind(employeeId)
          .first<any>();
        if (!employee)
          return new Response(JSON.stringify({ error: "الموظف غير موجود" }), {
            status: 404,
            headers: { ...cors(origin), "content-type": "application/json" },
          });
        if (!(await administratorCanAccessEmployee(env.DB, admin, employeeId)))
          return new Response(
            JSON.stringify({ error: "الموظف خارج نطاقك الإداري" }),
            {
              status: 403,
              headers: { ...cors(origin), "content-type": "application/json" },
            },
          );
        await clearEmployeeDevice(env, employeeId);
        await env.DB.prepare(
          "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
          .bind(
            crypto.randomUUID(),
            employee.id,
            employee.jobNumber || "",
            admin.name || "الإدارة",
            "device-unbind",
            "success",
            "تم فك ربط جهاز الموظف",
            new Date().toISOString(),
            request.headers.get("x-device-id") || "unknown",
            request.headers.get("CF-Connecting-IP") || "unknown",
          )
          .run()
          .catch(() => undefined);
        const employeeScope = await resolveRealtimeScope(env.DB, {
          id: employee.id,
          role: "staff",
        });
        if (employeeScope) await broadcast(env, {
          type: "employee-device-unbound",
          employeeId: employee.id,
          timestamp: new Date().toISOString(),
        }, employeeScope, employee.id);
        return new Response(
          JSON.stringify({ ok: true, employeeId: employee.id }),
          {
            status: 200,
            headers: { ...cors(origin), "content-type": "application/json" },
          },
        );
      }

      const response = await app.fetch(prepared.request, env, ctx);
      if (mutation && response.ok) {
        const realtimeActor = workforceActor || actor;
        const scope = await resolveRealtimeScope(env.DB, realtimeActor);
        if (scope) ctx.waitUntil(
          broadcast(env, {
            type: "cloud-data-changed",
            timestamp: new Date().toISOString(),
            path: url.pathname,
            method: request.method,
          }, scope),
        );
      }
      return addDeviceCookie(
        response,
        prepared.deviceId,
        prepared.setCookie,
        origin,
      );
    } catch (error) {
      return errorResponse(error, origin, request, Date.now() - startedAt);
    }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = normalizeRequestId(request.headers.get("x-request-id"));
    const headers = new Headers(request.headers);
    headers.set("x-request-id", requestId);
    const response = await handleRequest(new Request(request, { headers }), env, ctx);
    // Cloudflare WebSocket upgrade responses cannot be reconstructed as ordinary Responses.
    if (response.status === 101) return response;
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set("x-request-id", requestId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  },
};
