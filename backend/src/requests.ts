import { enqueueNotificationOnce } from "./notification-settings-api";
import {
  getNotificationRecipients,
  getNotificationRule,
  type NotificationEventKey,
  type NotificationRole,
} from "./notification-settings-api";
import { handleDailyStatus } from "./attendance-engine";
import { refreshProfessionalAttendanceFacts } from "./professional-attendance-fact-builder";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";

type Env = {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  APP_TIMEZONE?: string;
};
type Actor = { id: string; role: string; name?: string };
type RequestRow = {
  id: string;
  employeeId: string;
  employeeName: string;
  jobNumber: string;
  type: "permission" | "leave" | "checkout";
  reason: string;
  status: "pending" | "approved" | "rejected" | "confirmed" | "cancelled";
  createdAt: string;
  startDate?: string | null;
  endDate?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  timezone?: string | null;
};
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "cache-control": "no-store",
    },
  });
const requestType = (value: unknown): RequestRow["type"] => {
  const type = String(value || "");
  return type === "permission" || type === "leave" || type === "checkout"
    ? type
    : (null as never);
};
const dateValue = (value: unknown) => {
  const v = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
};
const instantValue = (value: unknown): string | null => {
  const raw = String(value || "").trim();
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      raw,
    )
  )
    return null;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
};
const dateInTimeZone = (value: string, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
};
const today = (timeZone = DEFAULT_SYSTEM_TIME_ZONE) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
};
const typeLabel = (type: RequestRow["type"]) =>
  type === "permission" ? "استئذان" : type === "leave" ? "إجازة" : "انصراف";

/**
 * Atomically transitions one pending request and records the decision.
 *
 * D1 batches are transactional. The audit insert uses SQLite changes() to
 * observe the immediately preceding conditional UPDATE, so a concurrent
 * reviewer cannot create an audit entry for a transition they did not win.
 */
export async function transitionPendingRequest(
  db: D1Database,
  requestId: string,
  status: "approved" | "rejected",
  reviewerId: string,
  reviewedAt: string,
  reviewerRole = "manager",
  reason = "",
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        "UPDATE requests SET status = ? WHERE id = ? AND status = 'pending'",
      )
      .bind(status, requestId),
    db
      .prepare(
        `INSERT INTO request_review_audit
          (id,request_id,decision,reviewer_id,reviewed_at)
         SELECT ?,?,?,?,?
         WHERE changes() = 1
         ON CONFLICT(request_id) DO NOTHING`,
      )
      .bind(uid(), requestId, status, reviewerId, reviewedAt),
    db
      .prepare(
        `INSERT INTO request_review_audit_context
          (id,request_id,previous_status,next_status,reason,actor_id,actor_role,created_at)
         SELECT ?,?,'pending',?,?,?,?,? WHERE changes() = 1`,
      )
      .bind(uid(), requestId, status, reason.slice(0, 500), reviewerId, reviewerRole, reviewedAt),
  ]);

  return Number(results[0]?.meta.changes || 0) === 1;
}

async function adminCanAccessEmployee(
  db: D1Database,
  actor: Actor,
  employeeId: string,
) {
  if (actor.role === "owner") return true;
  const [scope, employee] = await Promise.all([
    db
      .prepare(
        "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
      )
      .bind(actor.id)
      .first<any>()
      .catch(() => null),
    db
      .prepare(
        "SELECT organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
      )
      .bind(employeeId)
      .first<any>()
      .catch(() => null),
  ]);
  if (
    !scope ||
    !employee ||
    (!scope.organization_id && !scope.branch_id && !scope.department_id) ||
    ((scope.branch_id || scope.department_id) && !scope.organization_id)
  )
    return false;
  return (
    (!scope.organization_id ||
      scope.organization_id === employee.organization_id) &&
    (!scope.branch_id || scope.branch_id === employee.branch_id) &&
    (!scope.department_id || scope.department_id === employee.department_id)
  );
}

