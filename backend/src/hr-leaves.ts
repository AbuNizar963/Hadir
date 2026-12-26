type Env = {
  DB: D1Database;
  LEAVE_ATTACHMENTS?: R2Bucket;
  HR_LEAVE_ATTACHMENT_RETENTION_DAYS?: string;
  PROFILE_IMAGES?: R2Bucket;
  APP_TIMEZONE?: string;
};
type Actor = { id: string; role: string; name?: string };
import { administratorCanAccessEmployee } from "./organizational-scope";
import { getAttendanceShiftForDay, dateKey } from "./attendance-period";
import { requestWithBodyLimit } from "./request-body-limit.js";
import { systemTimeZone } from "./enterprise/service";
import { startOfLocalDay, endOfLocalDay } from "./enterprise/time";
import {
  enqueueNotificationOnce,
  getNotificationRecipients,
  getNotificationRule,
} from "./notification-settings-api";

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

async function notifyLeaveDecision(
  env: Env,
  request: { id: string; employee_id: string; version: number },
  status: "approved" | "rejected",
  reason: string,
) {
  try {
    const rule = await getNotificationRule(env.DB, "request_decision");
    const dedupeKey = `hr-leave-decision:${request.id}:${request.version + 1}:${status}`;
    await enqueueNotificationOnce(env.DB, {
      eventKey: "request_decision",
      dedupeKey,
      recipientId: request.employee_id,
      recipientRole: "employee",
      rule,
      payload: {
        title: status === "approved" ? "تمت الموافقة على طلب الإجازة" : "تم رفض طلب الإجازة",
        body: status === "approved"
          ? "تمت الموافقة على طلب الإجازة من قبل الإدارة."
          : `تم رفض طلب الإجازة. السبب: ${reason || "لم يُذكر سبب"}`,
        url: "/employee/notifications",
        type: `hr-leave-${status}`,
      },
      severity: status === "approved" ? "success" : "warning",
    });
    if (rule?.enabled) {
      const recipients = await getNotificationRecipients(
        env.DB,
        request.employee_id,
        rule.recipients.filter((role) => role !== "employee"),
      );
      for (const recipient of recipients) {
        await enqueueNotificationOnce(env.DB, {
          eventKey: "request_decision",
          dedupeKey,
          recipientId: recipient.id,
          recipientRole: recipient.role,
          rule,
          payload: {
            title: "تم اتخاذ قرار بشأن طلب إجازة",
            body: status === "approved"
              ? "تمت الموافقة على طلب إجازة أحد الموظفين."
              : "تم رفض طلب إجازة أحد الموظفين.",
            url: "/manager/requests",
            type: `hr-leave-${status}`,
          },
          severity: status === "approved" ? "success" : "warning",
        });
      }
    }
  } catch (error) {
    console.error("[hr-leave] decision notification failed", error);
  }
}

export function buildHrLeaveAttachmentContentDisposition(fileName: string): string {
  const normalizedName = Array.from(
    String(fileName || "attachment").normalize("NFC"),
  )
    .filter((character) => {
      const codePoint = character.codePointAt(0) || 0;
      return !(codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f));
    })
    .join("")
    .replace(/[\/\\]/g, "_")
    .trim()
    .slice(0, 255) || "attachment";
  const asciiFallback = normalizedName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\;]/g, "_")
    .slice(0, 150) || "attachment";
  const encodedName = encodeURIComponent(normalizedName).replace(
    /[!'()*]/g,
    (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
  );
  return "attachment; filename=\"" + asciiFallback + "\"; filename*=UTF-8''" + encodedName;
}

export function isValidHrLeaveAttachmentPayload(contentType: string, bytes: ArrayBuffer): boolean {
  const data = new Uint8Array(bytes);
  if (data.length < 4) return false;
  switch (contentType.toLowerCase()) {
    case "application/pdf":
      return data.length >= 5 && new TextDecoder().decode(data.subarray(0, 5)) === "%PDF-";
    case "image/jpeg":
      return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    case "image/png":
      return data.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => data[index] === value);
    case "image/webp":
      return data.length >= 12 &&
        new TextDecoder().decode(data.subarray(0, 4)) === "RIFF" &&
        new TextDecoder().decode(data.subarray(8, 12)) === "WEBP";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      if (data[0] !== 0x50 || data[1] !== 0x4b || data[2] !== 0x03 || data[3] !== 0x04) return false;
      const directory = new TextDecoder().decode(data);
      return directory.includes("[Content_Types].xml") && directory.includes("word/document.xml");
    }
    default:
      return false;
  }
}

export function calculateHrLeaveAttachmentExpiry(
  createdAt: string,
  retentionDaysValue?: string,
): string | null {
  const retentionDays = Number(retentionDaysValue);
  if (!Number.isInteger(retentionDays) || retentionDays <= 0 || retentionDays > 36500)
    return null;
  const createdAtMs = Date.parse(createdAt);
  if (!Number.isFinite(createdAtMs)) return null;
  return new Date(createdAtMs + retentionDays * 24 * 60 * 60 * 1000).toISOString();
}


export async function cleanupExpiredHrLeaveAttachments(
  env: Env,
  at = new Date(),
  limit = 25,
) {
  if (!env.LEAVE_ATTACHMENTS)
    return { scanned: 0, deleted: 0, failed: 0, skipped: "R2_NOT_CONFIGURED" };
  const cutoff = at.toISOString();
  const boundedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 25)));
  let rows: { id: string; objectKey: string }[];
  try {
    const result = await env.DB.prepare(
      "SELECT id,object_key AS objectKey FROM hr_leave_attachments WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at<=? ORDER BY expires_at,id LIMIT ?",
    ).bind(cutoff, boundedLimit).all<{ id: string; objectKey: string }>();
    rows = result.results || [];
  } catch (error) {
    console.error("[hr-leave-attachments] retention scan failed", error);
    return { scanned: 0, deleted: 0, failed: 0, skipped: "HR_SCHEMA_NOT_READY" };
  }

  let deleted = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await env.LEAVE_ATTACHMENTS.delete(row.objectKey);
      const result = await env.DB.prepare(
        "UPDATE hr_leave_attachments SET deleted_at=? WHERE id=? AND deleted_at IS NULL",
      ).bind(cutoff, row.id).run();
      if (Number(result.meta?.changes || 0) > 0) deleted += 1;
    } catch (error) {
      failed += 1;
      console.error("[hr-leave-attachments] expired object cleanup failed", {
        attachmentId: row.id,
        error,
      });
    }
  }
  return { scanned: rows.length, deleted, failed, hasMore: rows.length === boundedLimit };
}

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
const admin = (actor: Actor | null) =>
  !!actor && ["owner", "manager"].includes(String(actor.role));
