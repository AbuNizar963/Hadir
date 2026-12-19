import base, { HadirRealtime } from "./employee-save-production-gateway";
import { handleEmployeeAttendance } from "./employee-attendance-gateway";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import {
  broadcastScopedRealtimeEvent,
  resolveRealtimeScope,
  type ScopedRealtimeEnv,
} from "./realtime-routing";

type Env = {
  DB: D1Database;
  REALTIME: DurableObjectNamespace;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  APP_TIMEZONE?: string;
  JWT_SECRET?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  HR_LEAVE_ATTACHMENT_RETENTION_DAYS?: string;
  BROWSER?: BrowserRun;
};

function origin(request: Request, env: Env) {
  return resolveAllowedOrigin(request, env, true);
}

async function sessionUser(request: Request, env: Env, ctx: ExecutionContext) {
  const probeUrl = new URL(request.url);
  probeUrl.pathname = "/api/me";
  probeUrl.search = "";
  const probe = await base.fetch(
    new Request(probeUrl, { method: "GET", headers: request.headers }),
    env,
    ctx,
  );
  if (!probe.ok) return null;
  const data = (await probe.json().catch(() => ({}))) as any;
  return data?.user || null;
}

async function broadcastAttendance(
  env: Env,
  request: Request,
  response: Response,
  actor: any,
) {
  if (request.method !== "POST" || !response.ok || !env.REALTIME) return;
  try {
    const scope = await resolveRealtimeScope(env.DB, actor);
    if (!scope) {
      console.warn("Attendance realtime broadcast skipped: no authenticated organization scope.");
      return;
    }
    const result = await broadcastScopedRealtimeEvent(
      env as ScopedRealtimeEnv,
      {
        type: "cloud-data-changed",
        timestamp: new Date().toISOString(),
        path: "/api/attendance",
        method: "POST",
      },
      scope,
    );
    if (!result.ok) {
      console.warn("Attendance realtime broadcast partially failed.", {
        failedShards: result.failedShards,
      });
    }
  } catch (error) {
    console.warn("Attendance realtime broadcast failed; attendance response remains successful.", error);
  }
}

export { HadirRealtime };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const originRejection = rejectUntrustedOrigin(request, env, true);
    if (originRejection) return originRejection;

    const url = new URL(request.url);
    if (
      (url.pathname === "/api/attendance" ||
        url.pathname === "/api/attendance/") &&
      (request.method === "GET" || request.method === "POST")
    ) {
      const actor = await sessionUser(request, env, ctx);
      const response = await handleEmployeeAttendance(
        request,
        env,
        actor,
        origin(request, env),
      );
      if (response) {
        await broadcastAttendance(env, request, response, actor);
        return response;
      }
    }
    return base.fetch(request, env, ctx);
  },
  async scheduled(controller: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const scheduled = (base as any).scheduled;
    if (typeof scheduled === "function") return scheduled(controller, env, ctx);
  },
};
