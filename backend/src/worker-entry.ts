import base from "./attendance-safety-gateway";
import { HadirRealtime } from "./realtime";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import { isSessionExpired } from "./session-expiry";
import {
  archiveClosedMonth,
  deleteReportArchive,
  getReportArchive,
  listReportArchives,
  repairArchiveManifest,
} from "./report-archive";
import {
  materializeDay,
  PROFESSIONAL_FACT_CALCULATION_VERSION,
} from "./professional-attendance-fact-builder";
import { refreshHolidayCalendar } from "./holiday-calendar";
import { isMonthlyReportArchiveSchedule } from "./scheduled-tasks.js";
import { runScheduledLeaveBalances } from "./leave-balance-scheduler";
import { completeExpiredHrLeaves } from "./hr-leave-completion";
import { cleanupExpiredHrLeaveAttachments } from "./hr-leaves";
import { reconcileLegacyAttendanceEvents } from "./attendance-mirror-reconciliation";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import {
  getNotificationOutboxStatus,
  runNotificationOutbox,
} from "./notification-outbox";
import {
  getProfileImageCleanupQueueStatus,
  processProfileImageCleanupQueue,
} from "./r2";
import {
  runSecondaryAttendanceNotifications,
  runShiftNotifications,
  type NotificationAutomationEnv,
} from "./notification-automation";
import {
  enqueueMissingAttendanceFactRebuilds,
  getAttendanceDerivativeRebuildStatus,
  processAttendanceDerivativeRebuildQueue,
} from "./attendance-engine-central";
export { HadirRealtime };

type Env = NotificationAutomationEnv & {
  REALTIME: DurableObjectNamespace;
  REPORT_ARCHIVES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  HR_LEAVE_ATTACHMENT_RETENTION_DAYS?: string;
  PROFILE_IMAGES?: R2Bucket;
  BROWSER?: BrowserRun;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};