const validIso = (value: unknown) => {
  const text = String(value || "").trim();
  const time = Date.parse(text);
  return text && Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const positiveInt = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const lifecycleKey = (value: unknown) => {
  const key = String(value || "").trim();
  return /^[A-Za-z0-9:_-]{8,200}$/.test(key) ? key : null;
};
const leaveTypeInEmployeeScope = (type: any, employee: any) => {
  const scope = String(type?.scopeType || type?.scope_type || "organization");
  const scopeId = String(type?.scopeId || type?.scope_id || "").trim();
  if (scope === "organization")
    return !scopeId || scopeId === String(employee?.organization_id || "");
  if (!scopeId || !employee) return false;
  if (scope === "employee") return scopeId === String(employee.id);
  if (scope === "branch") return scopeId === String(employee.branch_id || "");
  if (scope === "department")
    return scopeId === String(employee.department_id || "");
  return false;
};

async function adminCanAccessEmployee(
  env: Env,
  actor: Actor,
  employeeId: string,
) {
  return administratorCanAccessEmployee(env.DB, actor, employeeId);
}

const leaveTypeInAdminScope = (type: any, scope: any) => {
  if (
    !scope ||
    (!scope.organization_id && !scope.branch_id && !scope.department_id)
  )
    return false;
  const kind = String(type?.scopeType || type?.scope_type || "organization");
  const id = String(type?.scopeId || type?.scope_id || "");
  if (kind === "organization") return !id || scope.organization_id === id;
  if (kind === "branch") return !!scope.branch_id && scope.branch_id === id;
  if (kind === "department")
    return !!scope.department_id && scope.department_id === id;
  return false;
};

const addCalendarDays = (day: string, count: number) =>
  new Date(
    Date.UTC(
      Number(day.slice(0, 4)),
      Number(day.slice(5, 7)) - 1,
      Number(day.slice(8, 10)) + count,
    ),
  )
    .toISOString()
    .slice(0, 10);

async function scheduledLeaveMinutes(
  env: Env,
  employeeId: string,
  startAt: string,
  endAt: string,
) {
  const employee = await env.DB.prepare(
    "SELECT id,schedule_type AS scheduleType,rotation_start_date AS rotationStartDate,rotation_days_on AS rotationDaysOn,rotation_days_off AS rotationDaysOff,work_start_time AS workStartTime,work_end_time AS workEndTime,work_days_json AS workDaysJson FROM employees WHERE id=? LIMIT 1",
  )
    .bind(employeeId)
    .first<any>();
  if (!employee) return 0;
  const timezone = await systemTimeZone(env);
  const holidayRow = await env.DB.prepare(
    "SELECT value FROM settings WHERE key='holidayCountry' LIMIT 1",
  ).first<any>();
  const holidayCountry = String(holidayRow?.value || "").replace(
    /^\"|\"$/g,
    "",
  );
  const start = new Date(startAt),
    end = new Date(endAt);
  let day = dateKey(start, timezone),
    last = dateKey(end, timezone),
    total = 0;
  for (
    let guard = 0;
    guard < 370 && day <= last;
    guard++, day = addCalendarDays(day, 1)
  ) {
    const shift = getAttendanceShiftForDay(employee, day, timezone);
    let holiday = false;
    if (holidayCountry) {
      try {
        const row = await env.DB.prepare(
          "SELECT 1 AS found FROM official_holidays WHERE country_code=? AND holiday_date=? LIMIT 1",
        )
          .bind(holidayCountry, day)
          .first<any>();
        holiday = !!row?.found;
      } catch {
        holiday = false;
      }
    }
    if (!shift.isWorkDay || holiday) continue;
    const from = Math.max(start.getTime(), shift.start.getTime());
    const to = Math.min(end.getTime(), shift.end.getTime());
    if (to > from) total += Math.ceil((to - from) / 60000);
  }
  return total;
}

export async function handleHrLeaveApi(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (!path.startsWith("/api/hr/")) return null;
  if (!actor) return json({ error: "غير مصرح" }, 401, origin);

  const schemaTableNames = [
    "hr_leave_types",
    "hr_leave_balances",
    "hr_leave_ledger",
    "hr_leave_requests",
    "hr_leave_request_events",
    "hr_leave_approvals",
    "hr_leave_attachments",
    "hr_leave_approval_delegations",
    "hr_leave_approval_escalations",
  ];
  const schemaRows = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${schemaTableNames.map(() => "?").join(",")})`,
  )
    .bind(...schemaTableNames)
    .all<{ name: string }>();
  const availableTables = new Set(
    (schemaRows.results || []).map((row) => String(row.name)),
  );
  const coreTables = schemaTableNames.slice(0, 6);
  const missingCoreTables = coreTables.filter(
    (name) => !availableTables.has(name),
  );
  if (missingCoreTables.length)
    return json(
      {
        error: "HR_SCHEMA_NOT_READY",
        message: "لم تكتمل ترقية مخطط الموارد البشرية في قاعدة البيانات.",
        missingTables: missingCoreTables,
      },
      503,
      origin,
    );

  if (path === "/api/hr/leave-types" && req.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id,code,name,description,unit,paid,default_entitlement_minutes AS defaultEntitlementMinutes,max_balance_minutes AS maxBalanceMinutes,carryover_limit_minutes AS carryoverLimitMinutes,allow_negative AS allowNegative,min_request_minutes AS minRequestMinutes,max_request_minutes AS maxRequestMinutes,requires_attachment AS requiresAttachment,scope_type AS scopeType,scope_id AS scopeId,effective_from AS effectiveFrom,effective_to AS effectiveTo,active FROM hr_leave_types WHERE active=1 ORDER BY name",
    ).all();
    if (actor.role === "owner") return json(rows.results || [], 200, origin);
    if (actor.role !== "staff") {
      const scope = await env.DB.prepare(
        "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
      )
        .bind(actor.id)
        .first<any>()
        .catch(() => null);
      return json(
        (rows.results || []).filter((type: any) =>
          leaveTypeInAdminScope(type, scope),
        ),
        200,
        origin,
      );
    }
    const employee = await env.DB.prepare(
      "SELECT id,organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
    )
      .bind(actor.id)
      .first<any>();
    return json(
      (rows.results || []).filter((type: any) =>
        leaveTypeInEmployeeScope(type, employee),
      ),
      200,
      origin,
    );
  }

  if (path === "/api/hr/leave-types" && req.method === "POST") {
    if (!admin(actor)) return json({ error: "غير مصرح" }, 403, origin);
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const code = String(body.code || "")
      .trim()
      .toLowerCase();
    const name = String(body.name || "").trim();
    const effectiveFrom = validIso(body.effectiveFrom || now());
    const entitlement = Number(body.defaultEntitlementMinutes ?? 0);
    if (
      !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(code) ||
      !name ||
      !effectiveFrom ||
      !Number.isInteger(entitlement) ||
      entitlement < 0
    )
      return json({ error: "بيانات نوع الإجازة غير صحيحة" }, 400, origin);
    const requestedScopeType = ["branch", "department", "employee"].includes(
      String(body.scopeType),
    )
      ? String(body.scopeType)
      : "organization";
    const requestedScopeId = String(body.scopeId || "").trim();
    if (actor.role !== "owner") {
      const adminScope = await env.DB.prepare(
        "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
      )
        .bind(actor.id)
        .first<any>()
        .catch(() => null);
      const scopeForCheck =
        requestedScopeType === "employee"
          ? await env.DB.prepare(
              "SELECT organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
            )
              .bind(requestedScopeId)
              .first<any>()
          : adminScope;
      if (
        !adminScope ||
        !scopeForCheck ||
        !leaveTypeInAdminScope(
          {
            scopeType:
              requestedScopeType === "employee"
                ? "organization"
                : requestedScopeType,
            scopeId:
              requestedScopeType === "employee"
                ? scopeForCheck.organization_id
                : requestedScopeId,
          },
          adminScope,
        )
      )
        return json(
          { error: "لا يمكنك إنشاء نوع إجازة خارج نطاقك الإداري" },
          403,
          origin,
        );
      if (
        requestedScopeType === "employee" &&
        !(await adminCanAccessEmployee(env, actor, requestedScopeId))
      )
        return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    }
    const id = uid();
    try {
      await env.DB.prepare(
        "INSERT INTO hr_leave_types(id,code,name,description,unit,paid,default_entitlement_minutes,max_balance_minutes,carryover_limit_minutes,allow_negative,min_request_minutes,max_request_minutes,requires_attachment,scope_type,scope_id,effective_from,effective_to,active,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
        .bind(
          id,
          code,
          name,
          String(body.description || "").trim() || null,
          body.unit === "hour" ? "hour" : "day",
          Number(body.paid) === 0 ? 0 : 1,
          entitlement,
          body.maxBalanceMinutes ?? null,
          body.carryoverLimitMinutes ?? null,
          Number(body.allowNegative) === 1 ? 1 : 0,
          positiveInt(body.minRequestMinutes) || 1,
          body.maxRequestMinutes ?? null,
          Number(body.requiresAttachment) === 1 ? 1 : 0,
          requestedScopeType,
          requestedScopeId || null,
          effectiveFrom,
          validIso(body.effectiveTo),
          1,
          actor.id,
          now(),
          now(),
        )
        .run();
    } catch {
      return json(
        { error: "تعذر إنشاء نوع الإجازة" },
        409,
        origin,
      );
    }
    return json({ ok: true, id, code, name }, 201, origin);
  }

  const attachmentMatch = path.match(
    /^\/api\/hr\/leave-requests\/([^/]+)\/attachments(?:\/([^/]+))?$/,
  );
  if (attachmentMatch) {
    const attachmentBucket = env.LEAVE_ATTACHMENTS;
    if (!attachmentBucket)
      return json(
        { error: "R2_LEAVE_ATTACHMENTS_NOT_CONFIGURED" },
        503,
        origin,
      );
    const requestId = decodeURIComponent(attachmentMatch[1]);
    const attachmentId = attachmentMatch[2]
      ? decodeURIComponent(attachmentMatch[2])
      : null;
    const request = await env.DB.prepare(
      "SELECT id,employee_id AS employeeId FROM hr_leave_requests WHERE id=? LIMIT 1",
    )
      .bind(requestId)
      .first<any>();
    if (!request) return json({ error: "طلب الإجازة غير موجود" }, 404, origin);
    const allowed =
      actor.role === "staff"
        ? String(request.employeeId) === actor.id
        : actor.role === "owner" ||
          (admin(actor) &&
            (await adminCanAccessEmployee(
              env,
              actor,
              String(request.employeeId),
            )));
    if (!allowed)
      return json(
        { error: "لا تملك صلاحية الوصول إلى مرفقات هذا الطلب" },
        403,
        origin,
      );
    if (!availableTables.has("hr_leave_attachments"))
      return json(
        {
          error: "HR_SCHEMA_NOT_READY",
          message: "ترحيل مرفقات الإجازات غير مطبق.",
          missingTables: ["hr_leave_attachments"],
        },
        503,
        origin,
      );
    if (req.method === "GET" && !attachmentId) {
      const rows = await env.DB.prepare(
        "SELECT id,file_name AS fileName,content_type AS contentType,size_bytes AS sizeBytes,sha256,uploaded_by AS uploadedBy,created_at AS createdAt,expires_at AS expiresAt FROM hr_leave_attachments WHERE request_id=? AND deleted_at IS NULL ORDER BY created_at",
      )
        .bind(requestId)
        .all();
      return json(rows.results || [], 200, origin);
    }
    if (req.method === "POST" && !attachmentId) {
      const bounded = await requestWithBodyLimit(req, 11 * 1024 * 1024);
      if (!bounded)
        return json({ error: "حجم الطلب يتجاوز 10 ميغابايت" }, 413, origin);
      if (
        !(bounded.headers.get("content-type") || "")
          .toLowerCase()
          .startsWith("multipart/form-data")
      )
        return json({ error: "يجب إرسال multipart/form-data" }, 415, origin);
      const form = await bounded.formData().catch(() => null);
      const file = form?.get("file");
      const allowedTypes = new Set([
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ]);
      if (!(file instanceof File))
        return json({ error: "ملف المرفق مطلوب" }, 400, origin);
      if (!allowedTypes.has(file.type))
        return json({ error: "نوع الملف غير مسموح" }, 415, origin);
      if (file.size <= 0 || file.size > 10 * 1024 * 1024)
        return json(
          { error: "حجم الملف يجب ألا يتجاوز 10 ميغابايت" },
          413,
          origin,
        );
      const bytes = await file.arrayBuffer();
      if (!isValidHrLeaveAttachmentPayload(file.type, bytes))
        return json(
          { error: "محتوى الملف لا يطابق نوعه المعلن؛ ارفع ملفاً سليماً من النوع المسموح." },
          415,
          origin,
        );
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = Array.from(new Uint8Array(digest))
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("");
      const id = crypto.randomUUID();
      const key = `leave-attachments/${requestId}/${crypto.randomUUID()}`;
      await attachmentBucket.put(key, bytes, {
        httpMetadata: { contentType: file.type },
        customMetadata: {
          requestId,
          employeeId: String(request.employeeId),
          uploadedBy: actor.id,
          sha256,
        },
      });
      const createdAt = now();
      const expiresAt = calculateHrLeaveAttachmentExpiry(
        createdAt,
        env.HR_LEAVE_ATTACHMENT_RETENTION_DAYS,
      );
      try {
        await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO hr_leave_attachments(id,request_id,employee_id,object_key,file_name,content_type,size_bytes,sha256,uploaded_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          ).bind(
            id,
            requestId,
            request.employeeId,
            key,
            String(file.name).slice(0, 255),
            file.type,
            file.size,
            sha256,
            actor.id,
            createdAt,
            expiresAt,
          ),
          env.DB.prepare(
            "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) SELECT ?,?,?,?,?,?,? WHERE changes()>0",
          ).bind(
            uid(),
            actor.id,
            String(actor.name || actor.id),
            "HR_LEAVE_ATTACHMENT_UPLOADED",
            `leave-request:${requestId}`,
            JSON.stringify({ attachmentId: id, fileName: String(file.name).slice(0, 255), contentType: file.type, sizeBytes: file.size, sha256 }),
            createdAt,
          ),
        ]);
      } catch {
        await attachmentBucket.delete(key).catch(() => undefined);
        return json(
          { error: "تعذر تسجيل المرفق" },
          409,
          origin,
        );
      }
      return json(
        {
          ok: true,
          id,
          fileName: String(file.name).slice(0, 255),
          contentType: file.type,
          sizeBytes: file.size,
          sha256,
          expiresAt,
        },
        201,
        origin,
      );
    }
    if (attachmentId) {
      const row = await env.DB.prepare(
        "SELECT * FROM hr_leave_attachments WHERE id=? AND request_id=? AND deleted_at IS NULL LIMIT 1",
      )
        .bind(attachmentId, requestId)
        .first<any>();
      if (!row) return json({ error: "المرفق غير موجود" }, 404, origin);
      if (req.method === "GET") {
        const object = await attachmentBucket.get(String(row.object_key));
        if (!object)
          return json({ error: "المرفق غير موجود في التخزين" }, 404, origin);
        try {
          await env.DB.prepare(
            "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
          ).bind(
            uid(),
            actor.id,
            String(actor.name || actor.id),
            "HR_LEAVE_ATTACHMENT_DOWNLOADED",
            `leave-request:${requestId}`,
            JSON.stringify({ attachmentId, fileName: String(row.file_name || "") }),
            now(),
          ).run();
        } catch (error) {
          console.error("[hr-leave-attachment-audit] download access could not be recorded", error);
          return json({ error: "تعذر تسجيل عملية الوصول إلى المرفق؛ أعد المحاولة لاحقاً." }, 503, origin);
        }
        return new Response(object.body, {
          status: 200,
          headers: {
            "content-type": String(row.content_type),
            "content-disposition": buildHrLeaveAttachmentContentDisposition(String(row.file_name || "attachment")),
            "cache-control": "private, no-store",
            "access-control-allow-origin": origin,
            "access-control-allow-credentials": "true",
          },
        });
      }
      if (req.method === "DELETE") {
        try {
          await attachmentBucket.delete(String(row.object_key));
        } catch (error) {
          console.error("[hr-leave-attachment-delete] R2 deletion failed", error);
          return json(
            {
              error: "تعذر حذف المرفق من التخزين؛ لم يتم تغيير سجل المرفق.",
            },
            502,
            origin,
          );
        }
        const deletedAt = now();
        try {
          // R2 deletion is idempotent: if D1 is temporarily unavailable after
          // the object is removed, a retry can safely repeat this delete and
          // complete the metadata/audit transaction.
          await env.DB.batch([
            env.DB.prepare(
              "UPDATE hr_leave_attachments SET deleted_at=? WHERE id=? AND deleted_at IS NULL",
            ).bind(deletedAt, attachmentId),
            env.DB.prepare(
              "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) SELECT ?,?,?,?,?,?,? WHERE changes()>0",
            ).bind(
              uid(),
              actor.id,
              String(actor.name || actor.id),
              "HR_LEAVE_ATTACHMENT_DELETED",
              `leave-request:${requestId}`,
              JSON.stringify({ attachmentId, fileName: String(row.file_name || "") }),
              deletedAt,
            ),
          ]);
        } catch (error) {
          console.error("[hr-leave-attachment-delete] metadata update failed after R2 deletion", {
            attachmentId,
            errorName: error instanceof Error ? error.name : "UnknownError",
          });
          return json(
            {
              error: "حُذف الملف من التخزين، لكن تعذر تحديث سجله. أعد المحاولة لإكمال الحذف بأمان.",
            },
            503,
            origin,
          );
        }
        return json({ ok: true }, 200, origin);
      }
    }
    return json({ error: "الطريقة غير مدعومة" }, 405, origin);
  }

  const requestMatch = path.match(/^\/api\/hr\/leave-requests\/([^/]+)$/);
  if (path === "/api/hr/leave-requests" && req.method === "GET") {
    const employeeId = String(url.searchParams.get("employeeId") || "").trim();
    if (actor.role === "staff" && employeeId && employeeId !== actor.id)
      return json({ error: "غير مصرح" }, 403, origin);
    if (actor.role !== "staff" && !admin(actor))
      return json({ error: "غير مصرح" }, 403, origin);
    if (
      actor.role !== "staff" &&
      employeeId &&
      !(await adminCanAccessEmployee(env, actor, employeeId))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const requestColumns =
      "SELECT r.*,e.name AS employee_name,e.job_number FROM hr_leave_requests r LEFT JOIN employees e ON e.id=r.employee_id";

    if (actor.role === "staff") {
      const rows = await env.DB.prepare(
        `${requestColumns} WHERE r.employee_id=? ORDER BY r.start_at DESC LIMIT 200`,
      )
        .bind(actor.id)
        .all();
      return json(rows.results || [], 200, origin);
    }

    if (actor.role === "owner") {
      const rows = employeeId
        ? await env.DB.prepare(
            `${requestColumns} WHERE r.employee_id=? ORDER BY r.start_at DESC LIMIT 500`,
          )
            .bind(employeeId)
            .all()
        : await env.DB.prepare(
            `${requestColumns} ORDER BY r.start_at DESC LIMIT 500`,
          ).all();
      return json(rows.results || [], 200, origin);
    }

    let rows: { results?: unknown[] };
    try {
      const employeeFilter = employeeId ? " AND r.employee_id=?" : "";
      const statement = env.DB.prepare(
        `SELECT r.*,e.name AS employee_name,e.job_number
           FROM hr_leave_requests r
           INNER JOIN employees e ON e.id=r.employee_id
          WHERE EXISTS (
            SELECT 1
              FROM admin_accounts a
             WHERE a.id=?
               AND a.active=1
               AND NULLIF(a.organization_id,'') IS NOT NULL
               AND NULLIF(e.organization_id,'') IS NOT NULL
               AND a.organization_id=e.organization_id
               AND (NULLIF(a.branch_id,'') IS NULL OR a.branch_id=e.branch_id)
               AND (NULLIF(a.department_id,'') IS NULL OR a.department_id=e.department_id)
          )${employeeFilter}
          ORDER BY r.start_at DESC
          LIMIT 500`,
      );
      rows = employeeId
        ? await statement.bind(actor.id, employeeId).all()
        : await statement.bind(actor.id).all();
    } catch (error) {
      console.error("[hr-leave] scoped request listing failed", error);
      return json({ error: "تعذر تحميل طلبات الإجازات" }, 500, origin);
    }
    return json(rows.results || [], 200, origin);
  }

  if (path === "/api/hr/leave-requests" && req.method === "POST") {
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const employeeId =
      actor.role === "staff" ? actor.id : String(body.employeeId || "").trim();
    const leaveTypeId = String(body.leaveTypeId || "").trim();
    const startAt = validIso(body.startAt),
      endAt = validIso(body.endAt);
    const key = String(body.idempotencyKey || "").trim();
    if (
      !employeeId ||
      !leaveTypeId ||
      !startAt ||
      !endAt ||
      Date.parse(endAt) < Date.parse(startAt) ||
      !/^[A-Za-z0-9:_-]{8,200}$/.test(key)
    )
      return json({ error: "بيانات طلب الإجازة غير صحيحة" }, 400, origin);
    if (actor.role !== "staff" && !admin(actor))
      return json({ error: "غير مصرح" }, 403, origin);
    if (
      actor.role !== "staff" &&
      !(await adminCanAccessEmployee(env, actor, employeeId))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const type = await env.DB.prepare(
      "SELECT id,min_request_minutes AS minRequestMinutes,max_request_minutes AS maxRequestMinutes,active,scope_type AS scopeType,scope_id AS scopeId FROM hr_leave_types WHERE id=? LIMIT 1",
    )
      .bind(leaveTypeId)
      .first<any>();
    const employee = await env.DB.prepare(
      "SELECT id,organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<any>();
    const minutes = await scheduledLeaveMinutes(
      env,
      employeeId,
      startAt,
      endAt,
    );
    const adminScopeAllowed =
      actor.role === "staff" || actor.role === "owner"
        ? true
        : leaveTypeInAdminScope(
            type,
            await env.DB.prepare(
              "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
            )
              .bind(actor.id)
              .first<any>()
              .catch(() => null),
          );
    if (
      !type?.active ||
      !adminScopeAllowed ||
      !leaveTypeInEmployeeScope(type, employee) ||
      minutes < Number(type.minRequestMinutes || 1) ||
      (type.maxRequestMinutes != null &&
        minutes > Number(type.maxRequestMinutes))
    )
      return json({ error: "نوع الإجازة أو مدتها غير صالحة" }, 400, origin);
    const existingByKey = await env.DB.prepare(
      "SELECT id,status,employee_id,created_by FROM hr_leave_requests WHERE idempotency_key=? LIMIT 1",
    )
      .bind(key)
      .first<any>();
    if (existingByKey) {
      if (
        String(existingByKey.employee_id) !== employeeId ||
        (actor.role === "staff" &&
          String(existingByKey.created_by) !== actor.id)
      )
        return json({ error: "مفتاح التكرار مستخدم لطلب آخر" }, 409, origin);
      return json(
        {
          ok: true,
          id: existingByKey.id,
          status: existingByKey.status,
          idempotent: true,
        },
        200,
        origin,
      );
    }
    const overlap = await env.DB.prepare(
      "SELECT id FROM hr_leave_requests WHERE employee_id=? AND status IN ('pending','approved','extended') AND start_at < ? AND end_at > ? LIMIT 1",
    )
      .bind(employeeId, endAt, startAt)
      .first();
    if (overlap)
      return json({ error: "يتداخل الطلب مع إجازة أخرى" }, 409, origin);
    const rawApprovalSteps =
      Array.isArray(body.approvalSteps) && body.approvalSteps.length
        ? body.approvalSteps
        : [{ role: "manager" }];
    if (rawApprovalSteps.length > 8)
      return json(
        { error: "لا يمكن أن يتجاوز مسار الموافقة ثماني مراحل" },
        400,
        origin,
      );
    const approvalSteps: Array<{ role: string; approverId: string | null }> =
      [];
    for (const rawStep of rawApprovalSteps as any[]) {
      const role = String(rawStep?.role || "manager").trim();
      const approverId = String(rawStep?.approverId || "").trim() || null;
      if (!["manager", "owner"].includes(role))
        return json({ error: "دور مرحلة الموافقة غير صالح" }, 400, origin);
      if (approverId) {
        const assigned = await env.DB.prepare(
          "SELECT id,role,active FROM admin_accounts WHERE id=? LIMIT 1",
        )
          .bind(approverId)
          .first<any>();
        if (
          !assigned ||
          Number(assigned.active) !== 1 ||
          String(assigned.role) !== role
        )
          return json(
            { error: "الموافق المحدد غير نشط أو لا يطابق دور المرحلة" },
            400,
            origin,
          );
        if (
          !(await adminCanAccessEmployee(
            env,
            { id: String(assigned.id), role: String(assigned.role) },
            employeeId,
          ))
        )
          return json(
            { error: "الموافق المحدد خارج النطاق الإداري للموظف" },
            400,
            origin,
          );
      }
      approvalSteps.push({ role, approverId });
    }
    if (!approvalSteps.length)
      return json(
        { error: "يجب تحديد مرحلة موافقة واحدة على الأقل" },
        400,
        origin,
      );
    const id = uid(),
      timestamp = now();
    try {
      const created = await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at) SELECT ?,?,?,?,?,?,?,'pending',?,1,?,?,? WHERE NOT EXISTS (SELECT 1 FROM hr_leave_requests WHERE employee_id=? AND status IN ('pending','approved','extended') AND start_at < ? AND end_at > ?)",
        ).bind(
          id,
          employeeId,
          leaveTypeId,
          startAt,
          endAt,
          minutes,
          String(body.reason || "").trim(),
          key,
          actor.id,
          timestamp,
          timestamp,
          employeeId,
          endAt,
          startAt,
        ),
        env.DB.prepare(
          "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?,?,?, ?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=?)",
        ).bind(
          uid(),
          id,
          null,
          "pending",
          "created",
          actor.id,
          `request-created:${key}`,
          timestamp,
          id,
        ),
        ...approvalSteps.map((step, index) =>
          env.DB.prepare(
            "INSERT INTO hr_leave_approvals(id,request_id,sequence,approver_role,approver_id,status,created_at) SELECT ?,?,?,?,?, 'pending',? WHERE EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=?)",
          ).bind(
            uid(),
            id,
            index + 1,
            step.role,
            step.approverId,
            timestamp,
            id,
          ),
        ),
      ]);
      if (!created[0]?.meta?.changes) {
        const conflict = await env.DB.prepare(
          "SELECT id FROM hr_leave_requests WHERE employee_id=? AND status IN ('pending','approved','extended') AND start_at < ? AND end_at > ? LIMIT 1",
        )
          .bind(employeeId, endAt, startAt)
          .first<any>();
        return json(
          {
            error: conflict
              ? "يتداخل الطلب مع إجازة أخرى"
              : "تعذر إنشاء الطلب بسبب تعارض متزامن",
          },
          409,
          origin,
        );
      }
    } catch {
      const existing = await env.DB.prepare(
        "SELECT id,status,employee_id,created_by FROM hr_leave_requests WHERE idempotency_key=? LIMIT 1",
      )
        .bind(key)
        .first<any>();
      if (
        existing &&
        String(existing.employee_id) === employeeId &&
        (actor.role !== "staff" || String(existing.created_by) === actor.id)
      )
        return json(
          {
            ok: true,
            id: existing.id,
            status: existing.status,
            idempotent: true,
          },
          200,
          origin,
        );
      return json(
        { error: "تعذر إنشاء طلب الإجازة" },
        409,
        origin,
      );
    }
    return json({ ok: true, id, status: "pending" }, 201, origin);
  }

  if (requestMatch && req.method === "PATCH") {
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const action = String(body.action || "").trim();
    if (
      ["edit", "split", "cancel", "extend", "early_return"].includes(action)
    ) {
      if (actor.role === "staff" && action !== "edit")
        return json(
          {
            error:
              "تتطلب هذه العملية موافقة إدارية؛ لا يمكن تعديل إجازة معتمدة مباشرة",
          },
          403,
          origin,
        );
      const request = await env.DB.prepare(
        "SELECT * FROM hr_leave_requests WHERE id=? LIMIT 1",
      )
        .bind(requestMatch[1])
        .first<any>();
      if (!request) return json({ error: "الطلب غير موجود" }, 404, origin);
      if (actor.role === "staff" && request.employee_id !== actor.id)
        return json({ error: "غير مصرح" }, 403, origin);
      if (!admin(actor) && actor.role !== "staff")
        return json({ error: "غير مصرح" }, 403, origin);
      if (
        actor.role !== "staff" &&
        !(await adminCanAccessEmployee(env, actor, String(request.employee_id)))
      )
        return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
      const key = lifecycleKey(body.idempotencyKey);
      if (!key) return json({ error: "مفتاح التكرار غير صحيح" }, 400, origin);
      if (action === "edit") {
        const editableReturnedRequest =
          String(request.status) === "returned" &&
          !request.actual_return_at &&
          !request.completed_at;
        if (
          String(request.status) !== "pending" &&
          !editableReturnedRequest
        )
          return json(
            { error: "لا يمكن تعديل الطلب بعد اتخاذ قرار بشأنه" },
            409,
            origin,
          );
        const previousEdit = await env.DB.prepare(
          "SELECT id,request_id FROM hr_leave_request_events WHERE idempotency_key=? LIMIT 1",
        )
          .bind(`edit:${key}`)
          .first<any>();
        if (previousEdit) {
          if (String(previousEdit.request_id) !== String(request.id))
            return json(
              { error: "مفتاح التكرار مستخدم لطلب آخر" },
              409,
              origin,
            );
          return json(
            {
              ok: true,
              id: request.id,
              status: request.status,
              idempotent: true,
            },
            200,
            origin,
          );
        }
        const leaveTypeId = String(
          body.leaveTypeId || request.leave_type_id,
        ).trim();
        const startAt = validIso(body.startAt);
        const endAt = validIso(body.endAt);
        const reason = String(body.reason ?? request.reason).trim();
        if (
          !leaveTypeId ||
          !startAt ||
          !endAt ||
          Date.parse(endAt) < Date.parse(startAt) ||
          !reason
        )
          return json({ error: "بيانات التعديل غير صحيحة" }, 400, origin);
        const [type, employee] = await Promise.all([
          env.DB.prepare(
            "SELECT id,min_request_minutes AS minRequestMinutes,max_request_minutes AS maxRequestMinutes,active,scope_type AS scopeType,scope_id AS scopeId FROM hr_leave_types WHERE id=? LIMIT 1",
          )
            .bind(leaveTypeId)
            .first<any>(),
          env.DB.prepare(
            "SELECT id,organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
          )
            .bind(request.employee_id)
            .first<any>(),
        ]);
        const adminScopeAllowed =
          actor.role === "staff" || actor.role === "owner"
            ? true
            : leaveTypeInAdminScope(
                type,
                await env.DB.prepare(
                  "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
                )
                  .bind(actor.id)
                  .first<any>()
                  .catch(() => null),
              );
        const minutes = await scheduledLeaveMinutes(
          env,
          request.employee_id,
          startAt,
          endAt,
        );
        if (
          !type?.active ||
          !employee ||
          !adminScopeAllowed ||
          !leaveTypeInEmployeeScope(type, employee) ||
          minutes < Number(type.minRequestMinutes || 1) ||
          (type.maxRequestMinutes != null &&
            minutes > Number(type.maxRequestMinutes))
        )
          return json(
            { error: "نوع الإجازة أو مدتها غير صالحة لهذا الموظف" },
            400,
            origin,
          );
        const overlap = await env.DB.prepare(
          "SELECT id FROM hr_leave_requests WHERE employee_id=? AND id<>? AND status IN ('pending','approved','extended') AND start_at < ? AND end_at > ? LIMIT 1",
        )
          .bind(request.employee_id, request.id, endAt, startAt)
          .first();
        if (overlap)
          return json({ error: "يتداخل التعديل مع إجازة أخرى" }, 409, origin);
        const timestamp = now();
        const updated = await env.DB.batch([
          env.DB.prepare(
            "UPDATE hr_leave_requests SET leave_type_id=?,start_at=?,end_at=?,requested_minutes=?,reason=?,status='pending',version=version+1,updated_at=? WHERE id=? AND status IN ('pending','returned') AND actual_return_at IS NULL AND completed_at IS NULL AND version=? AND NOT EXISTS (SELECT 1 FROM hr_leave_requests other WHERE other.employee_id=? AND other.id<>? AND other.status IN ('pending','approved','extended') AND other.start_at < ? AND other.end_at > ?)",
          ).bind(
            leaveTypeId,
            startAt,
            endAt,
            minutes,
            reason,
            timestamp,
            request.id,
            Number(request.version),
            request.employee_id,
            request.id,
            endAt,
            startAt,
          ),
          env.DB.prepare(
            "UPDATE hr_leave_approvals SET status='pending',decision_reason=NULL,decided_at=NULL WHERE request_id=?",
          ).bind(request.id),
          env.DB.prepare(
            "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=? AND version=?)",
          ).bind(
            uid(),
            request.id,
            request.status,
            "pending",
            "تم تعديل الطلب",
            actor.id,
            `edit:${key}`,
            timestamp,
            request.id,
            Number(request.version) + 1,
          ),
        ]);
        if (!updated[0]?.meta?.changes)
          return json(
            { error: "تعذر تعديل الطلب بسبب تعارض أو تغيير متزامن" },
            409,
            origin,
          );
        return json(
          {
            ok: true,
            id: request.id,
            status: "pending",
            requestedMinutes: minutes,
          },
          200,
          origin,
        );
      }
      const existing = await env.DB.prepare(
        "SELECT id,employee_id,leave_type_id,source_id FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1",
      )
        .bind(key)
        .first<any>();
      if (existing) {
        if (
          String(existing.employee_id) !== String(request.employee_id) ||
          String(existing.leave_type_id) !== String(request.leave_type_id) ||
          String(existing.source_id) !== String(request.id)
        )
          return json(
            { error: "مفتاح التكرار مستخدم لعملية إجازة أخرى" },
            409,
            origin,
          );
        return json(
          {
            ok: true,
            id: request.id,
            status: request.status,
            idempotent: true,
          },
          200,
          origin,
        );
      }
      const timestamp = now();

      if (action === "split") {
        const existingSplit = await env.DB.prepare(
          "SELECT id,parent_request_id,employee_id FROM hr_leave_requests WHERE idempotency_key=? LIMIT 1",
        )
          .bind(`split:${key}`)
          .first<any>();
        if (existingSplit) {
          if (
            String(existingSplit.parent_request_id) !== String(request.id) ||
            String(existingSplit.employee_id) !== String(request.employee_id)
          )
            return json(
              { error: "مفتاح التكرار مستخدم لتقسيم طلب آخر" },
              409,
              origin,
            );
          return json(
            {
              ok: true,
              id: request.id,
              childId: existingSplit.id,
              status: "partially_cancelled",
              idempotent: true,
            },
            200,
            origin,
          );
        }
        if (!["approved", "extended"].includes(String(request.status)))
          return json(
            { error: "لا يمكن تقسيم الطلب في حالته الحالية" },
            409,
            origin,
          );
        const splitAt = validIso(body.splitAt);
        if (
          !splitAt ||
          Date.parse(splitAt) <= Date.parse(request.start_at) ||
          Date.parse(splitAt) >= Date.parse(request.end_at)
        )
          return json(
            { error: "وقت التقسيم يجب أن يقع داخل فترة الطلب" },
            400,
            origin,
          );
        const firstMinutes = await scheduledLeaveMinutes(
          env,
          request.employee_id,
          request.start_at,
          splitAt,
        );
        const secondMinutes = await scheduledLeaveMinutes(
          env,
          request.employee_id,
          splitAt,
          request.end_at,
        );
        if (
          !firstMinutes ||
          !secondMinutes ||
          firstMinutes + secondMinutes !== Number(request.requested_minutes)
        )
          return json(
            { error: "تعذر تقسيم مدة الطلب حسب الجدول المعتمد" },
            409,
            origin,
          );
        const childId = uid(),
          timestamp = now();
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE hr_leave_requests SET end_at=?,requested_minutes=?,status='partially_cancelled',effective_end_at=?,version=version+1,updated_at=? WHERE id=? AND status IN ('approved','extended')",
          ).bind(splitAt, firstMinutes, splitAt, timestamp, request.id),
          env.DB.prepare(
            "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,parent_request_id,created_by,created_at,updated_at,approved_at) VALUES(?,?,?,?,?,?,?,'approved',?,1,?,?,?,?,?)",
          ).bind(
            childId,
            request.employee_id,
            request.leave_type_id,
            splitAt,
            request.end_at,
            secondMinutes,
            String(request.reason),
            `split:${key}`,
            request.id,
            request.created_by,
            timestamp,
            timestamp,
            request.approved_at || timestamp,
          ),
          env.DB.prepare(
            "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?)",
          ).bind(
            uid(),
            request.id,
            request.status,
            "partially_cancelled",
            "تقسيم طلب الإجازة",
            actor.id,
            `event:${key}`,
            timestamp,
          ),
          env.DB.prepare(
            "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?)",
          ).bind(
            uid(),
            childId,
            null,
            "approved",
            "الجزء الناتج عن تقسيم الطلب",
            actor.id,
            `child-event:${key}`,
            timestamp,
          ),
        ]);
        return json(
          {
            ok: true,
            id: request.id,
            childId,
            status: "partially_cancelled",
            firstMinutes,
            secondMinutes,
          },
          200,
          origin,
        );
      }

      if (action === "cancel") {
        if (!["approved", "extended"].includes(String(request.status)))
          return json(
            { error: "لا يمكن إلغاء الطلب في حالته الحالية" },
            409,
            origin,
          );
        const amount = Number(request.requested_minutes);
        const results = await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,b.employee_id,b.leave_type_id,?,b.closing_minutes+?,'restoration',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.closing_minutes >= 0 AND EXISTS (SELECT 1 FROM hr_leave_requests r WHERE r.id=? AND r.status IN ('approved','extended'))",
          ).bind(
            uid(),
            amount,
            amount,
            request.id,
            key,
            String(body.reason || "إلغاء الإجازة").trim(),
            actor.id,
            timestamp,
            timestamp,
            request.employee_id,
            request.leave_type_id,
            request.id,
          ),
          env.DB.prepare(
            "UPDATE hr_leave_balances SET restored_minutes=restored_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            amount,
            amount,
            timestamp,
            request.employee_id,
            request.leave_type_id,
            key,
            request.id,
          ),
          env.DB.prepare(
            "UPDATE hr_leave_requests SET status='cancelled',cancelled_at=?,effective_end_at=?,version=version+1,updated_at=? WHERE id=? AND status IN ('approved','extended') AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            timestamp,
            request.start_at,
            timestamp,
            request.id,
            key,
            request.id,
          ),
          env.DB.prepare(
            "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?, ?, 'cancelled',?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            uid(),
            request.id,
            request.status,
            String(body.reason || "إلغاء الإجازة").trim(),
            actor.id,
            `event:${key}`,
            timestamp,
            key,
            request.id,
          ),
        ]);
        if (!results[0]?.meta?.changes)
          return json(
            { error: "تعذر إلغاء الإجازة أو لا يوجد رصيد قابل للاستعادة" },
            409,
            origin,
          );
        return json(
          {
            ok: true,
            id: request.id,
            status: "cancelled",
            restoredMinutes: amount,
          },
          200,
          origin,
        );
      }

      if (!["approved", "extended"].includes(String(request.status)))
        return json(
          { error: "لا يمكن تعديل الطلب في حالته الحالية" },
          409,
          origin,
        );

      if (action === "extend") {
        const newEndAt = validIso(body.newEndAt);
        if (!newEndAt || Date.parse(newEndAt) <= Date.parse(request.end_at))
          return json(
            { error: "تاريخ نهاية التمديد يجب أن يكون بعد النهاية الحالية" },
            400,
            origin,
          );
        const overlap = await env.DB.prepare(
          "SELECT id FROM hr_leave_requests WHERE employee_id=? AND id<>? AND status IN ('pending','approved','extended') AND start_at < ? AND end_at > ? LIMIT 1",
        )
          .bind(request.employee_id, request.id, newEndAt, request.end_at)
          .first();
        if (overlap)
          return json({ error: "يتداخل التمديد مع إجازة أخرى" }, 409, origin);
        const additionalMinutes = await scheduledLeaveMinutes(
          env,
          request.employee_id,
          request.end_at,
          newEndAt,
        );
        if (!additionalMinutes)
          return json({ error: "مدة التمديد غير صحيحة" }, 400, origin);
        const results = await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,b.employee_id,b.leave_type_id,?,b.closing_minutes-?,'consumption',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.closing_minutes >= ? AND EXISTS (SELECT 1 FROM hr_leave_requests r WHERE r.id=? AND r.status IN ('approved','extended')) AND NOT EXISTS (SELECT 1 FROM hr_leave_requests overlapping WHERE overlapping.employee_id=? AND overlapping.id<>? AND overlapping.status IN ('pending','approved','extended') AND overlapping.start_at < ? AND overlapping.end_at > ?)",
          ).bind(
            uid(),
            -additionalMinutes,
            additionalMinutes,
            request.id,
            key,
            String(body.reason || "تمديد الإجازة").trim(),
            actor.id,
            timestamp,
            timestamp,
            request.employee_id,
            request.leave_type_id,
            additionalMinutes,
            request.id,
            request.employee_id,
            request.id,
            newEndAt,
            request.end_at,
          ),
          env.DB.prepare(
            "UPDATE hr_leave_balances SET consumed_minutes=consumed_minutes+?,closing_minutes=closing_minutes-?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            additionalMinutes,
            additionalMinutes,
            timestamp,
            request.employee_id,
            request.leave_type_id,
            key,
            request.id,
          ),
          env.DB.prepare(
            "UPDATE hr_leave_requests SET status='extended',end_at=?,requested_minutes=requested_minutes+?,version=version+1,updated_at=? WHERE id=? AND status IN ('approved','extended') AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            newEndAt,
            additionalMinutes,
            timestamp,
            request.id,
            key,
            request.id,
          ),
          env.DB.prepare(
            "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?, ?, 'extended',?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
          ).bind(
            uid(),
            request.id,
            request.status,
            String(body.reason || "تمديد الإجازة").trim(),
            actor.id,
            `event:${key}`,
            timestamp,
            key,
            request.id,
          ),
        ]);
        if (!results[0]?.meta?.changes)
          return json(
            { error: "الرصيد غير كافٍ أو تمت معالجة الطلب" },
            409,
            origin,
          );
        return json(
          {
            ok: true,
            id: request.id,
            status: "extended",
            additionalMinutes,
            endAt: newEndAt,
          },
          200,
          origin,
        );
      }

      const actualReturnAt = validIso(body.actualReturnAt);
      const currentEndAt = String(request.end_at);
      if (
        !actualReturnAt ||
        Date.parse(actualReturnAt) <= Date.parse(request.start_at) ||
        Date.parse(actualReturnAt) >= Date.parse(currentEndAt)
      )
        return json(
          { error: "وقت العودة المبكرة يجب أن يقع داخل فترة الإجازة" },
          400,
          origin,
        );
      const restoredMinutes = await scheduledLeaveMinutes(
        env,
        request.employee_id,
        actualReturnAt,
        currentEndAt,
      );
      if (!restoredMinutes)
        return json({ error: "مدة الاستعادة غير صحيحة" }, 400, origin);
      const results = await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,b.employee_id,b.leave_type_id,?,b.closing_minutes+?,'restoration',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND EXISTS (SELECT 1 FROM hr_leave_requests r WHERE r.id=? AND r.status IN ('approved','extended'))",
        ).bind(
          uid(),
          restoredMinutes,
          restoredMinutes,
          request.id,
          key,
          String(body.reason || "عودة مبكرة").trim(),
          actor.id,
          timestamp,
          timestamp,
          request.employee_id,
          request.leave_type_id,
          request.id,
        ),
        env.DB.prepare(
          "UPDATE hr_leave_balances SET restored_minutes=restored_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
        ).bind(
          restoredMinutes,
          restoredMinutes,
          timestamp,
          request.employee_id,
          request.leave_type_id,
          key,
          request.id,
        ),
        env.DB.prepare(
          "UPDATE hr_leave_requests SET status='returned',actual_return_at=?,effective_end_at=?,version=version+1,updated_at=? WHERE id=? AND status IN ('approved','extended') AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
        ).bind(
          actualReturnAt,
          actualReturnAt,
          timestamp,
          request.id,
          key,
          request.id,
        ),
        env.DB.prepare(
          "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?, ?, 'returned',?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.idempotency_key=? AND l.source_id=? )",
        ).bind(
          uid(),
          request.id,
          request.status,
          String(body.reason || "عودة مبكرة").trim(),
          actor.id,
          `event:${key}`,
          timestamp,
          key,
          request.id,
        ),
      ]);
      if (!results[0]?.meta?.changes)
        return json(
          { error: "تعذر تسجيل العودة المبكرة أو تمت معالجة الطلب" },
          409,
          origin,
        );
      return json(
        {
          ok: true,
          id: request.id,
          status: "returned",
          restoredMinutes,
          actualReturnAt,
        },
        200,
        origin,
      );
    }
    if (!admin(actor)) return json({ error: "غير مصرح" }, 403, origin);
    const approvalAction = String(body.action || "").trim();
    if (
      approvalAction === "delegate" &&
      !availableTables.has("hr_leave_approval_delegations")
    )
      return json(
        {
          error: "HR_SCHEMA_NOT_READY",
          message: "ترحيل تفويض الموافقات غير مطبق.",
          missingTables: ["hr_leave_approval_delegations"],
        },
        503,
        origin,
      );
    if (
      approvalAction === "escalate" &&
      !availableTables.has("hr_leave_approval_escalations")
    )
      return json(
        {
          error: "HR_SCHEMA_NOT_READY",
          message: "ترحيل تصعيد الموافقات غير مطبق.",
          missingTables: ["hr_leave_approval_escalations"],
        },
        503,
        origin,
      );
    if (
      approvalAction === "cancel_delegation" &&
      !availableTables.has("hr_leave_approval_delegations")
    )
      return json(
        {
          error: "HR_SCHEMA_NOT_READY",
          message: "ترحيل تفويض الموافقات غير مطبق.",
          missingTables: ["hr_leave_approval_delegations"],
        },
        503,
        origin,
      );
    const approvalRequest = await env.DB.prepare(
      "SELECT * FROM hr_leave_requests WHERE id=? AND status IN ('pending','returned') LIMIT 1",
    )
      .bind(requestMatch[1])
      .first<any>();
    if (!approvalRequest)
      return json({ error: "الطلب غير موجود أو تمت معالجته" }, 409, origin);
    if (
      !(await adminCanAccessEmployee(
        env,
        actor,
        String(approvalRequest.employee_id),
      ))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    let currentApproval = await env.DB.prepare(
      "SELECT * FROM hr_leave_approvals WHERE request_id=? AND status='pending' ORDER BY sequence LIMIT 1",
    )
      .bind(approvalRequest.id)
      .first<any>();
    if (!currentApproval)
      return json({ error: "لا توجد مرحلة موافقة معلقة" }, 409, origin);
    const activeDelegation = availableTables.has(
      "hr_leave_approval_delegations",
    )
      ? await env.DB.prepare(
          "SELECT id,from_approver_id AS fromApproverId,to_approver_id AS toApproverId,starts_at AS startsAt,ends_at AS endsAt FROM hr_leave_approval_delegations WHERE request_id=? AND approval_sequence=? AND status='active' ORDER BY created_at DESC LIMIT 1",
        )
          .bind(approvalRequest.id, currentApproval.sequence)
          .first<any>()
      : null;
    const actionReason = String(body.reason || "").trim();
    if (approvalAction === "cancel_delegation") {
      if (!actionReason)
        return json({ error: "سبب الإجراء مطلوب" }, 400, origin);
      if (!activeDelegation)
        return json({ error: "لا يوجد تفويض نشط لهذه المرحلة" }, 409, origin);
      if (
        actor.role !== "owner" &&
        String(activeDelegation.fromApproverId) !== actor.id
      )
        return json(
          { error: "إلغاء التفويض متاح للمفوِّض أو المالك فقط" },
          403,
          origin,
        );

      const revokedAt = now();
      const results = await env.DB.batch([
        env.DB.prepare(
          "UPDATE hr_leave_approval_delegations SET status='revoked' WHERE id=? AND status='active' AND EXISTS (SELECT 1 FROM hr_leave_approvals WHERE request_id=? AND sequence=? AND status='pending' AND approver_id=?)",
        ).bind(
          activeDelegation.id,
          approvalRequest.id,
          currentApproval.sequence,
          activeDelegation.toApproverId,
        ),
        env.DB.prepare(
          "UPDATE hr_leave_approvals SET approver_id=? WHERE request_id=? AND sequence=? AND status='pending' AND approver_id=? AND changes()>0",
        ).bind(
          activeDelegation.fromApproverId,
          approvalRequest.id,
          currentApproval.sequence,
          activeDelegation.toApproverId,
        ),
        env.DB.prepare(
          "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) SELECT ?,?,?,?,?,?,? WHERE changes()>0",
        ).bind(
          uid(),
          actor.id,
          String(actor.name || actor.id),
          "HR_LEAVE_APPROVAL_DELEGATION_REVOKED",
          `leave-request:${approvalRequest.id}`,
          JSON.stringify({
            delegationId: activeDelegation.id,
            approvalSequence: currentApproval.sequence,
            delegatedTo: activeDelegation.toApproverId,
            reason: actionReason,
          }),
          revokedAt,
        ),
      ]);
      if (Number(results[0]?.meta?.changes || 0) < 1)
        return json(
          { error: "تعذر إلغاء التفويض؛ ربما عولجت المرحلة بالتزامن" },
          409,
          origin,
        );
      return json(
        {
          ok: true,
          status: "delegation_revoked",
          approvalSequence: currentApproval.sequence,
          approverId: activeDelegation.fromApproverId,
        },
        200,
        origin,
      );
    }
    if (activeDelegation) {
      const checkedAt = Date.parse(now());
      const startsAt = Date.parse(String(activeDelegation.startsAt));
      const endsAt = activeDelegation.endsAt
        ? Date.parse(String(activeDelegation.endsAt))
        : null;
      if (
        !Number.isFinite(startsAt) ||
        (endsAt !== null && !Number.isFinite(endsAt))
      )
        return json(
          { error: "سجل التفويض يحتوي فترة غير صالحة؛ يلزم تدقيق إداري" },
          409,
          origin,
        );
      if (checkedAt < startsAt)
        return json({ error: "لم يبدأ وقت التفويض بعد" }, 403, origin);
      if (endsAt !== null && checkedAt >= endsAt) {
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE hr_leave_approval_delegations SET status='expired' WHERE id=? AND status='active'",
          ).bind(activeDelegation.id),
          env.DB.prepare(
            "UPDATE hr_leave_approvals SET approver_id=? WHERE request_id=? AND sequence=? AND status='pending' AND approver_id=?",
          ).bind(
            activeDelegation.fromApproverId,
            approvalRequest.id,
            currentApproval.sequence,
            activeDelegation.toApproverId,
          ),
        ]);
        currentApproval = await env.DB.prepare(
          "SELECT * FROM hr_leave_approvals WHERE request_id=? AND status='pending' ORDER BY sequence LIMIT 1",
        )
          .bind(approvalRequest.id)
          .first<any>();
        if (!currentApproval)
          return json({ error: "لا توجد مرحلة موافقة معلقة" }, 409, origin);
      } else if (
        String(activeDelegation.toApproverId) !== actor.id &&
        actor.role !== "owner"
      ) {
        return json(
          { error: "الموافقة مفوضة حالياً إلى حساب آخر" },
          403,
          origin,
        );
      }
    }
    if (
      currentApproval.approver_id &&
      currentApproval.approver_id !== actor.id &&
      actor.role !== "owner"
    )
      return json({ error: "هذا الطلب موجه لموافق آخر" }, 403, origin);
    if (
      ["delegate", "escalate", "return_for_edit"].includes(approvalAction) &&
      !actionReason
    )
      return json({ error: "سبب الإجراء مطلوب" }, 400, origin);
    if (approvalAction === "delegate") {
      const toApproverId = String(body.toApproverId || "").trim();
      if (!toApproverId || toApproverId === actor.id)
        return json({ error: "الموافق المفوض إليه غير صالح" }, 400, origin);
      const target = await env.DB.prepare(
        "SELECT id,role,active FROM admin_accounts WHERE id=? LIMIT 1",
      )
        .bind(toApproverId)
        .first<any>();
      if (
        !target ||
        Number(target.active) !== 1 ||
        String(target.role) !== String(currentApproval.approver_role) ||
        !(await adminCanAccessEmployee(
          env,
          { id: String(target.id), role: String(target.role) },
          String(approvalRequest.employee_id),
        ))
      )
        return json(
          { error: "الموافق المفوض إليه غير نشط أو خارج النطاق" },
          400,
          origin,
        );
      const startsAt = validIso(body.startsAt || now()),
        endsAt = validIso(body.endsAt);
      if (
        !startsAt ||
        (body.endsAt && !endsAt) ||
        (endsAt && Date.parse(endsAt) <= Date.parse(startsAt))
      )
        return json({ error: "فترة التفويض غير صحيحة" }, 400, origin);
      try {
        await env.DB.prepare(
          "INSERT INTO hr_leave_approval_delegations(id,request_id,approval_sequence,from_approver_id,to_approver_id,reason,starts_at,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        )
          .bind(
            uid(),
            approvalRequest.id,
            currentApproval.sequence,
            actor.id,
            toApproverId,
            actionReason,
            startsAt,
            endsAt,
            now(),
          )
          .run();
      } catch (error) {
        return json(
          { error: "يوجد تفويض نشط لهذه المرحلة" },
          409,
          origin,
        );
      }
      await env.DB.prepare(
        "UPDATE hr_leave_approvals SET approver_id=? WHERE request_id=? AND sequence=? AND status='pending'",
      )
        .bind(toApproverId, approvalRequest.id, currentApproval.sequence)
        .run();
      return json(
        {
          ok: true,
          status: "delegated",
          approvalSequence: currentApproval.sequence,
          toApproverId,
        },
        200,
        origin,
      );
    }
    if (approvalAction === "escalate") {
      const toRole = String(body.toRole || "owner").trim();
      if (
        toRole !== "owner" ||
        String(currentApproval.approver_role) === "owner"
      )
        return json({ error: "دور التصعيد غير صالح" }, 400, origin);
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO hr_leave_approval_escalations(id,request_id,approval_sequence,from_role,to_role,escalated_by,reason,created_at) VALUES(?,?,?,?,?,?,?,?)",
        ).bind(
          uid(),
          approvalRequest.id,
          currentApproval.sequence,
          currentApproval.approver_role,
          toRole,
          actor.id,
          actionReason,
          now(),
        ),
        env.DB.prepare(
          "UPDATE hr_leave_approvals SET approver_role='owner',approver_id=NULL WHERE request_id=? AND sequence=? AND status='pending'",
        ).bind(approvalRequest.id, currentApproval.sequence),
      ]);
      return json(
        {
          ok: true,
          status: "escalated",
          approvalSequence: currentApproval.sequence,
          toRole,
        },
        200,
        origin,
      );
    }
    if (approvalAction === "return_for_edit") {
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE hr_leave_requests SET status='returned',version=version+1,updated_at=? WHERE id=? AND status IN ('pending','returned')",
        ).bind(now(), approvalRequest.id),
        env.DB.prepare(
          "UPDATE hr_leave_approvals SET status='returned',decision_reason=?,decided_at=? WHERE request_id=? AND sequence=? AND status='pending'",
        ).bind(
          actionReason,
          now(),
          approvalRequest.id,
          currentApproval.sequence,
        ),
        env.DB.prepare(
          "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?)",
        ).bind(
          uid(),
          approvalRequest.id,
          approvalRequest.status,
          "returned",
          actionReason,
          actor.id,
          `request-returned:${approvalRequest.id}:${approvalRequest.version}`,
          now(),
        ),
      ]);
      return json(
        {
          ok: true,
          status: "returned",
          approvalSequence: currentApproval.sequence,
        },
        200,
        origin,
      );
    }
    const decision = String(body.status || "");
    if (decision !== "approved" && decision !== "rejected")
      return json({ error: "قرار غير صحيح" }, 400, origin);
    const request = approvalRequest;
    const timestamp = now();
    // An explicitly assigned approver is binding; manager role alone is not an override.
    if (actor.role !== "owner" && currentApproval.approver_role !== actor.role)
      return json(
        { error: "دورك لا يطابق مرحلة الموافقة الحالية" },
        403,
        origin,
      );
    if (currentApproval.approver_id && currentApproval.approver_id !== actor.id)
      return json({ error: "هذا الطلب موجه لموافق آخر" }, 403, origin);
    if (decision === "rejected") {
      const rejectionReason = String(body.reason || "").trim() || "تم الرفض";
      const rejected = await env.DB.batch([
        env.DB.prepare(
          `UPDATE hr_leave_requests
              SET status='rejected',version=version+1,updated_at=?
            WHERE id=? AND status='pending'
              AND EXISTS (
                SELECT 1 FROM hr_leave_approvals
                 WHERE request_id=? AND sequence=? AND status='pending'
              )`,
        ).bind(timestamp, request.id, request.id, currentApproval.sequence),
        env.DB.prepare(
          `UPDATE hr_leave_approvals
              SET status='rejected',decision_reason=?,approver_id=?,decided_at=?
            WHERE request_id=? AND sequence=? AND status='pending'
              AND EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=? AND status='rejected')`,
        ).bind(
          rejectionReason,
          actor.id,
          timestamp,
          request.id,
          currentApproval.sequence,
          request.id,
        ),
        env.DB.prepare(
          `INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at)
           SELECT ?,?,'pending','rejected',?,?,?,? WHERE changes()=1`,
        ).bind(
          uid(),
          request.id,
          rejectionReason,
          actor.id,
          `request-rejected:${request.id}:${request.version}`,
          timestamp,
        ),
      ]);
      if (!rejected[0]?.meta?.changes || !rejected[1]?.meta?.changes)
        return json({ error: "تمت معالجة الطلب بواسطة مستخدم آخر؛ حدّث البيانات قبل المحاولة." }, 409, origin);
      await notifyLeaveDecision(env, request, "rejected", rejectionReason);
      return json({ ok: true, status: "rejected" }, 200, origin);
    }
    const remainingApprovals = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM hr_leave_approvals WHERE request_id=? AND status='pending'",
    )
      .bind(request.id)
      .first<any>();
    if (Number(remainingApprovals?.count || 0) > 1) {
      const stageApproval = await env.DB.batch([
        env.DB.prepare(
          `UPDATE hr_leave_approvals
              SET status='approved',approver_id=COALESCE(approver_id,?),decided_at=?,decision_reason=?
            WHERE request_id=? AND sequence=? AND status='pending'
              AND EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=? AND status='pending')`,
        ).bind(
          actor.id,
          timestamp,
          String(body.reason || "تمت الموافقة على المرحلة").trim(),
          request.id,
          currentApproval.sequence,
          request.id,
        ),
        env.DB.prepare(
          `INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at)
           SELECT ?,?,'pending','pending',?,?,?,? WHERE changes()=1`,
        ).bind(
          uid(),
          request.id,
          `تم اعتماد المرحلة ${currentApproval.sequence}`,
          actor.id,
          `approval:${request.id}:${currentApproval.sequence}:${request.version}`,
          timestamp,
        ),
      ]);
      if (!stageApproval[0]?.meta?.changes)
        return json({ error: "تم اعتماد هذه المرحلة مسبقاً أو تغير الطلب؛ حدّث البيانات." }, 409, origin);
      return json(
        {
          ok: true,
          status: "pending",
          approvalSequence: currentApproval.sequence,
          awaitingNext: true,
        },
        200,
        origin,
      );
    }
    await env.DB.prepare(
      "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,substr(?,1,10),substr(?,1,10),0,0,?)",
    )
      .bind(
        request.employee_id,
        request.leave_type_id,
        request.start_at,
        request.end_at,
        timestamp,
      )
      .run();
    const ledgerId = uid(),
      key = `leave-consumption:${request.id}`;
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,b.employee_id,b.leave_type_id,? ,b.closing_minutes-?, 'consumption',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.closing_minutes >= ? AND EXISTS (SELECT 1 FROM hr_leave_requests r WHERE r.id=? AND r.status='pending')",
      ).bind(
        ledgerId,
        -request.requested_minutes,
        request.requested_minutes,
        request.id,
        key,
        `اعتماد طلب ${request.id}`,
        actor.id,
        timestamp,
        timestamp,
        request.employee_id,
        request.leave_type_id,
        request.requested_minutes,
        request.id,
      ),
      env.DB.prepare(
        "UPDATE hr_leave_balances SET consumed_minutes=consumed_minutes+?,closing_minutes=closing_minutes-?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.id=? AND l.idempotency_key=?)",
      ).bind(
        request.requested_minutes,
        request.requested_minutes,
        timestamp,
        request.employee_id,
        request.leave_type_id,
        ledgerId,
        key,
      ),
      env.DB.prepare(
        "UPDATE hr_leave_requests SET status='approved',version=version+1,approved_at=?,updated_at=? WHERE id=? AND status='pending' AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.id=? AND l.idempotency_key=?)",
      ).bind(timestamp, timestamp, request.id, ledgerId, key),
      env.DB.prepare(
        "UPDATE hr_leave_approvals SET status='approved',approver_id=?,decided_at=? WHERE request_id=? AND sequence=? AND status='pending' AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.id=? AND l.idempotency_key=?)",
      ).bind(
        actor.id,
        timestamp,
        request.id,
        currentApproval.sequence,
        ledgerId,
      ),
      env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?, 'pending','approved',?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.id=? AND l.idempotency_key=?)",
      ).bind(
        uid(),
        request.id,
        String(body.reason || "تمت الموافقة").trim(),
        actor.id,
        `request-approved:${request.id}:${request.version}`,
        timestamp,
        ledgerId,
        key,
      ),
    ]);
    if (!results[0]?.meta?.changes)
      return json(
        { error: "الرصيد غير كافٍ أو تمت معالجة الطلب" },
        409,
        origin,
      );
    await notifyLeaveDecision(env, request, "approved", String(body.reason || "").trim());
    return json({ ok: true, status: "approved", ledgerId }, 200, origin);
  }

  if (
    (path === "/api/hr/leave-balances/accrue" ||
      path === "/api/hr/leave-balances/rollover") &&
    req.method === "POST"
  ) {
    if (!admin(actor)) return json({ error: "غير مصرح" }, 403, origin);
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const employeeId = String(body.employeeId || "").trim();
    const leaveTypeId = String(body.leaveTypeId || "").trim();
    const key = lifecycleKey(body.idempotencyKey);
    const periodStart = String(body.periodStart || "").slice(0, 10);
    const periodEnd = String(body.periodEnd || "").slice(0, 10);
    if (
      !employeeId ||
      !leaveTypeId ||
      !key ||
      !/^\d{4}-\d{2}-\d{2}$/.test(periodStart) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) ||
      periodEnd < periodStart
    )
      return json({ error: "بيانات حركة الرصيد غير صحيحة" }, 400, origin);
    if (!(await adminCanAccessEmployee(env, actor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const [type, employee] = await Promise.all([
      env.DB.prepare(
        "SELECT id,carryover_limit_minutes AS carryoverLimitMinutes,max_balance_minutes AS maxBalanceMinutes,scope_type AS scopeType,scope_id AS scopeId FROM hr_leave_types WHERE id=? AND active=1 LIMIT 1",
      )
        .bind(leaveTypeId)
        .first<any>(),
      env.DB.prepare(
        "SELECT id,organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>(),
    ]);
    if (!type || !employee || !leaveTypeInEmployeeScope(type, employee))
      return json({ error: "نوع الإجازة غير متاح لهذا الموظف" }, 404, origin);
    if (actor.role !== "owner") {
      const adminScope = await env.DB.prepare(
        "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
      )
        .bind(actor.id)
        .first<any>()
        .catch(() => null);
      if (!leaveTypeInAdminScope(type, adminScope))
        return json({ error: "نوع الإجازة خارج نطاقك الإداري" }, 403, origin);
    }
    const timestamp = now();
    if (path.endsWith("/accrue")) {
      const amount = Number(body.amountMinutes);
      if (!Number.isInteger(amount) || amount <= 0)
        return json({ error: "قيمة الاستحقاق يجب أن تكون موجبة" }, 400, origin);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?, ?,0,0,?)",
      )
        .bind(employeeId, leaveTypeId, periodStart, periodEnd, timestamp)
        .run();
      const ledgerKey = `accrual:${key}`;
      const ledgerId = uid();
      const results = await env.DB.batch([
        env.DB.prepare(
          "INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes+?,'accrual',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=? AND (? IS NULL OR b.closing_minutes+? <= ?)",
        ).bind(
          ledgerId,
          employeeId,
          leaveTypeId,
          amount,
          amount,
          `accrual:${periodStart}`,
          ledgerKey,
          String(body.reason || "استحقاق دوري").trim(),
          actor.id,
          timestamp,
          timestamp,
          employeeId,
          leaveTypeId,
          periodStart,
          type.maxBalanceMinutes,
          amount,
          type.maxBalanceMinutes,
        ),
        env.DB.prepare(
          "UPDATE hr_leave_balances SET accrued_minutes=accrued_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE idempotency_key=? AND id=?)",
        ).bind(
          amount,
          amount,
          timestamp,
          employeeId,
          leaveTypeId,
          periodStart,
          ledgerKey,
          ledgerId,
        ),
      ]);
      if (!results[0]?.meta?.changes) {
        const existing = await env.DB.prepare(
          "SELECT id,employee_id,leave_type_id FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1",
        )
          .bind(ledgerKey)
          .first<any>();
        if (existing) {
          if (
            String(existing.employee_id) !== employeeId ||
            String(existing.leave_type_id) !== leaveTypeId
          )
            return json(
              { error: "مفتاح التكرار مستخدم لاستحقاق آخر" },
              409,
              origin,
            );
          return json(
            {
              ok: true,
              id: existing.id,
              idempotent: true,
              amountMinutes: amount,
            },
            200,
            origin,
          );
        }
        return json(
          { error: "الاستحقاق يتجاوز الحد الأعلى للرصيد أو تعذر تسجيله" },
          409,
          origin,
        );
      }
      return json({ ok: true, ledgerId, amountMinutes: amount }, 201, origin);
    }
    const fromStart = String(body.fromPeriodStart || "").slice(0, 10),
      fromEnd = String(body.fromPeriodEnd || "").slice(0, 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(fromStart) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(fromEnd) ||
      fromEnd < fromStart ||
      periodStart <= fromEnd
    )
      return json(
        { error: "الفترة السابقة أو الفترة الجديدة غير صحيحة" },
        400,
        origin,
      );
    const outKey = `rollover-out:${key}`,
      inKey = `rollover-in:${key}`;
    const priorOut = await env.DB.prepare(
      "SELECT id,employee_id,leave_type_id,source_id,amount_minutes FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1",
    )
      .bind(outKey)
      .first<any>();
    if (priorOut) {
      if (
        String(priorOut.employee_id) !== employeeId ||
        String(priorOut.leave_type_id) !== leaveTypeId ||
        String(priorOut.source_id) !== `rollover:${periodStart}`
      )
        return json({ error: "مفتاح التكرار مستخدم لترحيل آخر" }, 409, origin);
      const priorIn = await env.DB.prepare(
        "SELECT id,employee_id,leave_type_id FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1",
      )
        .bind(inKey)
        .first<any>();
      if (
        !priorIn ||
        String(priorIn.employee_id) !== employeeId ||
        String(priorIn.leave_type_id) !== leaveTypeId
      )
        return json(
          { error: "سجل الترحيل غير مكتمل؛ يلزم تدقيق الرصيد" },
          409,
          origin,
        );
      return json(
        {
          ok: true,
          idempotent: true,
          amountMinutes: Math.abs(Number(priorOut.amount_minutes)),
        },
        200,
        origin,
      );
    }
    const [source, target] = await Promise.all([
      env.DB.prepare(
        "SELECT closing_minutes AS closingMinutes,period_end AS periodEnd FROM hr_leave_balances WHERE employee_id=? AND leave_type_id=? AND period_start=? LIMIT 1",
      )
        .bind(employeeId, leaveTypeId, fromStart)
        .first<any>(),
      env.DB.prepare(
        "SELECT closing_minutes AS closingMinutes FROM hr_leave_balances WHERE employee_id=? AND leave_type_id=? AND period_start=? LIMIT 1",
      )
        .bind(employeeId, leaveTypeId, periodStart)
        .first<any>(),
    ]);
    if (!source || String(source.periodEnd) !== fromEnd)
      return json({ error: "الفترة المصدر لا تطابق سجل الرصيد" }, 409, origin);
    const available = Math.max(0, Number(source.closingMinutes || 0));
    const carryoverCap =
      type.carryoverLimitMinutes == null
        ? available
        : Math.max(0, Number(type.carryoverLimitMinutes));
    const maxBalanceCapacity =
      type.maxBalanceMinutes == null
        ? available
        : Math.max(
            0,
            Number(type.maxBalanceMinutes) -
              Number(target?.closingMinutes || 0),
          );
    const amount = Math.min(available, carryoverCap, maxBalanceCapacity);
    if (!amount)
      return json({ ok: true, amountMinutes: 0, noOp: true }, 200, origin);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?, ?,0,0,?)",
    )
      .bind(employeeId, leaveTypeId, periodStart, periodEnd, timestamp)
      .run();
    const outId = uid(),
      inId = uid();
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes-?,'expiry',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=? AND b.closing_minutes>=?",
      ).bind(
        outId,
        employeeId,
        leaveTypeId,
        -amount,
        amount,
        `rollover:${periodStart}`,
        outKey,
        "ترحيل الرصيد إلى فترة جديدة",
        actor.id,
        timestamp,
        timestamp,
        employeeId,
        leaveTypeId,
        fromStart,
        amount,
      ),
      env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes+?,'accrual',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=?",
      ).bind(
        inId,
        employeeId,
        leaveTypeId,
        amount,
        amount,
        `rollover:${periodStart}`,
        inKey,
        "ترحيل الرصيد من فترة سابقة",
        actor.id,
        timestamp,
        timestamp,
        employeeId,
        leaveTypeId,
        periodStart,
      ),
      env.DB.prepare(
        "UPDATE hr_leave_balances SET closing_minutes=closing_minutes-?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)",
      ).bind(
        amount,
        timestamp,
        employeeId,
        leaveTypeId,
        fromStart,
        outId,
        outKey,
      ),
      env.DB.prepare(
        "UPDATE hr_leave_balances SET accrued_minutes=accrued_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)",
      ).bind(
        amount,
        amount,
        timestamp,
        employeeId,
        leaveTypeId,
        periodStart,
        inId,
        inKey,
      ),
    ]);
    if (!results[0]?.meta?.changes)
      return json(
        { ok: true, idempotent: true, amountMinutes: amount },
        200,
        origin,
      );
    return json(
      { ok: true, amountMinutes: amount, outLedgerId: outId, inLedgerId: inId },
      201,
      origin,
    );
  }

  if (path === "/api/hr/leave-balances/adjust" && req.method === "POST") {
    if (!admin(actor)) return json({ error: "غير مصرح" }, 403, origin);
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const employeeId = String(body.employeeId || "").trim();
    const leaveTypeId = String(body.leaveTypeId || "").trim();
    const amount = Number(body.amountMinutes);
    const key = lifecycleKey(body.idempotencyKey);
    const timezone = await systemTimeZone(env);
    const periodStart = String(
      body.periodStart || dateKey(new Date(), timezone),
    ).slice(0, 10);
    const periodEnd = String(
      body.periodEnd || `${periodStart.slice(0, 4)}-12-31`,
    ).slice(0, 10);
    const reason = String(body.reason || "").trim();
    if (
      !employeeId ||
      !leaveTypeId ||
      !Number.isInteger(amount) ||
      amount === 0 ||
      !key ||
      !/^\d{4}-\d{2}-\d{2}$/.test(periodStart) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) ||
      periodEnd < periodStart ||
      !reason
    )
      return json(
        { error: "بيانات حركة الرصيد غير صحيحة ويجب إدخال سبب وفترة صحيحة" },
        400,
        origin,
      );
    if (!(await adminCanAccessEmployee(env, actor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const [employee, type] = await Promise.all([
      env.DB.prepare(
        "SELECT id,organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
      )
        .bind(employeeId)
        .first<any>(),
      env.DB.prepare(
        "SELECT id,allow_negative AS allowNegative,max_balance_minutes AS maxBalanceMinutes,scope_type AS scopeType,scope_id AS scopeId FROM hr_leave_types WHERE id=? AND active=1 LIMIT 1",
      )
        .bind(leaveTypeId)
        .first<any>(),
    ]);
    if (!employee || !type || !leaveTypeInEmployeeScope(type, employee))
      return json({ error: "نوع الإجازة غير متاح لهذا الموظف" }, 404, origin);
    const timestamp = now();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?, ?,0,0,?)",
    )
      .bind(employeeId, leaveTypeId, periodStart, periodEnd, timestamp)
      .run();
    const ledgerId = uid();
    const maxBalance =
      type.maxBalanceMinutes == null ? null : Number(type.maxBalanceMinutes);
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,b.employee_id,b.leave_type_id,?,b.closing_minutes+?,'adjustment',NULL,?,?,?, ?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=? AND (?=1 OR b.closing_minutes+? >= 0) AND (? IS NULL OR b.closing_minutes+? <= ?)",
      ).bind(
        ledgerId,
        amount,
        amount,
        key,
        reason,
        actor.id,
        timestamp,
        timestamp,
        employeeId,
        leaveTypeId,
        periodStart,
        Number(type.allowNegative) === 1 ? 1 : 0,
        amount,
        maxBalance,
        amount,
        maxBalance,
      ),
      env.DB.prepare(
        "UPDATE hr_leave_balances SET closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger l WHERE l.id=? AND l.idempotency_key=?)",
      ).bind(
        amount,
        timestamp,
        employeeId,
        leaveTypeId,
        periodStart,
        ledgerId,
        key,
      ),
    ]);
    if (!results[0]?.meta?.changes) {
      const existing = await env.DB.prepare(
        "SELECT id,employee_id,leave_type_id,balance_after_minutes FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1",
      )
        .bind(key)
        .first<any>();
      if (existing) {
        if (
          existing.employee_id !== employeeId ||
          existing.leave_type_id !== leaveTypeId
        )
          return json(
            { error: "مفتاح التكرار مستخدم لحركة أخرى" },
            409,
            origin,
          );
        return json(
          {
            ok: true,
            id: existing.id,
            idempotent: true,
            balanceAfterMinutes: existing.balance_after_minutes,
          },
          200,
          origin,
        );
      }
      return json(
        { error: "الحركة تتجاوز حدود الرصيد المسموح أو تعذر تسجيلها" },
        409,
        origin,
      );
    }
    return json({ ok: true, ledgerId, amountMinutes: amount }, 201, origin);
  }

  if (path === "/api/hr/leave-balances" && req.method === "GET") {
    const employeeId = String(
      url.searchParams.get("employeeId") ||
        (actor.role === "staff" ? actor.id : ""),
    ).trim();
    if (!employeeId || (actor.role === "staff" && employeeId !== actor.id))
      return json(
        { error: "حدد الموظف المسموح بالوصول إلى رصيده" },
        403,
        origin,
      );
    if (
      actor.role !== "staff" &&
      (!admin(actor) || !(await adminCanAccessEmployee(env, actor, employeeId)))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const rows = await env.DB.prepare(
      "SELECT * FROM hr_leave_balances WHERE employee_id=? ORDER BY period_end DESC",
    )
      .bind(employeeId)
      .all();
    return json(rows.results || [], 200, origin);
  }

  if (path === "/api/hr/reports/leave" && req.method === "GET") {
    if (!admin(actor)) return json({ error: "غير مصرح" }, 403, origin);
    const from = String(url.searchParams.get("from") || "").trim();
    const to = String(url.searchParams.get("to") || "").trim();
    const employeeId = String(url.searchParams.get("employeeId") || "").trim();
    const leaveTypeId = String(url.searchParams.get("leaveTypeId") || "").trim();
    const validDay = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(value + "T00:00:00.000Z");
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!validDay(from) || !validDay(to) || to < from ||
        Date.parse(to + "T00:00:00.000Z") - Date.parse(from + "T00:00:00.000Z") > 3660 * 86400000) {
      return json({ error: "حدد فترة صحيحة لا تتجاوز عشر سنوات" }, 400, origin);
    }
    if (employeeId && !(await adminCanAccessEmployee(env, actor, employeeId))) {
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    }
    if (leaveTypeId) {
      const selectedLeaveType = await env.DB.prepare(
        "SELECT id,scope_type AS scopeType,scope_id AS scopeId,active FROM hr_leave_types WHERE id=? LIMIT 1",
      ).bind(leaveTypeId).first<any>();
      if (!selectedLeaveType || Number(selectedLeaveType.active) !== 1)
        return json({ error: "نوع الإجازة غير موجود أو غير فعال" }, 404, origin);
      if (actor.role !== "owner") {
        const adminScope = await env.DB.prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        ).bind(actor.id).first<any>();
        if (!leaveTypeInAdminScope(selectedLeaveType, adminScope))
          return json({ error: "نوع الإجازة خارج نطاقك الإداري" }, 403, origin);
      }
    }
    const requiredReportTables = ["request_time_intervals", "request_review_audit"];
    const reportTableRows = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${requiredReportTables.map(() => "?").join(",")})`,
    ).bind(...requiredReportTables).all<{ name: string }>();
    const existingReportTables = new Set((reportTableRows.results || []).map((row) => String(row.name)));
    const missingReportTables = requiredReportTables.filter((name) => !existingReportTables.has(name));
    if (missingReportTables.length) {
      return json({
        error: "HR_REPORT_SCHEMA_NOT_READY",
        message: "يلزم تطبيق ترحيلات تقارير الأذونات قبل عرض التقرير.",
        missingTables: missingReportTables,
      }, 503, origin);
    }
    const leaveColumns = await env.DB.prepare("PRAGMA table_info(hr_leave_requests)").all<{ name: string }>();
    const missingReportColumns = ["completed_at"].filter((name) =>
      !(leaveColumns.results || []).some((column) => column.name === name),
    );
    if (missingReportColumns.length) {
      return json({
        error: "HR_REPORT_SCHEMA_NOT_READY",
        message: "يلزم تطبيق ترحيل إكمال الإجازات قبل عرض الحالات النهائية.",
        missingColumns: missingReportColumns,
      }, 503, origin);
    }
    const scopePredicate = actor.role === "owner"
      ? "1=1"
      : "EXISTS (SELECT 1 FROM admin_accounts a WHERE a.id=? AND a.active=1 AND a.organization_id=e.organization_id AND (a.branch_id IS NULL OR a.branch_id=e.branch_id) AND (a.department_id IS NULL OR a.department_id=e.department_id))";
    const scopedBindings: unknown[] = actor.role === "owner" ? [] : [actor.id];
    const employeePredicate = employeeId ? " AND e.id=?" : "";
    const employeeBindings: unknown[] = employeeId ? [employeeId] : [];
    const reportTimezone = await systemTimeZone(env);
    const rangeStart = startOfLocalDay(from, reportTimezone).toISOString();
    const rangeEndExclusive = endOfLocalDay(to, reportTimezone).toISOString();
    const rangeStartMs = Date.parse(rangeStart);
    const rangeEndMs = Date.parse(rangeEndExclusive);
    const limit = 5000;
    const requestRows = await env.DB.prepare(
      `SELECT r.id,r.employee_id,r.leave_type_id,r.start_at,r.end_at,r.effective_end_at,r.actual_return_at,r.completed_at,r.requested_minutes,r.reason,r.status,r.created_at,r.updated_at,r.approved_at,e.name AS employeeName,e.job_number AS jobNumber,e.organization_id AS organizationId,e.branch_id AS branchId,e.department_id AS departmentId,t.name AS leaveTypeName,t.code AS leaveTypeCode,t.paid AS paid FROM hr_leave_requests r JOIN employees e ON e.id=r.employee_id JOIN hr_leave_types t ON t.id=r.leave_type_id WHERE r.start_at<? AND COALESCE(r.effective_end_at,r.end_at)>=? AND ${scopePredicate}${employeePredicate} AND (?='' OR r.leave_type_id=?) ORDER BY r.start_at DESC,r.id LIMIT ?`,
    ).bind(rangeEndExclusive, rangeStart, ...scopedBindings, ...employeeBindings, leaveTypeId, leaveTypeId, limit + 1).all();
    const balanceRows = await env.DB.prepare(
      `SELECT b.employee_id AS employeeId,e.name AS employeeName,e.job_number AS jobNumber,t.id AS leaveTypeId,t.name AS leaveTypeName,t.code AS leaveTypeCode,t.paid AS paid,b.period_start AS periodStart,b.period_end AS periodEnd,b.opening_minutes AS openingMinutes,b.accrued_minutes AS accruedMinutes,b.consumed_minutes AS consumedMinutes,b.restored_minutes AS restoredMinutes,b.closing_minutes AS closingMinutes,b.version,b.updated_at AS updatedAt FROM hr_leave_balances b JOIN employees e ON e.id=b.employee_id JOIN hr_leave_types t ON t.id=b.leave_type_id WHERE b.period_start<=? AND b.period_end>=? AND ${scopePredicate}${employeePredicate} AND (?='' OR b.leave_type_id=?) ORDER BY e.name,t.name,b.period_start LIMIT ?`,
    ).bind(to, from, ...scopedBindings, ...employeeBindings, leaveTypeId, leaveTypeId, limit + 1).all();
    const ledgerRows = await env.DB.prepare(
      `SELECT l.id,l.employee_id AS employeeId,e.name AS employeeName,e.job_number AS jobNumber,l.leave_type_id AS leaveTypeId,t.name AS leaveTypeName,t.code AS leaveTypeCode,l.amount_minutes AS amountMinutes,l.balance_after_minutes AS balanceAfterMinutes,l.event_type AS eventType,l.source_id AS sourceId,l.reason,l.actor_id AS actorId,l.occurred_at AS occurredAt FROM hr_leave_ledger l JOIN employees e ON e.id=l.employee_id JOIN hr_leave_types t ON t.id=l.leave_type_id WHERE l.occurred_at>=? AND l.occurred_at<? AND ${scopePredicate}${employeePredicate} AND (?='' OR l.leave_type_id=?) ORDER BY l.occurred_at DESC,l.id LIMIT ?`,
    ).bind(rangeStart, rangeEndExclusive, ...scopedBindings, ...employeeBindings, leaveTypeId, leaveTypeId, limit + 1).all();
    const permissionRows = await env.DB.prepare(
      `SELECT i.id,i.request_id AS requestId,i.employee_id AS employeeId,e.name AS employeeName,e.job_number AS jobNumber,i.start_at AS startAt,i.end_at AS endAt,i.timezone,a.decision,a.reviewer_id AS reviewerId,a.reviewed_at AS reviewedAt FROM request_time_intervals i JOIN employees e ON e.id=i.employee_id LEFT JOIN request_review_audit a ON a.request_id=i.request_id WHERE i.start_at<? AND i.end_at>? AND ${scopePredicate}${employeePredicate} ORDER BY i.start_at DESC,i.id LIMIT ?`,
    ).bind(rangeEndExclusive, rangeStart, ...scopedBindings, ...employeeBindings, limit + 1).all();
    const requests = requestRows.results || [];
    const balances = balanceRows.results || [];
    const movements = ledgerRows.results || [];
    const permissions = permissionRows.results || [];
    const total = (key: string, rows: any[]) => rows.reduce((sum, row) => sum + Number(row[key] || 0), 0);
    const permissionIntervalsByEmployee = new Map<string, Array<{ start: number; end: number }>>();
    for (const row of permissions as any[]) {
      if (row.decision !== "approved") continue;
      const start = Date.parse(String(row.startAt || ""));
      const end = Date.parse(String(row.endAt || ""));
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const clippedStart = Math.max(start, rangeStartMs);
      const clippedEnd = Math.min(end, rangeEndMs);
      if (clippedEnd <= clippedStart) continue;
      const employeeKey = String(row.employeeId);
      const intervals = permissionIntervalsByEmployee.get(employeeKey) || [];
      intervals.push({ start: clippedStart, end: clippedEnd });
      permissionIntervalsByEmployee.set(employeeKey, intervals);
    }
    const permissionMinutes = [...permissionIntervalsByEmployee.values()].reduce((totalMinutes, intervals) => {
      intervals.sort((left, right) => left.start - right.start || left.end - right.end);
      let mergedStart = -1;
      let mergedEnd = -1;
      let minutes = 0;
      for (const interval of intervals) {
        if (mergedStart < 0) {
          mergedStart = interval.start;
          mergedEnd = interval.end;
        } else if (interval.start <= mergedEnd) {
          mergedEnd = Math.max(mergedEnd, interval.end);
        } else {
          minutes += Math.ceil((mergedEnd - mergedStart) / 60000);
          mergedStart = interval.start;
          mergedEnd = interval.end;
        }
      }
      if (mergedStart >= 0) minutes += Math.ceil((mergedEnd - mergedStart) / 60000);
      return totalMinutes + minutes;
    }, 0);
    const completed = requests.filter((row: any) => row.status === "returned" && !!row.completed_at);
    const earlyReturned = requests.filter((row: any) => row.status === "returned" && !!row.actual_return_at);
    const returnedForEdit = requests.filter((row: any) => row.status === "returned" && !row.completed_at && !row.actual_return_at);
    return json({
      period: { from, to },
      generatedAt: now(),
      truncated: [requests, balances, movements, permissions].some((rows) => rows.length > limit),
      summary: {
        requests: requests.length,
        pending: requests.filter((row: any) => row.status === "pending").length,
        approved: requests.filter((row: any) => ["approved", "extended"].includes(String(row.status))).length,
        completed: completed.length,
        earlyReturned: earlyReturned.length,
        returnedForEdit: returnedForEdit.length,
        rejected: requests.filter((row: any) => row.status === "rejected").length,
        cancelled: requests.filter((row: any) => ["cancelled", "partially_cancelled"].includes(String(row.status))).length,
        requestedMinutes: total("requested_minutes", requests),
        balanceRows: balances.length,
        closingBalanceMinutes: total("closingMinutes", balances),
        accruedMinutes: total("accruedMinutes", balances),
        consumedMinutes: total("consumedMinutes", balances),
        restoredMinutes: total("restoredMinutes", balances),
        permissionIntervals: permissions.length,
        approvedPermissionIntervals: permissions.filter((row: any) => row.decision === "approved").length,
        pendingPermissionIntervals: permissions.filter((row: any) => !row.decision).length,
        rejectedPermissionIntervals: permissions.filter((row: any) => row.decision === "rejected").length,
        permissionMinutes,
      },
      requests,
      balances,
      movements,
      permissions,
    }, 200, origin);
  }

  return json({ error: "المسار غير موجود" }, 404, origin);
}
