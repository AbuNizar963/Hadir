import entry, { HadirRealtime } from "./entry";
import { handleAI } from "./ai";
import { readAIQuestion } from "./ai-request";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import { isSessionExpired } from "./session-expiry";
import { resolveOrganizationAssignment } from "./organizational-scope";
import { buildAIEmployeeScopeFilter } from "./ai-context-scope";
import { employeeFactAnswer } from "./employee-ai-facts";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { handleRequests } from "./requests";
import { handleNotificationApi } from "./notification-api";
import { handleNotificationSettingsApi } from "./notification-settings-api";
import { handleDeviceRebind } from "./device-rebind-api";
import { handlePushSubscriptionApi } from "./push-subscription-api";
import {
  listCentralAttendanceForEmployee,
  listCentralAttendanceFactsForEmployee,
} from "./attendance-engine-central";

export { HadirRealtime };

type Env = {
  REALTIME: DurableObjectNamespace;
  DB: D1Database;
  APP_TIMEZONE?: string;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<any> };
  JWT_SECRET?: string;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_ORIGIN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GEMINI_API_KEY?: string;
};

function currentYearRange(timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  const year = value("year");
  return { from: `${year}-01-01`, to: `${year}-${value("month")}-${value("day")}` };
}

function withCors(response: Response, origin: string): Response {
  const headers = new Headers(response.headers);
  if (origin) headers.set("access-control-allow-origin", origin);
  else headers.delete("access-control-allow-origin");
  headers.set("access-control-allow-credentials", "true");
  headers.set("vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const SESSION_COOKIE = "hadir_session";

function readCookie(request: Request, name: string) {
  const cookies = request.headers.get("cookie") || "";
  const item = cookies
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${name}=`));

  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  let binary = "";

  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function getActor(request: Request, env: Env) {
  const token = (
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    readCookie(request, SESSION_COOKIE) ||
    ""
  ).trim();

  if (!token) return null;

  try {
    const tokenHash = await hashToken(token);
    const session = await env.DB.prepare(
      `SELECT user_id AS userId,
              user_type AS userType,
              role,
              created_at AS createdAt,
              last_seen_at AS lastSeenAt,
              revoked_at AS revokedAt
         FROM auth_sessions
        WHERE token_hash=?
        LIMIT 1`,
    )
      .bind(tokenHash)
      .first<any>();

    if (!session || session.revokedAt) return null;
    if (isSessionExpired(session.createdAt, session.lastSeenAt)) {
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")
        .bind(new Date().toISOString(), tokenHash).run().catch(() => undefined);
      return null;
    }

    if (session.userType === "employee") {
      return await env.DB.prepare(
        "SELECT id,job_number AS jobNumber,name,status,role FROM employees WHERE id=? AND status='active' LIMIT 1",
      )
        .bind(session.userId)
        .first<any>();
    }

    return await env.DB.prepare(
      "SELECT id,username,name,role,active FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    )
      .bind(session.userId)
      .first<any>();
  } catch {
    return null;
  }
}

function json(data: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-credentials": "true",
      vary: "Origin",
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
      "cache-control": "no-store",
    },
  });
}

async function buildAIContext(actor: any, env: Env) {
  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const yearRange = currentYearRange(timezone);
  if (actor?.role === "staff") {
    const employee = await env.DB.prepare(
      "SELECT id,job_number AS jobNumber,name,status,role,schedule_type AS scheduleType,rotation_start_date AS rotationStartDate,work_start_time AS workStartTime,work_end_time AS workEndTime,grace_period_minutes AS gracePeriodMinutes,rotation_days_on AS rotationDaysOn,rotation_days_off AS rotationDaysOff,specialties_json AS specialtiesJson,work_days_json AS workDaysJson,location_id AS locationId,avatar,is_vip AS isVip,auto_check_in AS autoCheckIn,auto_check_out AS autoCheckOut FROM employees WHERE id=? LIMIT 1",
    )
      .bind(actor.id)
      .first<any>();

    const attendance = {
      results: await listCentralAttendanceForEmployee(env, actor.id),
    };
    const attendanceFacts = await listCentralAttendanceFactsForEmployee(
      env,
      actor.id,
      yearRange.from,
      yearRange.to,
    );

    const requests = await env.DB.prepare(
      "SELECT type,reason,status,created_at AS createdAt FROM requests WHERE employee_id=? ORDER BY created_at DESC LIMIT 100",
    )
      .bind(actor.id)
      .all<any>();

    const leaveRequests = await env.DB.prepare(
      "SELECT type,reason,status,start_date AS startDate,end_date AS endDate,created_at AS createdAt FROM leave_requests WHERE employee_id=? ORDER BY created_at DESC LIMIT 100",
    )
      .bind(actor.id)
      .all<any>();

    const escapes = await env.DB.prepare(
      "SELECT status,timestamp,reason FROM escape_events WHERE employee_id=? ORDER BY timestamp DESC LIMIT 100",
    )
      .bind(actor.id)
      .all<any>();

    const notifications = await env.DB.prepare(
      "SELECT n.id,n.title,COALESCE(NULLIF(n.body,''),n.message,'') AS body,n.severity,n.type,n.read_at AS readAt,n.created_at AS createdAt FROM notifications n LEFT JOIN notification_user_state s ON s.notification_id=n.id AND s.user_id=? WHERE n.recipient_id=? AND s.notification_id IS NULL ORDER BY n.created_at DESC LIMIT 100",
    )
      .bind(actor.id, actor.id)
      .all<any>();

    const location = employee?.locationId
      ? await env.DB.prepare(
          "SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations WHERE id=? LIMIT 1",
        )
          .bind(employee.locationId)
          .first<any>()
      : null;

    return {
      employee,
      attendance: attendance.results || [],
      attendanceFacts,
      requests: requests.results || [],
      leaveRequests: leaveRequests.results || [],
      escapes: escapes.results || [],
      notifications: notifications.results || [],
      location,
    };
  }

  if (!["owner", "manager", "supervisor"].includes(String(actor?.role || ""))) {
    return null;
  }

  const managerScope =
    actor.role === "owner"
      ? null
      : await resolveOrganizationAssignment(
          env.DB,
          { id: actor.id, role: actor.role },
          {},
        );
  if (actor.role !== "owner" && !managerScope) return null;

  const employeeScope = buildAIEmployeeScopeFilter("e", managerScope);
  const employees = await env.DB.prepare(
    `SELECT e.id,e.job_number AS jobNumber,e.name,e.status,
      e.schedule_type AS scheduleType,e.work_start_time AS workStartTime,
      e.work_end_time AS workEndTime,e.grace_period_minutes AS gracePeriodMinutes,
      e.rotation_days_on AS rotationDaysOn,e.rotation_days_off AS rotationDaysOff,
      e.work_days_json AS workDaysJson
     FROM employees e${employeeScope.sql}
     ORDER BY e.name LIMIT 5000`,
  )
    .bind(...employeeScope.bindings)
    .all<any>();

  const attendanceScope = buildAIEmployeeScopeFilter("e", managerScope);
  const attendance = await env.DB.prepare(
    `SELECT a.employee_id AS employeeId,a.job_number AS jobNumber,
      a.employee_name AS employeeName,a.type,a.timestamp
     FROM attendance a
     INNER JOIN employees e ON e.id=a.employee_id${attendanceScope.sql}
     ORDER BY a.timestamp DESC LIMIT ?`,
  )
    .bind(...attendanceScope.bindings, 5000)
    .all<any>();

  const attendanceFactsScope = buildAIEmployeeScopeFilter("e", managerScope);
  const attendanceFactsScopeSql = attendanceFactsScope.sql.replace(/^ WHERE /, " AND ");
  const attendanceFacts = await env.DB.prepare(
    `SELECT f.attendance_day AS attendanceDay,f.employee_id AS employeeId,
      f.employee_name AS employeeName,f.job_number AS jobNumber,f.status,
      f.check_in_at AS checkInAt,f.check_out_at AS checkOutAt,
      f.expected_minutes AS expectedMinutes,f.worked_minutes AS workedMinutes,
      f.late_minutes AS lateMinutes,f.early_leave_minutes AS earlyLeaveMinutes,
      f.overtime_minutes AS overtimeMinutes,f.timezone,
      f.exception_code AS exceptionCode
     FROM attendance_reporting_facts f
     INNER JOIN employees e ON e.id=f.employee_id
     WHERE f.attendance_day>=? AND f.attendance_day<=?${attendanceFactsScopeSql}
     ORDER BY f.attendance_day DESC,e.name ASC LIMIT ?`,
  )
    .bind(
      yearRange.from,
      yearRange.to,
      ...attendanceFactsScope.bindings,
      20000,
    )
    .all<any>();

  const escapeScope = buildAIEmployeeScopeFilter("e", managerScope);
  const escapes = await env.DB.prepare(
    `SELECT x.employee_id AS employeeId,x.job_number AS jobNumber,
      x.employee_name AS employeeName,x.status,x.timestamp,x.reason
     FROM escape_events x
     INNER JOIN employees e ON e.id=x.employee_id${escapeScope.sql}
     ORDER BY x.timestamp DESC LIMIT 2000`,
  )
    .bind(...escapeScope.bindings)
    .all<any>();

  const requestScope = buildAIEmployeeScopeFilter("e", managerScope);
  const requests = await env.DB.prepare(
    `SELECT r.employee_id AS employeeId,r.employee_name AS employeeName,
      r.type,r.reason,r.status,r.created_at AS createdAt
     FROM requests r
     INNER JOIN employees e ON e.id=r.employee_id${requestScope.sql}
     ORDER BY r.created_at DESC LIMIT 1000`,
  )
    .bind(...requestScope.bindings)
    .all<any>();

  const leaveScope = buildAIEmployeeScopeFilter("e", managerScope);
  const leaveRequests = await env.DB.prepare(
    `SELECT l.employee_id AS employeeId,e.job_number AS jobNumber,
      e.name AS employeeName,l.type,l.reason,l.status,
      l.start_date AS startDate,l.end_date AS endDate,
      l.created_at AS createdAt
     FROM leave_requests l
     INNER JOIN employees e ON e.id=l.employee_id${leaveScope.sql}
     ORDER BY l.created_at DESC LIMIT 2000`,
  )
    .bind(...leaveScope.bindings)
    .all<any>();

  return {
    employees: employees.results || [],
    attendance: attendance.results || [],
    attendanceFacts: attendanceFacts.results || [],
    escapes: escapes.results || [],
    requests: requests.results || [],
    leaveRequests: leaveRequests.results || [],
  };
}

/**
 * Notification retention is maintenance work, not an attendance heartbeat.
 * The Worker cron runs every five minutes, so running these DELETE statements
 * on every tick repeatedly scans the notification tables without changing the
 * retention policy. Run the same cleanup once per UTC day instead.
 */
async function cleanupNotifications(env: Env) {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  await env.DB.batch([
    env.DB.prepare("DELETE FROM notifications WHERE created_at < ?").bind(
      cutoff,
    ),
    env.DB.prepare(
      "DELETE FROM notification_user_state WHERE deleted_at IS NOT NULL AND deleted_at < ?",
    ).bind(cutoff),
    env.DB.prepare(
      "DELETE FROM notification_user_state WHERE notification_id NOT IN (SELECT id FROM notifications)",
    ),
  ]).catch(() => undefined);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    const origin = resolveAllowedOrigin(request, env, true);
    const originRejection = rejectUntrustedOrigin(request, env, true);
    if (originRejection) return originRejection;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...(origin ? { "access-control-allow-origin": origin } : {}),
          "access-control-allow-credentials": "true",
          vary: "Origin",
          "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
          "access-control-allow-headers": "Content-Type, Authorization",
          "access-control-max-age": "86400",
        },
      });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      try {
        const row = await env.DB.prepare("SELECT 1 AS ok").first<any>();
        return json({ ok: true, d1: Boolean(row?.ok === 1) }, 200, origin);
      } catch {
        return json(
          {
            ok: false,
            d1: false,
            error: "خدمة قاعدة البيانات غير متاحة مؤقتًا.",
          },
          503,
          origin,
        );
      }
    }

    if (url.pathname === "/api/ai" && request.method === "POST") {
      const actor = await getActor(request, env);
      if (!actor) return json({ ok: false, error: "غير مصرح" }, 401, origin);

      const parsedQuestion = await readAIQuestion(request);
      if (parsedQuestion.ok === false) {
        return json(
          { ok: false, error: parsedQuestion.error },
          parsedQuestion.status,
          origin,
        );
      }

      const question = parsedQuestion.question;
      const provider = parsedQuestion.provider;
      const role = actor.role === "staff" ? "employee" : "manager";
      const data = await buildAIContext(actor, env);
      if (!data) {
        return json(
          { ok: false, error: "لا توجد صلاحية لاستخدام المساعد" },
          403,
          origin,
        );
      }

      if (role === "employee") {
        const timezone = await getConfiguredSystemTimeZone(
          env.DB,
          env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
        );
        const fact = employeeFactAnswer(question, data, timezone);
        if (fact) {
          return json(
            { ok: true, provider: "hadir-data", text: fact },
            200,
            origin,
          );
        }
      }

      const aiResponse = await handleAI(
        new Request(request, {
          body: JSON.stringify({ role, question, data, provider }),
        }),
        { ...env, GEMINI_API_KEY: env.GEMINI_API_KEY },
      );
      return withCors(aiResponse, origin);
    }

    const routeActor = await getActor(request, env);
    const notificationSettingsResponse = await handleNotificationSettingsApi(
      request,
      env,
      routeActor,
      origin,
    );
    if (notificationSettingsResponse) return notificationSettingsResponse;

    const pushSubscriptionResponse = await handlePushSubscriptionApi(
      request,
      env,
      routeActor,
      origin,
    );
    if (pushSubscriptionResponse) return pushSubscriptionResponse;

    const deviceRebindResponse = await handleDeviceRebind(request, env, origin);
    if (deviceRebindResponse) return deviceRebindResponse;

    const notificationResponse = await handleNotificationApi(
      request,
      env,
      routeActor,
      origin,
    );
    if (notificationResponse) return notificationResponse;

    const requestResponse = await handleRequests(
      request,
      env,
      routeActor,
      origin,
    );
    if (requestResponse) return requestResponse;

    return entry.fetch(request, env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env) {
    const now = new Date();

    // Cron triggers execute on UTC. The maintenance policy is daily, so only
    // the 00:00 UTC tick performs notification retention cleanup.
    if (now.getUTCHours() !== 0 || now.getUTCMinutes() !== 0) return;

    await cleanupNotifications(env);
  },
};