const SESSION_COOKIE = "hadir_session";
function readCookie(request: Request, name: string) {
  const cookies = request.headers.get("cookie") || "";
  const item = cookies
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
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
async function archiveActor(request: Request, env: Env) {
  const token = (
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    readCookie(request, SESSION_COOKIE) ||
    ""
  ).trim();
  if (!token) return null;
  try {
    const h = await hashToken(token);
    const s = await env.DB.prepare(
      `SELECT user_id AS userId,
              user_type AS userType,
              created_at AS createdAt,
              last_seen_at AS lastSeenAt,
              revoked_at AS revokedAt
         FROM auth_sessions
        WHERE token_hash=?
        LIMIT 1`,
    )
      .bind(h)
      .first<any>();
    if (!s || s.revokedAt || s.userType !== "admin") return null;
    if (isSessionExpired(s.createdAt, s.lastSeenAt)) {
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")
        .bind(new Date().toISOString(), h).run().catch(() => undefined);
      return null;
    }
    return await env.DB.prepare(
      "SELECT id,name,role FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    )
      .bind(s.userId)
      .first<any>();
  } catch {
    return null;
  }
}
function cors(request: Request, env: Env) {
  return resolveAllowedOrigin(request, env, true);
}
function json(data: unknown, status: number, o: string) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(o ? { "access-control-allow-origin": o } : {}),
      "access-control-allow-credentials": "true",
      vary: "Origin",
      "cache-control": "no-store",
    },
  });
}
function archiveAllowed(a: any) {
  return (
    !!a &&
    ["owner", "manager", "supervisor"].includes(String(a.role).toLowerCase())
  );
}
function archiveDeleteAllowed(a: any) {
  return !!a && String(a.role).toLowerCase() === "owner";
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url),
      path = url.pathname,
      o = cors(request, env);
    const originRejection = rejectUntrustedOrigin(request, env, true);
    if (originRejection) return originRejection;
    if (request.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          ...(o ? { "access-control-allow-origin": o } : {}),
          "access-control-allow-credentials": "true",
          vary: "Origin",
          "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
          "access-control-allow-headers":
            "authorization,content-type,x-device-id,x-requested-with,x-request-id,x-idempotency-key",
          "cache-control": "no-store",
        },
      });
    if (path === "/api/reports/archive/refresh" && request.method === "POST") {
      const a = await archiveActor(request, env);

      if (!archiveDeleteAllowed(a)) {
        return json({ error: "تحديث الأرشيف متاح للمالك فقط" }, 403, o);
      }

      if (!env.REPORT_ARCHIVES) {
        return json({ error: "R2 binding REPORT_ARCHIVES غير موجود" }, 503, o);
      }

      try {
        const result = await archiveClosedMonth(env, new Date(), true, {
          materializeFacts: false,
        });
        return json(result, 200, o);
      } catch (error) {
        console.error("[report-archive] manual refresh failed", error);
        return json(
          {
            error: "تعذر إنشاء أرشيف الشهر المغلق",
          },
          500,
          o,
        );
      }
    }

    if (path === "/api/reports/archive/repair" && request.method === "POST") {
      const a = await archiveActor(request, env);
      if (!archiveDeleteAllowed(a))
        return json({ error: "إصلاح الأرشيف متاح للمالك فقط" }, 403, o);
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id = String(body?.reportId || "attendance_period_2026-09-01");
        return json(await repairArchiveManifest(env, id), 200, o);
      } catch (error) {
        console.error("[report-archive] safe manifest repair failed", error);
        return json(
          {
            error: "تعذر التحقق من الأرشيف",
          },
          500,
          o,
        );
      }
    }

    if (path === "/api/reports/archive/prepare" && request.method === "POST") {
      const a = await archiveActor(request, env);
      if (!archiveDeleteAllowed(a))
        return json({ error: "تجهيز الأرشيف متاح للمالك فقط" }, 403, o);
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const cursor = Math.max(0, Math.floor(Number(body?.cursor || 0)));
        const employeeCursor = Math.max(
          0,
          Math.floor(Number(body?.employeeCursor || 0)),
        );
        const timezone = await getConfiguredSystemTimeZone(env.DB, String(env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE));
        const now = new Date();
        const current = new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
        }).formatToParts(now);
        const year = Number(
          current.find((part) => part.type === "year")?.value,
        );
        const month = Number(
          current.find((part) => part.type === "month")?.value,
        );
        const previous = new Date(Date.UTC(year, month - 2, 1));
        const from = `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}-01`;
        const lastDay = new Date(
          Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth() + 1, 0),
        ).getUTCDate();
        const to = `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
        const day = new Date(
          Date.UTC(
            previous.getUTCFullYear(),
            previous.getUTCMonth(),
            1 + cursor,
          ),
        )
          .toISOString()
          .slice(0, 10);
        if (day > to)
          return json({ ok: true, done: true, cursor, from, to }, 200, o);
        // Keep each Worker invocation bounded: one employee/day is safer than
        // pairing two large attendance histories in the same CPU budget.
        const employees = await env.DB.prepare(
          "SELECT id FROM employees ORDER BY id LIMIT 1 OFFSET ?",
        )
          .bind(employeeCursor)
          .all<{ id: string }>();
        const ids = (employees.results || []).map((row) => String(row.id));
        if (!ids.length) {
          await env.DB.prepare(
            `INSERT INTO report_archive_preparation (period_from,period_to,attendance_day,calculation_version,timezone,prepared_at)
             VALUES (?,?,?,?,?,?)
             ON CONFLICT(period_from,attendance_day) DO UPDATE SET
               period_to=excluded.period_to,
               calculation_version=excluded.calculation_version,
               timezone=excluded.timezone,
               prepared_at=excluded.prepared_at`,
          )
            .bind(
              from,
              to,
              day,
              PROFESSIONAL_FACT_CALCULATION_VERSION,
              timezone,
              new Date().toISOString(),
            )
            .run();
          return json(
            {
              ok: true,
              done: false,
              dayDone: true,
              cursor,
              nextCursor: cursor + 1,
              employeeCursor: 0,
              day,
              from,
              to,
            },
            200,
            o,
          );
        }
        let written = 0;
        for (const employeeId of ids)
          written += await materializeDay(
            env,
            day,
            { id: a.id, role: a.role },
            employeeId,
            timezone,
          );
        return json(
          {
            ok: true,
            done: false,
            dayDone: false,
            cursor,
            nextCursor: cursor,
            nextEmployeeCursor: employeeCursor + ids.length,
            day,
            written,
            from,
            to,
          },
          200,
          o,
        );
      } catch (error) {
        console.error("[report-archive] batch preparation failed", error);
        return json(
          {
            error: "تعذر تجهيز دفعة الأرشيف",
          },
          500,
          o,
        );
      }
    }

    if (path === "/api/reports/archive" && request.method === "GET") {
      const a = await archiveActor(request, env);
      if (!archiveAllowed(a)) return json({ error: "غير مصرح" }, 403, o);
      const limit = Number(url.searchParams.get("limit") || 25);
      return json(
        {
          ok: true,
          readOnly: true,
          archives: await listReportArchives(env, limit),
        },
        200,
        o,
      );
    }
    const match = path.match(/^\/api\/reports\/archive\/([^/]+)$/);
    if (match && (request.method === "GET" || request.method === "DELETE")) {
      const a = await archiveActor(request, env);
      if (!archiveAllowed(a)) return json({ error: "غير مصرح" }, 403, o);
      const id = decodeURIComponent(match[1]);
      if (request.method === "DELETE") {
        if (!archiveDeleteAllowed(a))
          return json({ error: "حذف أرشيف التقارير متاح للمالك فقط" }, 403, o);
        if (!env.REPORT_ARCHIVES)
          return json(
            { error: "R2 binding REPORT_ARCHIVES غير موجود" },
            503,
            o,
          );
        try {
          const result = await deleteReportArchive(env, id);
          if (!result.ok)
            return json(
              { error: "الأرشيف غير موجود أو تم حذفه مسبقًا" },
              404,
              o,
            );
          return json({ ok: true, deleted: true, reportId: id }, 200, o);
        } catch (error) {
          console.error("[report-archive] delete failed", error);
          return json(
            {
              error: "تعذر حذف الأرشيف",
            },
            500,
            o,
          );
        }
      }
      if (!env.REPORT_ARCHIVES)
        return json({ error: "R2 binding REPORT_ARCHIVES غير موجود" }, 503, o);
      const meta = await getReportArchive(env, id);
      if (!meta) return json({ error: "الأرشيف غير موجود" }, 404, o);
      const object = await env.REPORT_ARCHIVES.get(meta.file_key);
      if (!object)
        return json({ error: "ملف الأرشيف غير موجود في R2" }, 404, o);
      return new Response(object.body, {
        status: 200,
        headers: {
          "content-type": meta.mime_type,
          "content-length": String(meta.file_size),
          "content-disposition": `attachment; filename="${meta.file_name.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
          "cache-control": "private, max-age=300",
          ...(o ? { "access-control-allow-origin": o } : {}),
          "access-control-allow-credentials": "true",
          vary: "Origin",
        },
      });
    }
    return base.fetch(request, env, ctx);
  },
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    // Shift evaluation has its own one-minute invocation and a bounded employee
    // cursor. Do not combine it with maintenance work in the same D1 budget.
    if (controller.cron === "* * * * *") {
      ctx.waitUntil(
        runShiftNotifications(env)
          .then((shiftNotifications) => {
            if (shiftNotifications > 0)
              console.log("[attendance-notifications:shifts]", JSON.stringify({ shiftNotifications }));
          })
          .catch((error) =>
            console.error("[attendance-notifications:shifts] failed", error),
          ),
      );
      return;
    }

    if (typeof (base as any).scheduled === "function")
      await (base as any).scheduled(controller, env, ctx);

    // Keep user-facing notification checks on the five-minute lane.
    // Maintenance work below is staggered across three lanes so a single
    // invocation does not compete with every queue and reconciliation task.
    ctx.waitUntil(
      runSecondaryAttendanceNotifications(env)
        .then((result) => {
          if (result.anomalyNotifications + result.rosterNotifications > 0)
            console.log("[attendance-notifications:secondary]", JSON.stringify(result));
        })
        .catch((error) =>
          console.error("[attendance-notifications:secondary] failed", error),
        ),
    );

    // Durable push delivery is polled on every five-minute cron tick.
    ctx.waitUntil(
      runNotificationOutbox(env)
        .then(async (result) => {
          const queue = await getNotificationOutboxStatus(env);
          if (
            result.claimed > 0 || !queue.available || queue.outstanding > 0 ||
            queue.deadLettered > 0 || queue.expiredLeases > 0
          )
            console.log("[notification-outbox]", JSON.stringify({ ...result, queue }));
        })
        .catch((error) =>
          console.error("[notification-outbox] failed", error),
        ),
    );

    const maintenanceMinute = new Date(controller.scheduledTime).getUTCMinutes();
    const maintenanceLane = maintenanceMinute % 15;

    // Lane 0: low-priority object cleanup. The queues remain durable and retryable.
    if (maintenanceLane === 0) {
      ctx.waitUntil(
        processProfileImageCleanupQueue(env, 3)
        .then(async (result) => {
          const queue = await getProfileImageCleanupQueueStatus(env);
          if (
            result.processed > 0 || !queue.available || queue.pending > 0 ||
            queue.processing > 0 || queue.deadLettered > 0 || queue.expiredLeases > 0
          )
            console.log("[profile-image-cleanup]", JSON.stringify({ ...result, queue }));
        })
        .catch((error) =>
          console.error("[profile-image-cleanup] failed", error instanceof Error ? error.name : "UnknownError"),
        ),
    );

      // Expired leave attachments are checked once per 15-minute maintenance cycle.
      ctx.waitUntil(
        cleanupExpiredHrLeaveAttachments(env, new Date(), 25)
        .then((result) => {
          if (result.scanned > 0 || result.failed > 0)
            console.log("[hr-leave-attachments-retention]", JSON.stringify(result));
        })
        .catch((error) =>
          console.error("[hr-leave-attachments-retention] failed", error),
        ),
    );

    }

    // Lane 5: reconcile recent legacy attendance and complete ended leave requests.
    if (maintenanceLane === 5) {
      ctx.waitUntil(
        reconcileLegacyAttendanceEvents(env, { limit: 25 })
        .then((result) => {
          if (result.scanned > 0 || result.failed > 0)
            console.log("[attendance-mirror-reconciliation]", JSON.stringify(result));
        })
        .catch((error) =>
          console.error("[attendance-mirror-reconciliation] failed", error),
        ),
    );

    }

    // Lane 10: recover a small number of missing reporting facts. The durable
    // queue preserves remaining work for subsequent cycles.
    if (maintenanceLane === 10) {
      ctx.waitUntil(
        enqueueMissingAttendanceFactRebuilds(env, 10)
          .then(async (recovery) => {
            const result = await processAttendanceDerivativeRebuildQueue(env, 2);
          const queue = await getAttendanceDerivativeRebuildStatus(env);
          if (
            recovery.scanned > 0 || result.processed > 0 ||
            !queue.available || queue.outstanding > 0 || queue.deadLettered > 0
          )
            console.log(
              "[attendance-derivative-rebuild]",
              JSON.stringify({ recovery, ...result, queue }),
            );
        })
        .catch((error) =>
          console.error("[attendance-derivative-rebuild] failed", error),
        ),
    );

      ctx.waitUntil(
        completeExpiredHrLeaves(env, new Date(), 20)
        .then((result) => {
          if (result.completed > 0)
            console.log("[hr-leave-completion]", JSON.stringify(result));
        })
        .catch((error) =>
          console.error("[hr-leave-completion] failed", error),
        ),
    );

    if (
      !isMonthlyReportArchiveSchedule(controller.cron, controller.scheduledTime)
    )
      return;


    ctx.waitUntil(
      runScheduledLeaveBalances(env)
        .then((result) =>
          console.log("[leave-balance-scheduler]", JSON.stringify(result)),
        )
        .catch((error) =>
          console.error("[leave-balance-scheduler] failed", error),
        ),
    );

    try {
      const setting = await env.DB.prepare(
        "SELECT value FROM settings WHERE key='holidayCountry' LIMIT 1",
      ).first<{ value: string }>();
      let country = "";
      try {
        country = String(JSON.parse(String(setting?.value || '\"\"')) || "")
          .trim()
          .toUpperCase();
      } catch {
        country = String(setting?.value || "")
          .trim()
          .toUpperCase();
      }
      if (country) {
        const timezone = await getConfiguredSystemTimeZone(env.DB, String(env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE));
        const year = Number(
          new Intl.DateTimeFormat("en-US", {
            timeZone: timezone,
            year: "numeric",
          }).format(new Date()),
        );
        console.log(
          "[holiday-calendar] monthly refresh",
          JSON.stringify(await refreshHolidayCalendar(env.DB, country, year)),
        );
      }
    } catch (error) {
      console.error("[holiday-calendar] monthly refresh failed", error);
    }

    const archiveTask = archiveClosedMonth(env, new Date(), false, {
      materializeFacts: false,
      deferWhenFactsNeedPreparation: true,
    });
    ctx.waitUntil(
      archiveTask
        .then((result) =>
          console.log("[report-archive]", JSON.stringify(result)),
        )
        .catch((error) =>
          console.error("[report-archive] monthly archive failed", error),
        ),
    );
  },
};