export async function getRequestNotificationRecipientRoles(
  db: D1Database,
  employeeId: string,
): Promise<Array<{ id: string; role: NotificationRole }>> {
  const rule = await getNotificationRule(db, "correction_request");
  if (!rule?.enabled) return [];
  return getNotificationRecipients(
    db,
    employeeId,
    rule.recipients.filter((role) => role !== "employee"),
  );
}

export async function getRequestNotificationRecipients(
  db: D1Database,
  employeeId: string,
): Promise<string[]> {
  return (await getRequestNotificationRecipientRoles(db, employeeId)).map(
    (recipient) => recipient.id,
  );
}

async function notify(
  env: Env,
  recipientId: string,
  recipientRole: NotificationRole,
  eventKey: NotificationEventKey,
  title: string,
  body: string,
  type: "info" | "success" | "warning",
  url = "/manager/requests",
  dedupeKey: string,
) {
  const rule = await getNotificationRule(env.DB, eventKey);
  await enqueueNotificationOnce(env.DB, {
    eventKey,
    dedupeKey,
    recipientId,
    recipientRole,
    rule,
    payload: { title, body, url, type, tag: `hadir-request-${type}-${dedupeKey}` },
    severity: type,
  });
  if (eventKey === "request_decision" && rule?.enabled) {
    const managers = await getNotificationRecipients(
      env.DB,
      recipientId,
      rule.recipients.filter((role) => role !== "employee"),
    );
    for (const managerRecipient of managers) {
      await enqueueNotificationOnce(env.DB, {
        eventKey,
        dedupeKey,
        recipientId: managerRecipient.id,
        recipientRole: managerRecipient.role,
        rule,
        payload: {
          title: "تم اتخاذ قرار بشأن طلب موظف",
          body: "تم اتخاذ قرار بشأن أحد طلبات الموظفين.",
          url: "/manager/requests",
          type: "request-decision",
        },
        severity: type,
      });
    }
  }
}

