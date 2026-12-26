import base, { HadirRealtime } from "./worker-entry";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import {
  claimAttendanceChallenge,
  createAttendanceChallenge,
  releaseAttendanceChallenge,
} from "./attendance-challenge";
import { realtimeShardName, resolveRealtimeScope } from "./realtime-routing";

type Env = {
  DB: D1Database;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  APP_TIMEZONE?: string;
  REPORT_ARCHIVES?: R2Bucket;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  HR_LEAVE_ATTACHMENT_RETENTION_DAYS?: string;
  JWT_SECRET?: string;
  OWNER_RECOVERY_CODE?: string;
  REALTIME: DurableObjectNamespace;
  BROWSER?: BrowserRun;
};

function allowedOrigin(request: Request, env: Env) {
  return resolveAllowedOrigin(request, env, true);
}

function json(data: unknown, status: number, request: Request, env: Env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(allowedOrigin(request, env)
        ? { "access-control-allow-origin": allowedOrigin(request, env) }
        : {}),
      "access-control-allow-credentials": "true",
      vary: "Origin",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
}

async function actorFromBase(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) {
  const probeUrl = new URL(request.url);
  probeUrl.pathname = "/api/me";
  probeUrl.search = "";

  const probeHeaders = new Headers(request.headers);
  for (const header of [
    "connection",
    "upgrade",
    "sec-websocket-key",
    "sec-websocket-version",
    "sec-websocket-protocol",
    "sec-websocket-extensions",
  ]) {
    probeHeaders.delete(header);
  }

  const probe = await base.fetch(
    new Request(probeUrl, {
      method: "GET",
      headers: probeHeaders,
    }),
    env,
    ctx,
  );

  if (!probe.ok) return null;

  const data = (await probe.json().catch(() => ({}))) as any;
  return data?.user || null;
}

function requestDeviceId(request: Request, actor: any) {
  const headerValue = String(request.headers.get("x-device-id") || "").trim();
  if (headerValue) return headerValue;
  return String(actor?.deviceId || "").trim();
}

export { HadirRealtime };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const originRejection = rejectUntrustedOrigin(request, env, true);
    if (originRejection) return originRejection;

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, "") || "/";

    // Keep the canonical Worker responsible for preflight and all other routes.
    if (request.method === "OPTIONS") {
      return base.fetch(request, env, ctx);
    }

    if (path === "/api/realtime" && request.method === "GET") {
      if (!env.REALTIME) {
        return json(
          { ok: false, error: "Realtime غير مفعّل" },
          503,
          request,
          env,
        );
      }

      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json(
          { ok: false, error: "WebSocket upgrade مطلوب" },
          426,
          request,
          env,
        );
      }

      // Browser WebSocket handshakes automatically include the HttpOnly
      // session cookie for this API origin. Never accept bearer credentials
      // from query strings, where URLs may be retained by logs or proxies.
      const actor = await actorFromBase(request, env, ctx);
      if (!actor?.id) {
        return json(
          { ok: false, error: "غير مصرح" },
          401,
          request,
          env,
        );
      }

      const scope = await resolveRealtimeScope(env.DB, actor);
      if (!scope) {
        return json(
          { ok: false, error: "نطاق المؤسسة أو الفرع غير صالح" },
          403,
          request,
          env,
        );
      }

      const realtimeHeaders = new Headers(request.headers);
      // The Durable Object only needs the WebSocket handshake, not the
      // browser's authentication secrets. Authorization is already resolved
      // and scoped before this internal hop.
      realtimeHeaders.delete("authorization");
      realtimeHeaders.delete("cookie");
      const realtimeRequest = new Request(
        `https://realtime/connect?userId=${encodeURIComponent(String(actor.id))}` +
          `&organizationId=${encodeURIComponent(scope.organizationId)}` +
          `&branchId=${encodeURIComponent(scope.branchId || "")}` +
          `&departmentId=${encodeURIComponent(scope.departmentId || "")}` +
          `&role=${encodeURIComponent(scope.role)}`,
        {
          method: "GET",
          headers: realtimeHeaders,
        },
      );
      return env.REALTIME.get(
        env.REALTIME.idFromName(realtimeShardName(String(actor.id))),
      ).fetch(
        realtimeRequest,
      );
    }

    if (path === "/api/attendance/challenge" && request.method === "POST") {
      try {
        const actor = await actorFromBase(request, env, ctx);
        const deviceId = requestDeviceId(request, actor);

        if (!deviceId) {
          return json(
            { ok: false, error: "هوية الجهاز غير موجودة" },
            403,
            request,
            env,
          );
        }

        return await createAttendanceChallenge(
          request,
          env,
          actor,
          deviceId,
          allowedOrigin(request, env),
        );
      } catch {
        return json(
          {
            ok: false,
            error: "فشل إنشاء تحقق الحضور",
          },
          500,
          request,
          env,
        );
      }
    }

    if (path === "/api/attendance" && request.method === "POST") {
      let body: any;

      try {
        body = await request.clone().json();
      } catch {
        return json(
          { ok: false, error: "بيانات الحضور غير صالحة" },
          400,
          request,
          env,
        );
      }

      const actor = await actorFromBase(request, env, ctx);

      // Non-employee and unauthenticated requests retain the canonical
      // authorization response from the existing attendance engine.
      if (!actor || String(actor.role).toLowerCase() !== "staff") {
        return base.fetch(request, env, ctx);
      }

      const challengeId = String(body?.challengeId || "").trim();
      if (!challengeId) {
        return json(
          { ok: false, error: "تحقق الحضور مطلوب. أعد المحاولة." },
          403,
          request,
          env,
        );
      }

      const deviceId = requestDeviceId(request, actor);
      if (!deviceId) {
        return json(
          { ok: false, error: "هوية الجهاز غير موجودة" },
          403,
          request,
          env,
        );
      }

      try {
        const claim = await claimAttendanceChallenge(
          env,
          actor,
          deviceId,
          body,
        );

        if ("error" in claim) {
          return json(
            { ok: false, error: claim.error },
            claim.status,
            request,
            env,
          );
        }

        if (claim.replayed && claim.record) {
          return json(
            { ok: true, record: claim.record, replayed: true },
            200,
            request,
            env,
          );
        }

        const normalizedBody = {
          ...body,
          ...claim.normalizedPayload,
          challengeId,
        };
        const normalizedRequest = new Request(request, {
          body: JSON.stringify(normalizedBody),
        });
        const response = await base.fetch(normalizedRequest, env, ctx);
        if (!response.ok) {
          await releaseAttendanceChallenge(env.DB, challengeId);
        }

        return response;
      } catch (error) {
        await releaseAttendanceChallenge(env.DB, challengeId);

        return json(
          {
            ok: false,
            error: "فشل تسجيل الحضور",
          },
          500,
          request,
          env,
        );
      }
    }

    return base.fetch(request, env, ctx);
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    await base.scheduled(controller, env, ctx);
  },
};
