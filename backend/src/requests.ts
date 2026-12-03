import { sendUserPush } from "./push";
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
 * Atomically reviews a pending request.
 *
 * The status predicate is part of the UPDATE, not merely a preceding SELECT,
 * so concurrent reviewers cannot both successfully transition the same row.
 */
export async function transitionPendingRequest(
  db: D1Database,
  requestId: string,
  status: "approved" | "rejected",
  reviewerId: string,
  reviewedAt: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE requests SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'",
    )
    .bind(status, reviewedAt, reviewerId, requestId)
    .run();

  return Number(result.meta.changes || 0) === 1;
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
  // Scoped administrators must never fall back to global access when scope
  // columns are absent, incomplete, or the target employee is unknown.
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
/**
 * Returns only administrators who are authorized to see the employee's request.
 * Owners retain global visibility; scoped managers are checked against the
 * employee's organization, branch, and department before any notification
 * containing employee or request details is created.
 */
export async function getRequestNotificationRecipients(
  db: D1Database,
  employeeId: string,
): Promise<string[]> {
  const administrators = await db
    .prepare(
      "SELECT id, role FROM admin_accounts WHERE active = 1 AND role IN ('owner','manager') ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END",
    )
    .all<{ id: string; role: string }>();

  const eligible = await Promise.all(
    (administrators.results || []).map(async (administrator) => {
      const id = String(administrator.id || "").trim();
      if (!id) return null;
      const actor: Actor = { id, role: administrator.role };
      return (await adminCanAccessEmployee(db, actor, employeeId)) ? id : null;
    }),
  );

  return eligible.filter((id): id is string => id !== null);
}

async function notify(
  env: Env,
  recipientId: string,
  title: string,
  body: string,
  type: "info" | "success" | "warning",
  url = "/manager/requests",
) {
  const id = String(recipientId || "").trim();
  if (!id) throw new Error("NOTIFICATION_RECIPIENT_REQUIRED");
  const createdAt = now();
  await env.DB.prepare(
    "INSERT INTO notifications(id,recipient_id,title,body,severity,type,created_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(uid(), id, title, body, type, type, createdAt)
    .run();
  const subscriptions = await env.DB.prepare(
    "SELECT id,endpoint,p256dh,auth FROM push_subscriptions WHERE user_id=?",
  )
    .bind(id)
    .all<{ id: string; endpoint: string; p256dh: string; auth: string }>();
  for (const subscription of subscriptions.results || []) {
    try {
      const result = await sendUserPush(
        env,
        {
          endpoint: String(subscription.endpoint),
          keys: {
            p256dh: String(subscription.p256dh),
            auth: String(subscription.auth),
          },
        },
        { title, body, url, type, tag: `hadir-request-${type}` },
      );
      if (result.status === 404 || result.status === 410)
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id=?")
          .bind(subscription.id)
          .run()
          .catch(() => undefined);
    } catch {}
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
    const rows =
      actor.role === "staff"
        ? await env.DB.prepare(
            "SELECT id,employee_id AS employeeId,employee_name AS employeeName,job_number AS jobNumber,type,reason,status,created_at AS createdAt,start_date AS startDate,end_date AS endDate FROM requests WHERE employee_id=? ORDER BY created_at DESC LIMIT 200",
          )
            .bind(actor.id)
            .all<RequestRow>()
        : await env.DB.prepare(
            "SELECT id,employee_id AS employeeId,employee_name AS employeeName,job_number AS jobNumber,type,reason,status,created_at AS createdAt,start_date AS startDate,end_date AS endDate FROM requests ORDER BY created_at DESC LIMIT 500",
          ).all<RequestRow>();
    const visible =
      actor.role === "staff"
        ? rows.results || []
        : (
            await Promise.all(
              (rows.results || []).map(async (row) =>
                (await adminCanAccessEmployee(env.DB, actor, row.employeeId))
                  ? row
                  : null,
              ),
            )
          ).filter((row): row is RequestRow => row !== null);
    return json(visible, 200, origin);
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
    const fallback = today(timezone);
    const startDate = dateValue(body.startDate) || fallback;
    const endDate = dateValue(body.endDate) || startDate;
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
    await env.DB.prepare(
      "INSERT INTO requests(id,employee_id,employee_name,job_number,type,reason,status,created_at,start_date,end_date) VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
      .bind(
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
      )
      .run();
    if (createdByManager) {
      await refreshEmployeeDailyStatus(env, employee.id, timezone);
      await refreshEmployeeReportFacts(env, employee.id, startDate, endDate);
      try {
        await notify(
          env,
          employee.id,
          type === "leave" ? "تم تسجيل إجازة" : "تم تسجيل استئذان",
          `${typeLabel(type)} من ${startDate} إلى ${endDate}.`,
          "success",
          "/employee/notifications",
        );
      } catch {}
      return json(
        { ok: true, id: requestId, status: initialStatus, startDate, endDate },
        201,
        origin,
      );
    }
    const recipients = await getRequestNotificationRecipients(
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
      for (const recipientId of recipients)
        await notify(
          env,
          recipientId,
          "طلب موظف جديد",
          `${employee.name} أرسل طلب ${typeLabel(type)} من ${startDate} إلى ${endDate}.`,
          "info",
          "/manager/requests",
        );
    } catch (error) {
      return json(
        {
          ok: true,
          id: requestId,
          status: "pending",
          notification: "pending",
          detail: error instanceof Error ? error.message : String(error),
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
    );
    if (!reviewed) {
      return json(
        { error: "تمت مراجعة الطلب بواسطة مستخدم آخر" },
        409,
        origin,
      );
    }
    if (status === "approved" || status === "rejected") {
      await refreshEmployeeDailyStatus(env, row.employeeId, timezone);
      await refreshEmployeeReportFacts(
        env,
        row.employeeId,
        row.startDate || today(timezone),
        row.endDate || row.startDate || today(timezone),
      );
    }
    try {
      await notify(
        env,
        row.employeeId,
        status === "approved" ? "تمت الموافقة على طلبك" : "تم رفض طلبك",
        status === "approved"
          ? "تمت الموافقة على طلبك من قبل الإدارة."
          : "تم رفض طلبك من قبل الإدارة.",
        status === "approved" ? "success" : "warning",
        "/employee/notifications",
      );
    } catch (error) {
      await env.DB.prepare(
        "UPDATE requests SET status='pending', reviewed_at=NULL, reviewed_by=NULL WHERE id=? AND status=?",
      )
        .bind(requestMatch[1], status)
        .run()
        .catch(() => undefined);
      await refreshEmployeeDailyStatus(env, row.employeeId, timezone);
      await refreshEmployeeReportFacts(
        env,
        row.employeeId,
        row.startDate || today(timezone),
        row.endDate || row.startDate || today(timezone),
      );
      return json(
        {
          error: "تمت إعادة الطلب إلى قيد المراجعة لأن إشعار الموظف لم يُنشأ",
          detail: error instanceof Error ? error.message : String(error),
        },
        500,
        origin,
      );
    }
    return json({ ok: true, status }, 200, origin);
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
    const result = await env.DB.prepare(
      "UPDATE requests SET status='confirmed' WHERE id=? AND employee_id=? AND status='approved'",
    )
      .bind(confirmMatch[1], actor.id)
      .run();
    if (!result.meta.changes)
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