async function refreshEmployeeDailyStatus(
  env: Env,
  employeeId: string,
  timezone: string,
) {
  const id = String(employeeId || "").trim();
  if (!id) return;
  try {
    await handleDailyStatus(
      new Request(
        `https://hadir.local/api/manager/daily-status?date=${encodeURIComponent(today(timezone))}`,
        { method: "GET" },
      ),
      env,
      { id, role: "staff" },
      true,
      timezone,
    );
  } catch (error) {
    console.error("request status refresh failed", error);
  }
}
async function refreshEmployeeReportFacts(
  env: Env,
  employeeId: string,
  from: string,
  to: string,
) {
  const start = dateValue(from),
    end = dateValue(to) || start;
  if (!start || !end || end < start) return;
  await refreshProfessionalAttendanceFacts(
    env,
    start,
    end,
    { id: employeeId, role: "staff" },
    employeeId,
  );
}
export async function handleRequests(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
) {
  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const method = req.method;
  const requestMatch = path.match(/^\/api\/requests\/([^/]+)$/);
  const confirmMatch = path.match(/^\/api\/requests\/([^/]+)\/confirm$/);
  if (path === "/api/requests" && method === "GET") {
    if (
      !actor ||
      !["owner", "manager", "supervisor", "staff"].includes(actor.role)
    )
      return json({ error: "غير مصرح" }, 403, origin);
    const requestColumns = `
      SELECT
        r.id,
        r.employee_id AS employeeId,
        r.employee_name AS employeeName,
        r.job_number AS jobNumber,
        r.type,
        r.reason,
        r.status,
        r.created_at AS createdAt,
        r.start_date AS startDate,
        r.end_date AS endDate,
        p.start_at AS startAt,
        p.end_at AS endAt,
        p.timezone
      FROM requests r
      LEFT JOIN request_time_intervals p ON p.request_id=r.id
    `;
    if (actor.role === "staff") {
      const rows = await env.DB.prepare(
        `${requestColumns} WHERE r.employee_id=? ORDER BY r.created_at DESC LIMIT 200`,
      )
        .bind(actor.id)
        .all<RequestRow>();
      return json(rows.results || [], 200, origin);
    }

    if (actor.role === "owner") {
      const rows = await env.DB.prepare(
        `${requestColumns} ORDER BY r.created_at DESC LIMIT 500`,
      ).all<RequestRow>();
      return json(rows.results || [], 200, origin);
    }

    let rows: { results?: RequestRow[] };
    try {
      rows = await env.DB.prepare(
        `${requestColumns}
         WHERE EXISTS (
           SELECT 1
             FROM admin_accounts a
             INNER JOIN employees e ON e.id = r.employee_id
            WHERE a.id = ?
              AND a.active = 1
              AND (
                NULLIF(a.organization_id, '') IS NOT NULL
                OR NULLIF(a.branch_id, '') IS NOT NULL
                OR NULLIF(a.department_id, '') IS NOT NULL
              )
              AND NOT (
                (
                  NULLIF(a.branch_id, '') IS NOT NULL
                  OR NULLIF(a.department_id, '') IS NOT NULL
                )
                AND NULLIF(a.organization_id, '') IS NULL
              )
              AND (
                NULLIF(a.organization_id, '') IS NULL
                OR a.organization_id = e.organization_id
              )
              AND (
                NULLIF(a.branch_id, '') IS NULL
                OR a.branch_id = e.branch_id
              )
              AND (
                NULLIF(a.department_id, '') IS NULL
                OR a.department_id = e.department_id
              )
         )
         ORDER BY r.created_at DESC
         LIMIT 500`,
      )
        .bind(actor.id)
        .all<RequestRow>();
    } catch (error) {
      console.error("[requests] scoped request listing failed", error);
      return json({ error: "تعذر تحميل الطلبات" }, 500, origin);
    }
    return json(rows.results || [], 200, origin);
  }
  if (path === "/api/requests" && method === "POST") {
    if (
      !actor ||
      (!["owner", "manager"].includes(actor.role) && actor.role !== "staff")
    )
      return json({ error: "غير مصرح" }, 403, origin);
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const type = requestType(body.type ?? body.requestType);
    if (!type) return json({ error: "نوع الطلب غير صحيح" }, 400, origin);
    const hasStartAt = body.startAt !== undefined || body.endAt !== undefined;
    let startAt: string | null = null;
    let endAt: string | null = null;
    if (hasStartAt) {
      const submittedTimezone = String(body.timezone || timezone).trim();
      if (submittedTimezone !== timezone) {
        return json(
          { error: "تغيرت المنطقة الزمنية للمؤسسة. حدّث الصفحة ثم أعد إرسال الطلب." },
          409,
          origin,
        );
      }
      if (type !== "permission" || body.startAt === undefined || body.endAt === undefined) {
        return json(
          { error: "الفترة الزمنية متاحة لطلبات الاستئذان ويجب تحديد بدايتها ونهايتها." },
          400,
          origin,
        );
      }
      startAt = instantValue(body.startAt);
      endAt = instantValue(body.endAt);
      if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) {
        return json(
          { error: "وقت بداية الإذن أو نهايته غير صالح." },
          400,
          origin,
        );
      }
    }
    const fallback = today(timezone);
    const startDate = startAt
      ? dateInTimeZone(startAt, timezone)
      : dateValue(body.startDate) || fallback;
    const endDate = endAt
      ? dateInTimeZone(new Date(Date.parse(endAt) - 1).toISOString(), timezone)
      : dateValue(body.endDate) || startDate;
    if (endDate < startDate)
      return json(
        { error: "تاريخ النهاية يجب أن يكون بعد أو مساويًا لتاريخ البداية" },
        400,
        origin,
      );
    const requestedEmployeeId = String(body.employeeId || "").trim();
    const employeeId = actor.role === "staff" ? actor.id : requestedEmployeeId;
    if (!employeeId) return json({ error: "الموظف مطلوب" }, 400, origin);
    const employee = await env.DB.prepare(
      "SELECT id,job_number AS jobNumber,name FROM employees WHERE id=? AND status='active' LIMIT 1",
    )
      .bind(employeeId)
      .first<{ id: string; jobNumber: string; name: string }>();
    if (!employee) return json({ error: "الموظف غير موجود" }, 404, origin);
    if (
      actor.role !== "staff" &&
      !(await adminCanAccessEmployee(env.DB, actor, employee.id))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const requestId = uid();
    const createdAt = now();
    const reason = String(body.reason || "").trim();
    const createdByManager = actor.role !== "staff";
    const initialStatus = createdByManager ? "approved" : "pending";
    const insertStatements = [
      env.DB.prepare(
        "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES(?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        requestId,
        employee.id,
        employee.name,
        employee.jobNumber,
        type,
        reason,
        initialStatus,
        createdAt,
        startDate,
        endDate,
      ),
    ];
    if (startAt && endAt) {
      insertStatements.push(
        env.DB.prepare(
          "INSERT INTO request_time_intervals(id,request_id,employee_id,start_at,end_at,timezone,created_at) VALUES(?,?,?,?,?,?,?)",
        ).bind(
          uid(),
          requestId,
          employee.id,
          startAt,
          endAt,
          timezone,
          createdAt,
        ),
      );
    }
    if (createdByManager) {
      insertStatements.push(
        env.DB.prepare(
          "INSERT INTO request_review_audit(id,request_id,decision,reviewer_id,reviewed_at) VALUES(?,?,?,?,?)",
        ).bind(uid(), requestId, "approved", actor.id, createdAt),
      );
    }
    insertStatements.push(
      env.DB.prepare(
        "INSERT INTO request_review_audit_context(id,request_id,previous_status,next_status,reason,actor_id,actor_role,created_at) VALUES(?,?,NULL,?,?,?,?,?)",
      ).bind(uid(), requestId, initialStatus, reason.slice(0, 500), actor.id, actor.role, createdAt),
    );
    await env.DB.batch(insertStatements);
    if (createdByManager) {
      await refreshEmployeeDailyStatus(env, employee.id, timezone);
      await refreshEmployeeReportFacts(env, employee.id, startDate, endDate);
      let notificationWarning: string | null = null;
      try {
        await notify(
          env,
          employee.id,
          "employee",
          "request_decision",
          type === "leave" ? "تم تسجيل إجازة" : "تم تسجيل استئذان",
          `${typeLabel(type)} من ${startDate} إلى ${endDate}.`,
          "success",
          "/employee/notifications",
          `request-created:${requestId}`,
        );
      } catch (error) {
        notificationWarning = "notification-failed";
        console.warn("Request was saved, but its employee notification could not be created.", {
          requestId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
      return json(
        {
          ok: true,
          id: requestId,
          status: initialStatus,
          startDate,
          endDate,
          ...(notificationWarning
            ? { notificationWarning: "تعذر إنشاء إشعار الموظف بعد حفظ الطلب." }
            : {}),
        },
        201,
        origin,
      );
    }
    const recipients = await getRequestNotificationRecipientRoles(
      env.DB,
      employee.id,
    );
    if (!recipients.length)
      return json(
        {
          ok: true,
          id: requestId,
          status: "pending",
          notification: "queued",
          startDate,
          endDate,
        },
        201,
        origin,
      );
    try {
      for (const recipient of recipients)
        await notify(
          env,
          recipient.id,
          recipient.role,
          "correction_request",
          "طلب موظف جديد",
          `${employee.name} أرسل طلب ${typeLabel(type)} من ${startDate} إلى ${endDate}.`,
          "info",
          "/manager/requests",
          `request-created:${requestId}`,
        );
      await notify(
        env,
        employee.id,
        "employee",
        "correction_request",
        "تم استلام طلبك",
        "تم إرسال طلبك إلى الإدارة للمراجعة.",
        "info",
        "/employee/notifications",
        `request-created:${requestId}`,
      );
    } catch {
      return json(
        {
          ok: true,
          id: requestId,
          status: "pending",
          notification: "pending",
          startDate,
          endDate,
        },
        201,
        origin,
      );
    }
    return json(
      { ok: true, id: requestId, status: "pending", startDate, endDate },
      201,
      origin,
    );
  }
  if (requestMatch && method === "PATCH") {
    if (!actor || !["owner", "manager"].includes(actor.role))
      return json({ error: "غير مصرح" }, 403, origin);
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const status = String(body.status || "");
    if (status !== "approved" && status !== "rejected")
      return json({ error: "حالة غير صحيحة" }, 400, origin);
    const row = await env.DB.prepare(
      "SELECT employee_id AS employeeId,start_date AS startDate,end_date AS endDate FROM requests WHERE id=? AND status='pending' LIMIT 1",
    )
      .bind(requestMatch[1])
      .first<{
        employeeId: string;
        startDate: string | null;
        endDate: string | null;
      }>();
    if (!row?.employeeId)
      return json({ error: "الطلب غير موجود أو تمت مراجعته" }, 409, origin);
    if (!(await adminCanAccessEmployee(env.DB, actor, row.employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const reviewed = await transitionPendingRequest(
      env.DB,
      requestMatch[1],
      status,
      actor.id,
      now(),
      actor.role,
      String(body.reason || "").trim(),
    );
    if (!reviewed) {
      return json(
        { error: "تمت مراجعة الطلب بواسطة مستخدم آخر" },
        409,
        origin,
      );
    }
    await refreshEmployeeDailyStatus(env, row.employeeId, timezone);
    await refreshEmployeeReportFacts(
      env,
      row.employeeId,
      row.startDate || today(timezone),
      row.endDate || row.startDate || today(timezone),
    );
    let notificationWarning: string | null = null;
    try {
      await notify(
        env,
        row.employeeId,
        "employee",
        "request_decision",
        status === "approved" ? "تمت الموافقة على طلبك" : "تم رفض طلبك",
        status === "approved"
          ? "تمت الموافقة على طلبك من قبل الإدارة."
          : "تم رفض طلبك من قبل الإدارة.",
        status === "approved" ? "success" : "warning",
        "/employee/notifications",
        `request-decision:${requestMatch[1]}:${status}`,
      );
    } catch {
      notificationWarning = "notification-failed";
    }
    return json(
      {
        ok: true,
        status,
        ...(notificationWarning
          ? {
              notificationWarning:
                "تم حفظ قرار المراجعة، لكن تعذر إنشاء إشعار الموظف.",
            }
          : {}),
      },
      200,
      origin,
    );
  }
  if (confirmMatch && method === "POST") {
    if (!actor || actor.role !== "staff")
      return json({ error: "غير مصرح" }, 403, origin);
    const requestRow = await env.DB.prepare(
      "SELECT start_date AS startDate,end_date AS endDate FROM requests WHERE id=? AND employee_id=? AND status='approved' LIMIT 1",
    )
      .bind(confirmMatch[1], actor.id)
      .first<{ startDate: string | null; endDate: string | null }>();
    if (!requestRow)
      return json({ error: "لا يمكن التأكيد قبل موافقة المدير" }, 403, origin);
    const confirmedAt = now();
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE requests SET status='confirmed' WHERE id=? AND employee_id=? AND status='approved'",
      ).bind(confirmMatch[1], actor.id),
      env.DB.prepare(
        `INSERT INTO request_review_audit_context
          (id,request_id,previous_status,next_status,reason,actor_id,actor_role,created_at)
         SELECT ?,?,'approved','confirmed','',?,'staff',? WHERE changes()=1`,
      ).bind(uid(), confirmMatch[1], actor.id, confirmedAt),
    ]);
    if (!Number(results[0]?.meta.changes || 0))
      return json({ error: "لا يمكن التأكيد قبل موافقة المدير" }, 403, origin);
    await refreshEmployeeReportFacts(
      env,
      actor.id,
      requestRow.startDate || today(timezone),
      requestRow.endDate || requestRow.startDate || today(timezone),
    );
    return json({ ok: true, status: "confirmed" }, 200, origin);
  }
  return null;
}
