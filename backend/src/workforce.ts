import { requestWithBodyLimit } from "./request-body-limit.js";
import { enqueueNotification, retryNotificationDeadLetter } from "./notification-outbox";
import { submitAttendanceThroughCentralEngine } from "./attendance-engine-central";
import { resetSystemData } from "./test-data-reset";
import { administratorCanAccessEmployee } from "./organizational-scope";
import { createDiagnosticEvent, normalizeRequestId, resetErrorCode, safeErrorSummary } from "./diagnostics";

type Env = {
  DB: D1Database;
  REALTIME?: DurableObjectNamespace;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};
type Actor = { id: string; role: string; name?: string };
const J = (x: unknown, s = 200, requestId?: string) =>
  new Response(JSON.stringify(x), {
    status: s,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(requestId ? { "x-request-id": requestId } : {}),
    },
  });
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const encoder = new TextEncoder();
const ITER = 100000;
const manage = (a: Actor | null) =>
  !!a && ["owner", "manager", "supervisor"].includes(a.role);
const admin = (a: Actor | null) => !!a && ["owner", "manager"].includes(a.role);
function b64(data: ArrayBuffer | Uint8Array) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function ub64(v: string) {
  const p =
    v.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((v.length + 3) % 4);
  const s = atob(p);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" },
    key,
    256,
  );
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(bits)}`;
}
async function verifyPassword(password: string, stored: string) {
  try {
    const [k, it, salt, hash] = String(stored || "").split("$");
    if (k !== "pbkdf2" || Number(it) !== ITER || !salt || !hash) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: ub64(salt), iterations: ITER, hash: "SHA-256" },
      key,
      256,
    );
    return b64(bits) === hash;
  } catch {
    return false;
  }
}
async function notify(
  env: Env,
  recipientId: string,
  title: string,
  body: string,
  eventKey: string,
  severity = "info",
  type = "system",
) {
  const url =
    type === "device-rebind"
      ? "/manager/requests"
      : type === "violation"
        ? "/manager/audit"
        : "/manager/requests";
  await enqueueNotification(
    env.DB,
    recipientId,
    { title, body, url, type, tag: `hadir-${type}` },
    eventKey,
    severity,
  );
}
async function rows(db: D1Database, sql: string, ...b: any[]) {
  return (
    (
      await db
        .prepare(sql)
        .bind(...b)
        .all()
    ).results || []
  );
}

function readLivePagination(url: URL) {
  const page = Number(url.searchParams.get("page") || 1);
  const pageSize = Number(url.searchParams.get("pageSize") || 20);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  )
    return null;
  const offset = (page - 1) * pageSize;
  if (!Number.isSafeInteger(offset)) return null;
  return { page, pageSize, offset };
}

export async function handleWorkforce(
  req: Request,
  env: Env,
  actor: Actor | null,
  pathname: string,
) {
  const u = new URL(req.url);
  const method = req.method;

  if (pathname === "/api/notifications/outbox/summary" && method === "GET") {
    if (actor?.role !== "owner") return J({ error: "غير مصرح" }, 403);
    return J(await rows(
      env.DB,
      "SELECT status,COUNT(*) AS count FROM notification_outbox GROUP BY status ORDER BY status",
    ));
  }
  if (pathname === "/api/notifications/outbox/dead-letters" && method === "GET") {
    if (actor?.role !== "owner") return J({ error: "غير مصرح" }, 403);
    return J(await rows(
      env.DB,
      "SELECT id,notification_id AS notificationId,subscription_id AS subscriptionId,attempts,last_error AS lastError,created_at AS createdAt,dead_lettered_at AS deadLetteredAt FROM notification_outbox WHERE status='dead_letter' ORDER BY dead_lettered_at DESC LIMIT 100",
    ));
  }
  const deadLetterRetry = pathname.match(/^\/api\/notifications\/outbox\/dead-letters\/([^/]+)\/retry$/);
  if (deadLetterRetry && method === "POST") {
    if (actor?.role !== "owner") return J({ error: "غير مصرح" }, 403);
    const retried = await retryNotificationDeadLetter(
      env.DB,
      decodeURIComponent(deadLetterRetry[1]),
    );
    return J({ ok: retried }, retried ? 200 : 404);
  }
  if (pathname === "/api/workforce/live" && method === "POST" && !actor) {
    const boundedRequest = await requestWithBodyLimit(req, 16 * 1024);
    if (!boundedRequest)
      return J({ error: "حجم طلب إعادة ربط الجهاز يتجاوز الحد المسموح" }, 413);
    const b = (await boundedRequest.json().catch(() => ({}))) as any;
    const action = String(b.action || "");
    if (action !== "device-rebind-request")
      return J({ error: "غير مصرح" }, 401);
    const job = String(b.jobNumber || "").trim(),
      password = String(b.password || "");
    if (!job || !password)
      return J({ error: "الرقم الوظيفي ورمز الدخول مطلوبان" }, 400);
    const employee = await env.DB.prepare(
      "SELECT id,job_number AS jobNumber,name,pin_hash AS pinHash,device_id AS deviceId FROM employees WHERE job_number=? AND status='active' LIMIT 1",
    )
      .bind(job)
      .first<any>();
    if (!employee || !(await verifyPassword(password, employee.pinHash)))
      return J({ error: "بيانات الموظف غير صحيحة" }, 401);
    if (!employee.deviceId)
      return J({ error: "هذا الحساب لا يحتوي على جهاز مرتبط" }, 409);
    const pending = await env.DB.prepare(
      "SELECT id FROM device_rebind_requests WHERE employee_id=? AND status='pending' LIMIT 1",
    )
      .bind(employee.id)
      .first();
    if (pending)
      return J({
        ok: true,
        pending: true,
        message: "يوجد طلب إعادة ربط قيد المراجعة بالفعل",
      });
    const requestId = id();
    await env.DB.prepare(
      "INSERT INTO device_rebind_requests(id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        requestId,
        employee.id,
        employee.jobNumber,
        employee.name,
        String(b.deviceLabel || "الهاتف الجديد"),
        String(b.deviceId || ""),
        String(b.reason || "يريد الموظف إعادة ربط حسابه بهاتف جديد"),
        "pending",
        now(),
      )
      .run();
    const managers = await rows(
      env.DB,
      "SELECT id FROM admin_accounts WHERE role IN ('owner','manager','supervisor') AND active=1",
    );
    for (const m of managers as any[])
      await notify(
        env,
        m.id,
        "طلب إعادة ربط هاتف",
        `الموظف ${employee.name} (${employee.jobNumber}) يريد إعادة ربط حسابه بهاتف جديد.`,
        `device-rebind-request:${requestId}`,
        "warning",
        "device-rebind",
      );
    return J(
      {
        ok: true,
        pending: true,
        requestId,
        message:
          "تم إرسال طلب إعادة ربط الهاتف، راجع الإدارة أو تواصل مع الإداريين",
      },
      201,
    );
  }
  if (
    pathname === "/api/workforce/live" &&
    method === "PATCH" &&
    actor?.role === "staff"
  ) {
    const boundedRequest = await requestWithBodyLimit(req, 160 * 1024);
    if (!boundedRequest)
      return J({ error: "حجم الطلب يتجاوز الحد المسموح للصورة" }, 413);
    const b = (await boundedRequest.json().catch(() => ({}))) as any;
    const sets: string[] = [];
    const values: any[] = [];
    if (typeof b.password === "string" && b.password.length >= 4) {
      sets.push("pin_hash=?");
      values.push(await hashPassword(b.password));
    }
    if (typeof b.avatar === "string") {
      if (!b.avatar.startsWith("data:image/"))
        return J({ error: "صيغة الصورة غير صحيحة" }, 400);
      const comma = b.avatar.indexOf(",");
      const raw = comma >= 0 ? b.avatar.slice(comma + 1) : "";
      const bytes = Math.floor((raw.length * 3) / 4);
      if (bytes > 100 * 1024)
        return J(
          { error: "حجم الصورة بعد الضغط يجب ألا يتجاوز 100 كيلوبايت" },
          413,
        );
      sets.push("avatar=?");
      values.push(b.avatar);
    }
    if (!sets.length) return J({ error: "لا توجد تغييرات" }, 400);
    values.push(actor.id);
    await env.DB.prepare(`UPDATE employees SET ${sets.join(",")} WHERE id=?`)
      .bind(...values)
      .run();
    const employee = await env.DB.prepare(
      "SELECT * FROM employees WHERE id=? LIMIT 1",
    )
      .bind(actor.id)
      .first<any>();
    return J(
      {
        ok: true,
        employee: {
          id: employee.id,
          jobNumber: employee.job_number,
          name: employee.name,
          avatar: employee.avatar || null,
        },
      },
      200,
    );
  }
  if (!actor) return J({ error: "غير مصرح" }, 401);
  if (pathname === "/api/workforce/live" && method === "GET") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    const pagination = readLivePagination(u);
    if (!pagination) return J({ error: "قيم pagination غير صحيحة" }, 400);
    const employeeScopePredicate = `(?='owner' OR EXISTS (
      SELECT 1
        FROM admin_accounts a
       WHERE a.id=?
         AND a.active=1
         AND a.organization_id=e.organization_id
         AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
         AND (a.department_id IS NULL OR a.department_id=e.department_id)
    ))`;
    const scopeBindings = [actor.role, actor.id];
    const [
      employees,
      notifications,
      violations,
      leaveRequests,
      tasks,
      performance,
      payroll,
      anomalies,
      insights,
      escapes,
      employeeTotals,
      checkedAttendance,
    ] = await Promise.all([
      rows(
        env.DB,
        `SELECT e.id,e.job_number AS jobNumber,e.name,e.status,e.role,
                e.work_start_time AS workStartTime,e.work_end_time AS workEndTime,
                e.schedule_type AS scheduleType,e.is_vip AS isVip,
                e.auto_check_in AS autoCheckIn,e.auto_check_out AS autoCheckOut,e.avatar
           FROM employees e
          WHERE ${employeeScopePredicate}
          ORDER BY e.name,e.id
          LIMIT ? OFFSET ?`,
        ...scopeBindings,
        pagination.pageSize,
        pagination.offset,
      ),
      rows(
        env.DB,
        "SELECT id,title,body,severity,type,read_at AS readAt,created_at AS createdAt FROM notifications WHERE recipient_id=? ORDER BY created_at DESC LIMIT 50",
        actor.id,
      ),
      rows(
        env.DB,
        `SELECT v.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM violations v
           LEFT JOIN employees e ON e.id=v.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY v.occurred_at DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      rows(
        env.DB,
        `SELECT l.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM leave_requests l
           LEFT JOIN employees e ON e.id=l.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY l.created_at DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      rows(
        env.DB,
        `SELECT t.*,e.name AS assigneeName
           FROM tasks t
           LEFT JOIN employees e ON e.id=t.assignee_id
          WHERE (${employeeScopePredicate}
             OR (t.assignee_id IS NULL AND t.created_by=?))
          ORDER BY t.due_at IS NULL,t.due_at ASC
          LIMIT 100`,
        ...scopeBindings,
        actor.id,
      ),
      rows(
        env.DB,
        `SELECT p.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM performance_reviews p
           LEFT JOIN employees e ON e.id=p.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY p.period_end DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      rows(
        env.DB,
        `SELECT p.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM payroll_entries p
           LEFT JOIN employees e ON e.id=p.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY p.period_end DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      rows(
        env.DB,
        `SELECT a.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM anomaly_events a
           LEFT JOIN employees e ON e.id=a.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY a.detected_at DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      rows(
        env.DB,
        `SELECT i.*
           FROM ai_insights i
          WHERE (?='owner'
             OR (i.scope='employee' AND EXISTS (
               SELECT 1 FROM employees e
                WHERE e.id=i.scope_id AND ${employeeScopePredicate}
             ))
             OR (i.scope='department' AND i.scope_id=(
               SELECT department_id FROM admin_accounts WHERE id=? AND active=1
             ))
             OR (i.scope='branch' AND i.scope_id=(
               SELECT branch_id FROM admin_accounts WHERE id=? AND active=1
             ))
             OR (i.scope IN ('organization','dashboard') AND i.scope_id=(
               SELECT organization_id FROM admin_accounts WHERE id=? AND active=1
             )))
          ORDER BY i.created_at DESC
          LIMIT 50`,
        actor.role,
        ...scopeBindings,
        actor.id,
        actor.id,
        actor.id,
      ),
      rows(
        env.DB,
        `SELECT x.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM escape_events x
           LEFT JOIN employees e ON e.id=x.employee_id
          WHERE ${employeeScopePredicate}
          ORDER BY x.timestamp DESC
          LIMIT 100`,
        ...scopeBindings,
      ),
      env.DB.prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN e.status='active' THEN 1 ELSE 0 END) AS active
           FROM employees e
          WHERE ${employeeScopePredicate}`,
      )
        .bind(...scopeBindings)
        .first<any>(),
      env.DB.prepare(
        `SELECT type,COUNT(*) AS count
           FROM (
             SELECT a.employee_id,a.type,
                    ROW_NUMBER() OVER (PARTITION BY a.employee_id ORDER BY a.timestamp DESC) AS rowNumber
               FROM attendance a
               INNER JOIN employees e ON e.id=a.employee_id
              WHERE a.timestamp>=datetime('now','-1 day')
                AND ${employeeScopePredicate}
           )
          WHERE rowNumber=1
          GROUP BY type`,
      )
        .bind(...scopeBindings)
        .all(),
    ]);
    const totals = employeeTotals || { total: 0, active: 0 };
    const attendanceCounts = new Map(
      ((checkedAttendance?.results || []) as any[]).map((x) => [
        String(x.type),
        Number(x.count || 0),
      ]),
    );
    const total = Number(totals.total || 0);
    return J({
      generatedAt: now(),
      summary: {
        total,
        active: Number(totals.active || 0),
        checkedIn: attendanceCounts.get("check-in") || 0,
        checkedOut: attendanceCounts.get("check-out") || 0,
      },
      employees,
      pagination: {
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pagination.pageSize),
      },
      notifications,
      violations,
      leaveRequests,
      tasks,
      performance,
      payroll,
      anomalies,
      insights,
      escapes,
    });
  }
  /* WORKFORCE_OWNER_CONTROLS_PATCH_V1 */
  if (
    pathname === "/api/workforce/live" &&
    method === "PATCH" &&
    actor?.role === "owner"
  ) {
    const b = (await req.json().catch(() => ({}))) as any;
    const employeeId = String(b.employeeId || "").trim();
    if (!employeeId) return J({ error: "رقم الموظف مطلوب" }, 400);
    const employee = await env.DB.prepare(
      "SELECT id,status FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<any>();
    if (!employee) return J({ error: "الموظف غير موجود" }, 404);
    const sets: string[] = [];
    const values: any[] = [];
    for (const key of ["isVip", "autoCheckIn", "autoCheckOut"] as const) {
      if (typeof b[key] === "boolean") {
        sets.push(
          key === "isVip"
            ? "is_vip=?"
            : key === "autoCheckIn"
              ? "auto_check_in=?"
              : "auto_check_out=?",
        );
        values.push(b[key] ? 1 : 0);
      }
    }
    if (!sets.length) return J({ error: "لا توجد تغييرات" }, 400);
    values.push(employeeId);
    await env.DB.prepare(`UPDATE employees SET ${sets.join(",")} WHERE id=?`)
      .bind(...values)
      .run();
    const updated = await env.DB.prepare(
      "SELECT id,job_number AS jobNumber,name,status,is_vip AS isVip,auto_check_in AS autoCheckIn,auto_check_out AS autoCheckOut FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<any>();
    await env.DB.prepare(
      "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        id(),
        employeeId,
        updated?.jobNumber || "",
        actor.name || "المالك",
        "workforce-controls",
        "success",
        "تحديث إعدادات Workforce من بطاقة الموظف",
        now(),
        "OWNER_PANEL",
        "unknown",
      )
      .run()
      .catch(() => undefined);
    return J({ ok: true, employee: updated });
  }
  if (
    pathname === "/api/workforce/live" &&
    method === "POST" &&
    actor?.role === "owner"
  ) {
    const b = (await req.json().catch(() => ({}))) as any;
    const employeeId = String(b.employeeId || "").trim();
    const type =
      b.type === "check-in" || b.type === "check-out" ? b.type : null;
    if (!employeeId || !type)
      return J({ error: "بيانات الإجراء غير صحيحة" }, 400);
    const employee = await env.DB.prepare(
      "SELECT id,status FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<any>();
    if (!employee || employee.status !== "active")
      return J({ error: "الموظف غير موجود أو موقوف" }, 404);
    const reason =
      type === "check-in"
        ? "تحضير مباشر من بطاقة الموظف"
        : "انصراف مباشر من بطاقة الموظف";
    const result = await submitAttendanceThroughCentralEngine(
      env,
      employeeId,
      type,
      `CENTRAL_WORKFORCE:${actor.id}`,
      reason,
    );
    if (result.error) return J({ error: result.error }, 409);
    if (!result.response)
      return J({ error: "تعذر الوصول إلى محرك الحضور المركزي" }, 500);
    const payload = await result.response.json().catch(() => ({}));
    return J(payload, result.response.status);
  }
  if (pathname === "/api/notifications" && method === "GET")
    return J(
      await rows(
        env.DB,
        "SELECT id,recipient_id AS recipientId,recipient_id AS userId,title,body,severity,type,read_at AS readAt,created_at AS createdAt FROM notifications WHERE recipient_id=? ORDER BY created_at DESC LIMIT 100",
        actor.id,
      ),
    );
  if (pathname === "/api/notifications/read" && method === "POST") {
    const b = (await req.json().catch(() => ({}))) as { id?: unknown };
    if (b.id)
      await env.DB.prepare(
        "UPDATE notifications SET read_at=? WHERE id=? AND recipient_id=?",
      )
        .bind(now(), String(b.id), actor.id)
        .run();
    else
      await env.DB.prepare(
        "UPDATE notifications SET read_at=? WHERE recipient_id=? AND read_at IS NULL",
      )
        .bind(now(), actor.id)
        .run();
    return J({ ok: true });
  }
  if (pathname === "/api/device-rebind-requests" && method === "GET") {
    if (!admin(actor)) return J({ error: "غير مصرح" }, 403);
    return J(
      await rows(
        env.DB,
        `SELECT r.*
           FROM device_rebind_requests r
           LEFT JOIN employees e ON e.id=r.employee_id
          WHERE r.status='pending'
            AND (?='owner' OR EXISTS (
              SELECT 1
                FROM admin_accounts a
               WHERE a.id=?
                 AND a.active=1
                 AND a.organization_id=e.organization_id
                 AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
                 AND (a.department_id IS NULL OR a.department_id=e.department_id)
            ))
          ORDER BY r.created_at DESC
          LIMIT 100`,
        actor.role,
        actor.id,
      ),
    );
  }
  if (pathname === "/api/device-rebind-requests" && method === "PATCH") {
    if (!admin(actor)) return J({ error: "غير مصرح" }, 403);
    const b = (await req.json().catch(() => ({}))) as any;
    const requestId = String(b.id || ""),
      status = String(b.status || "");
    if (!requestId || !["approved", "rejected"].includes(status))
      return J({ error: "بيانات الطلب غير صحيحة" }, 400);
    const r = await env.DB.prepare(
      "SELECT * FROM device_rebind_requests WHERE id=? AND status='pending' LIMIT 1",
    )
      .bind(requestId)
      .first<any>();
    if (!r) return J({ error: "الطلب غير موجود أو تمت معالجته" }, 404);
    if (
      !(await administratorCanAccessEmployee(
        env.DB,
        actor,
        String(r.employee_id),
      ))
    )
      return J({ error: "الموظف خارج نطاقك الإداري" }, 403);
    const approvedDeviceId = String(r.device_id || "").trim();
    if (
      status === "approved" &&
      (approvedDeviceId.length < 8 || approvedDeviceId.length > 200)
    )
      return J(
        { error: "لا يمكن اعتماد الطلب لأن هوية الهاتف الجديد غير صالحة." },
        409,
      );
    const resolvedAt = now();
    const resolution = await env.DB.batch([
      env.DB.prepare(
        `UPDATE device_rebind_requests
            SET status=?,resolved_at=?,resolved_by=?
          WHERE id=?
            AND status='pending'
            AND (
              ?='owner' OR EXISTS (
                SELECT 1
                  FROM employees e
                 WHERE e.id=?
                   AND EXISTS (
                     SELECT 1
                       FROM admin_accounts a
                      WHERE a.id=?
                        AND a.active=1
                        AND a.organization_id=e.organization_id
                        AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
                        AND (a.department_id IS NULL OR a.department_id=e.department_id)
                   )
              )
            )`,
      ).bind(status, resolvedAt, actor.id, requestId, actor.role, r.employee_id, actor.id),
      env.DB.prepare(
        "UPDATE employees SET device_id=NULL, device_label=NULL, device_fingerprint=NULL, device_bound_at=NULL, device_last_seen_at=NULL, device_binding_reset_at=? WHERE id=? AND EXISTS (SELECT 1 FROM device_rebind_requests WHERE id=? AND status='approved' AND resolved_by=? AND resolved_at=?)",
      ).bind(resolvedAt, r.employee_id, requestId, actor.id, resolvedAt),
      env.DB.prepare(
        `INSERT INTO device_rebind_authorizations(
           employee_id,device_id,approved_at
         )
         SELECT ?,?,?
         WHERE EXISTS (
           SELECT 1 FROM device_rebind_requests
           WHERE id=? AND status='approved' AND resolved_by=? AND resolved_at=?
         )
         AND EXISTS (
           SELECT 1 FROM employees WHERE id=?
         )
         ON CONFLICT(employee_id) DO UPDATE SET
           device_id=excluded.device_id,
           approved_at=excluded.approved_at`,
      ).bind(
        r.employee_id,
        approvedDeviceId,
        resolvedAt,
        requestId,
        actor.id,
        resolvedAt,
        r.employee_id,
      ),
      env.DB.prepare(
        "DELETE FROM employee_passkeys WHERE employee_id=? AND EXISTS (SELECT 1 FROM device_rebind_requests WHERE id=? AND status='approved' AND resolved_by=? AND resolved_at=?)",
      ).bind(r.employee_id, requestId, actor.id, resolvedAt),
      env.DB.prepare(
        "DELETE FROM webauthn_challenges WHERE employee_id=? AND EXISTS (SELECT 1 FROM device_rebind_requests WHERE id=? AND status='approved' AND resolved_by=? AND resolved_at=?)",
      ).bind(r.employee_id, requestId, actor.id, resolvedAt),
      env.DB.prepare(
        "DELETE FROM auth_sessions WHERE user_id=? AND user_type='employee' AND EXISTS (SELECT 1 FROM device_rebind_requests WHERE id=? AND status='approved' AND resolved_by=? AND resolved_at=?)",
      ).bind(r.employee_id, requestId, actor.id, resolvedAt),
    ]);
    const requestChanges = Number(resolution[0]?.meta?.changes ?? 0);
    if (requestChanges !== 1)
      return J({ error: "تمت معالجة الطلب من مسؤول آخر؛ حدّث القائمة." }, 409);
    await notify(
      env,
      r.employee_id,
      status === "approved"
        ? "تمت الموافقة على إعادة ربط الهاتف"
        : "تم رفض طلب إعادة ربط الهاتف",
      status === "approved"
        ? "يمكنك الآن تسجيل الدخول من هاتفك الجديد."
        : "لم تتم الموافقة على طلب إعادة الربط.",
      `device-rebind-decision:${requestId}:${status}`,
      status === "approved" ? "success" : "warning",
      "device-rebind",
    );
    return J({ ok: true });
  }
  if (pathname === "/api/violations" && method === "GET") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    return J(
      await rows(
        env.DB,
        `SELECT v.*,e.name AS employeeName,e.job_number AS jobNumber
           FROM violations v
           LEFT JOIN employees e ON e.id=v.employee_id
          WHERE (?='owner' OR EXISTS (
            SELECT 1
              FROM admin_accounts a
             WHERE a.id=?
               AND a.active=1
               AND a.organization_id=e.organization_id
               AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
               AND (a.department_id IS NULL OR a.department_id=e.department_id)
          ))
          ORDER BY v.occurred_at DESC
          LIMIT 500`,
        actor.role,
        actor.id,
      ),
    );
  }
  if (pathname === "/api/violations" && method === "POST") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    const b = (await req.json().catch(() => ({}))) as any;
    const employeeId = String(b.employeeId || "");
    const e = await env.DB.prepare("SELECT id FROM employees WHERE id=?")
      .bind(employeeId)
      .first();
    if (!e) return J({ error: "EMPLOYEE_NOT_FOUND" }, 404);
    if (!(await administratorCanAccessEmployee(env.DB, actor, employeeId)))
      return J({ error: "الموظف خارج نطاقك الإداري" }, 403);
    const r = {
      id: id(),
      employeeId,
      type: String(b.type || "other"),
      severity: String(b.severity || "warning"),
      occurredAt: String(b.occurredAt || now()),
      minutes: Math.max(0, Number(b.minutes || 0)),
      reason: b.reason ? String(b.reason) : null,
      status: "open",
      createdAt: now(),
    };
    const inserted = await env.DB.prepare(
      `INSERT INTO violations(
         id,employee_id,type,severity,occurred_at,minutes,reason,status,created_at
       )
       SELECT ?,?,?,?,?,?,?,?,?
        WHERE EXISTS (
          SELECT 1
            FROM employees e
           WHERE e.id=?
             AND (
               ?='owner' OR EXISTS (
                 SELECT 1
                   FROM admin_accounts a
                  WHERE a.id=?
                    AND a.active=1
                    AND a.organization_id=e.organization_id
                    AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
                    AND (a.department_id IS NULL OR a.department_id=e.department_id)
               )
             )
        )`,
    )
      .bind(
        r.id,
        r.employeeId,
        r.type,
        r.severity,
        r.occurredAt,
        r.minutes,
        r.reason,
        r.status,
        r.createdAt,
        r.employeeId,
        actor.role,
        actor.id,
      )
      .run();
    if (Number(inserted.meta?.changes || 0) !== 1)
      return J({ error: "تغير نطاق الموظف؛ حدّث القائمة ثم أعد المحاولة." }, 409);
    await notify(
      env,
      r.employeeId,
      "مخالفة حضور جديدة",
      `تم تسجيل مخالفة: ${r.type}`,
      `violation-created:${r.id}`,
      "warning",
      "violation",
    );
    return J({ ok: true, violation: r }, 201);
  }
  const vm = pathname.match(/^\/api\/violations\/([^/]+)$/);
  if (vm && method === "PATCH") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    const b = (await req.json().catch(() => ({}))) as any;
    const s = String(b.status || "");
    if (!["open", "accepted", "rejected", "resolved"].includes(s))
      return J({ error: "حالة غير صحيحة" }, 400);
    const violation = await env.DB.prepare(
      "SELECT employee_id AS employeeId FROM violations WHERE id=? LIMIT 1",
    )
      .bind(vm[1])
      .first<{ employeeId: string }>();
    if (!violation) return J({ error: "المخالفة غير موجودة" }, 404);
    if (
      !(await administratorCanAccessEmployee(
        env.DB,
        actor,
        String(violation.employeeId),
      ))
    )
      return J({ error: "الموظف خارج نطاقك الإداري" }, 403);
    const updated = await env.DB.prepare(
      `UPDATE violations
          SET status=?,reviewed_by=?,reviewed_at=?
        WHERE id=?
          AND (
            ?='owner' OR EXISTS (
              SELECT 1
                FROM employees e
               WHERE e.id=violations.employee_id
                 AND EXISTS (
                   SELECT 1
                     FROM admin_accounts a
                    WHERE a.id=?
                      AND a.active=1
                      AND a.organization_id=e.organization_id
                      AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
                      AND (a.department_id IS NULL OR a.department_id=e.department_id)
                 )
            )
          )`,
    )
      .bind(s, actor.id, now(), vm[1], actor.role, actor.id)
      .run();
    if (Number(updated.meta?.changes || 0) !== 1)
      return J({ error: "تغير نطاق الموظف؛ حدّث القائمة ثم أعد المحاولة." }, 409);
    return J({ ok: true, status: s });
  }
  if (pathname === "/api/ai/insights/generate" && method === "POST") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    const total = Number(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) c FROM employees WHERE status='active'",
        ).first<any>()
      )?.c || 0,
    );
    const checked = Number(
      (
        await env.DB.prepare(
          "SELECT COUNT(DISTINCT employee_id) c FROM attendance WHERE type='check-in' AND timestamp>=datetime('now','-1 day')",
        ).first<any>()
      )?.c || 0,
    );
    const rate = total ? Math.round((checked / total) * 100) : 0;
    const r = {
      id: id(),
      scope: "dashboard",
      scopeId: null,
      kind: "attendance-summary",
      title: "ملخص الحضور الذكي",
      summary: `نسبة الحضور خلال آخر 24 ساعة ${rate}% (${checked}/${total}).`,
      evidence: JSON.stringify({ checked, total, rate }),
      confidence: 0.98,
      createdAt: now(),
    };
    await env.DB.prepare(
      "INSERT INTO ai_insights(id,scope,scope_id,kind,title,summary,evidence,confidence,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        r.id,
        r.scope,
        r.scopeId,
        r.kind,
        r.title,
        r.summary,
        r.evidence,
        r.confidence,
        r.createdAt,
      )
      .run();
    return J({ ok: true, insight: r }, 201);
  }
  if (pathname === "/api/anomalies/scan" && method === "POST") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    // Aggregate recent rejected audit actions in one indexed query instead of
    // issuing one COUNT query per active employee (the previous N+1 pattern).
    const rejectedCounts = await env.DB.prepare(
      "SELECT a.employee_id AS employeeId,COUNT(*) AS rejectedCount FROM audit a INNER JOIN employees e ON e.id=a.employee_id AND e.status='active' WHERE a.result='rejected' AND a.timestamp>=datetime('now','-7 day') GROUP BY a.employee_id HAVING COUNT(*)>=3",
    ).all<any>();
    const created: any[] = [];
    const inserts: D1PreparedStatement[] = [];
    for (const candidate of rejectedCounts.results || []) {
      const count = Number(candidate.rejectedCount);
      if (!Number.isSafeInteger(count) || count < 3) continue;
      const anomaly = {
        id: id(),
        employeeId: String(candidate.employeeId),
        type: "repeated-rejected-actions",
        score: Math.min(100, 50 + count * 10),
        evidence: `${count} محاولات مرفوضة خلال 7 أيام`,
        status: "new",
        detectedAt: now(),
      };
      inserts.push(
        env.DB.prepare(
          "INSERT INTO anomaly_events(id,employee_id,type,score,evidence,status,detected_at) VALUES(?,?,?,?,?,?,?)",
        ).bind(
          anomaly.id,
          anomaly.employeeId,
          anomaly.type,
          anomaly.score,
          anomaly.evidence,
          anomaly.status,
          anomaly.detectedAt,
        ),
      );
      created.push(anomaly);
    }
    // Keep D1 batches comfortably below the per-batch statement limit.
    for (let offset = 0; offset < inserts.length; offset += 50) {
      await env.DB.batch(inserts.slice(offset, offset + 50));
    }
    return J({ ok: true, created });
  }
  if (pathname === "/api/escape-events" && method === "POST") {
    if (!manage(actor)) return J({ error: "غير مصرح" }, 403);
    const b = (await req.json().catch(() => ({}))) as any;
    const eid = String(b.employeeId || ""),
      s = String(b.status || "");
    if (!eid || !["escaped", "returned"].includes(s))
      return J({ error: "بيانات الهروب غير صحيحة" }, 400);
    const e = await env.DB.prepare(
      "SELECT id,name,job_number AS jobNumber FROM employees WHERE id=?",
    )
      .bind(eid)
      .first<any>();
    if (!e) return J({ error: "EMPLOYEE_NOT_FOUND" }, 404);
    const last = await env.DB.prepare(
      "SELECT status FROM escape_events WHERE employee_id=? ORDER BY timestamp DESC LIMIT 1",
    )
      .bind(eid)
      .first<any>();
    if (
      (s === "escaped" && last?.status === "escaped") ||
      (s === "returned" && last?.status !== "escaped")
    )
      return J({ error: "تسلسل حالة الهروب غير صحيح" }, 409);
    const r = {
      id: id(),
      employeeId: eid,
      jobNumber: e.jobNumber,
      employeeName: e.name,
      status: s,
      timestamp: now(),
      reason: b.reason ? String(b.reason) : null,
      actorId: actor.id,
      actorName: actor.name || null,
      lat: b.lat == null ? null : Number(b.lat),
      lng: b.lng == null ? null : Number(b.lng),
      createdAt: now(),
    };
    await env.DB.prepare(
      "INSERT INTO escape_events(id,employee_id,job_number,employee_name,status,timestamp,reason,actor_id,actor_name,lat,lng,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        r.id,
        r.employeeId,
        r.jobNumber,
        r.employeeName,
        r.status,
        r.timestamp,
        r.reason,
        r.actorId,
        r.actorName,
        r.lat,
        r.lng,
        r.createdAt,
      )
      .run();
    await notify(
      env,
      eid,
      s === "escaped" ? "تم تسجيل الهروب" : "تم تسجيل العودة",
      s === "escaped" ? "تم تسجيل حالة هروب" : "تم تسجيل عودتك للعمل",
      `escape-event:${r.id}`,
      s === "escaped" ? "danger" : "success",
      "escape",
    );
    return J({ ok: true, event: r }, 201);
  }
  if (
    (pathname === "/api/workforce/reset" ||
      pathname === "/api/workforce/reset-test-data") &&
    method === "POST"
  ) {
    const requestId = normalizeRequestId(req.headers.get("x-request-id"));
    if (actor?.role !== "owner") return J({ ok: false, code: "AUTH_FORBIDDEN", message: "هذه العملية متاحة لحساب المالك فقط.", requestId }, 403, requestId);
    const body = (await req.json().catch(() => ({}))) as {
      mode?: unknown;
      confirmation?: unknown;
    };
    const mode =
      pathname === "/api/workforce/reset-test-data"
        ? "operational"
        : body.mode === "full"
          ? "full"
          : body.mode === "operational"
            ? "operational"
            : null;
    if (!mode) return J({ ok: false, code: "RESET_INVALID_MODE", message: "نوع إعادة الضبط غير صحيح.", requestId }, 400, requestId);

    const expectedConfirmation = "تأكيد";
    if (String(body.confirmation || "") !== expectedConfirmation)
      return J({ ok: false, code: "RESET_CONFIRMATION_INVALID", message: "عبارة التأكيد غير صحيحة. لم يتم حذف أي بيانات.", requestId }, 400, requestId);

    const idempotencyKey = req.headers.get("x-idempotency-key") || "";
    if (!/^reset-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey))
      return J({ ok: false, code: "RESET_IDEMPOTENCY_KEY_INVALID", message: "مفتاح منع التكرار غير صالح. أعد فتح العملية.", requestId }, 400, requestId);
    if (!env.REALTIME)
      return J({ ok: false, code: "RESET_COORDINATOR_UNAVAILABLE", message: "تعذر التحقق من حالة العملية. لم تبدأ إعادة الضبط.", requestId }, 503, requestId);

    const coordinator = env.REALTIME.get(env.REALTIME.idFromName("hadir-reset-coordinator"));
    let lockResponse: Response;
    try {
      lockResponse = await coordinator.fetch("https://realtime/reset-lock/acquire", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: idempotencyKey, requestId, mode }),
      });
    } catch {
      return J({ ok: false, code: "RESET_COORDINATOR_UNAVAILABLE", message: "تعذر التحقق من حالة العملية. لم تبدأ إعادة الضبط.", requestId }, 503, requestId);
    }
    const lock = await lockResponse.json().catch(() => ({})) as { state?: string; response?: unknown; httpStatus?: number };
    if (lock.state === "replay")
      return J(lock.response || { ok: false, code: "RESET_IDEMPOTENCY_REPLAY_EMPTY", requestId }, lock.httpStatus || 200, requestId);
    if (lock.state === "key_conflict")
      return J({ ok: false, code: "RESET_IDEMPOTENCY_KEY_CONFLICT", message: "مفتاح منع التكرار مستخدم لعملية مختلفة. ابدأ طلبًا جديدًا.", requestId }, 409, requestId);
    if (lock.state !== "acquired")
      return J({ ok: false, code: "RESET_ALREADY_RUNNING", message: "توجد عملية إعادة ضبط أخرى قيد التنفيذ أو أن هذا الطلب قيد المعالجة.", requestId }, 409, requestId);

    const startedAt = Date.now();
    console.info(JSON.stringify(createDiagnosticEvent({
      level: "info", code: "RESET_STARTED", service: "worker",
      phase: "reset.start", operation: "resetSystemData", requestId,
      actorRole: "owner", outcome: "success",
    })));
    try {
      const result = await resetSystemData(env, mode, actor.id, (metric) => {
        console.info(JSON.stringify(createDiagnosticEvent({
          level: metric.outcome === "failed" ? "error" : "info",
          code: metric.outcome === "failed" ? "RESET_PHASE_FAILED" : "RESET_PHASE_COMPLETED",
          service: metric.service,
          phase: metric.phase,
          operation: metric.operation,
          requestId,
          actorRole: "owner",
          durationMs: metric.durationMs,
          outcome: metric.outcome,
          errorName: metric.errorName,
          errorMessage: metric.errorMessage,
        })));
      });
      const outcome = result.ok ? "success" : "partial";
      console.info(JSON.stringify(createDiagnosticEvent({
        level: result.ok ? "info" : "warning",
        code: "RESET_COMPLETED",
        service: "worker",
        phase: "reset.complete",
        operation: "resetSystemData",
        requestId,
        actorRole: "owner",
        durationMs: Date.now() - startedAt,
        outcome,
      })));
      const responsePayload = {
        ...result,
        warnings: result.warnings.length
          ? ["تعذر تنظيف بعض عناصر التخزين. راجع رمز المتابعة لدى مسؤول النظام."]
          : [],
        message: result.ok
          ? result.message
          : "اكتملت معالجة قاعدة البيانات لكن تعذر تنظيف بعض عناصر التخزين. راجع رمز المتابعة لدى مسؤول النظام.",
        requestId,
        outcome,
      };
      const finished = await coordinator.fetch("https://realtime/reset-lock/finish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: idempotencyKey, requestId, status: "completed", httpStatus: result.ok ? 200 : 207, response: responsePayload }),
      }).catch(() => null);
      if (!finished?.ok)
        return J({ ok: false, code: "RESET_IDEMPOTENCY_FINALIZE_FAILED", message: "اكتملت مرحلة التنفيذ لكن تعذر تثبيت حالة منع التكرار. يلزم التحقق قبل إعادة المحاولة.", requestId, phase: "reset.idempotency_finalize", outcome: "partial" }, 503, requestId);
      return J(responsePayload, result.ok ? 200 : 207, requestId);
    } catch (error) {
      const code = resetErrorCode(error);
      const rawMessage = error instanceof Error ? error.message : String(error ?? "Unknown error");
      const phase = rawMessage.split(":")[0].slice(0, 80) || "reset.unknown";
      const safeSummary = safeErrorSummary(error);
      console.error(JSON.stringify(createDiagnosticEvent({
        level: "error",
        code,
        service: code.includes("R2") ? "r2" : "d1",
        phase,
        operation: "resetSystemData",
        requestId,
        actorRole: "owner",
        durationMs: Date.now() - startedAt,
        outcome: "failed",
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: safeSummary,
      })));
      const responsePayload = {
        ok: false,
        mode,
        code,
        requestId,
        phase,
        outcome: "failed",
        message: "فشلت عملية إعادة الضبط. راجع رمز المتابعة لدى مسؤول النظام.",
      };
      await coordinator.fetch("https://realtime/reset-lock/finish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: idempotencyKey, requestId, status: "failed", httpStatus: 500, response: responsePayload }),
      }).catch(() => null);
      return J(responsePayload, 500, requestId);
    }
  }
  return J({ error: "WORKFORCE_ROUTE_NOT_FOUND" }, 404);
}
