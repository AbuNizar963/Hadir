/**
 * HTTP surface for the enterprise attendance engine.
 *
 * The routes are additive: they do not replace `/api/attendance` or the daily
 * report endpoints. Until the shadow-parity phase is signed off, the legacy
 * endpoints remain the production write path.
 */
import { CONTRACT_VERSION, DEFAULT_POLICY, ENGINE_VERSION } from "./types";
import { dayKey, isDateKey, isValidTimeZone } from "./time";
import {
  dailyRosterApprovalDeadline,
  dailyRosterEmployeeIds,
  dailyRosterSnapshot,
} from "../daily-roster-approval";
import {
  appendEmployeeLifecycleEvent,
  employeeStatusFromLifecycle,
  EMPLOYEE_LIFECYCLE_EVENT_TYPES,
  listEmployeeLifecycleEvents,
  listEmployeeLifecycleEventsForEmployees,
  resolveEmployeeStatusAt,
  appendTimeZoneChange,
  createScheduleAssignment,
  getEmployee,
  isValidDateRange,
  listEmployees,
  listEvaluations,
  listScheduleAssignments,
  listScheduleAssignmentsForEmployees,
  listTimeEvents,
  listTimeZoneHistory,
  logEnterpriseAudit,
  resolveTimeZoneAt,
  type EmployeeRecord,
} from "./repository";
import {
  buildCentralActivityReport,
  buildCentralDayStatus,
  buildCentralHoursReport,
  buildCentralShiftReport,
  calculateAttendanceThroughCentralEngine,
  correctAttendanceThroughCentralEngine,
  ingestAttendanceEventThroughCentralEngine,
} from "../attendance-engine-central";
import { evaluateEmployee, systemTimeZone, timeZoneResolver } from "./service";
import { applyCorrections } from "./corrections";
import { validateAttendancePolicy } from "./policies";
import { normalizeScheduleForAssignment } from "./schedules";
import { DEFAULT_SYSTEM_TIME_ZONE } from "../system-timezone";
import {
  getDailyRosterScheduleEligibleDates,
  validateDailyRosterEmployee,
} from "../daily-roster-eligibility";
import { listCorrections } from "./repository";
import { safeJsonStringify } from "./safe-json";
import {
  administratorCanAccessEmployee,
  listEmployeeIdsInScope,
} from "../organizational-scope";


type Actor = {
  id: string;
  name: string;
  role: "owner" | "manager" | "supervisor" | "staff";
};
type Env = { DB: D1Database; APP_TIMEZONE?: string };

const json = (data: unknown, status: number, origin: string) =>
  new Response(safeJsonStringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });

const canManage = (actor: Actor | null) =>
  !!actor && ["owner", "manager"].includes(actor.role);
const canRead = (actor: Actor | null) =>
  !!actor && ["owner", "manager", "supervisor", "staff"].includes(actor.role);

async function body(req: Request): Promise<any> {
  return req.json().catch(() => ({}));
}

function scopedEmployeeId(
  actor: Actor,
  requested: string | null,
): string | null {
  if (actor.role === "staff") return actor.id;
  return requested || null;
}

async function requireEmployee(
  env: Env,
  id: string,
): Promise<EmployeeRecord | null> {
  return getEmployee(env.DB, id);
}

async function canAccessEmployee(env: Env, actor: Actor, employeeId: string) {
  if (actor.role === "staff") return actor.id === employeeId;
  return administratorCanAccessEmployee(env.DB, actor, employeeId);
}

async function scopedEmployeeIds(
  env: Env,
  actor: Actor,
): Promise<Set<string> | null> {
  const ids = await listEmployeeIdsInScope(env.DB, actor);
  return ids === null ? null : new Set(ids || []);
}

type DailyRosterDocumentScope = {
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
};

async function dailyRosterActorScope(
  env: Env,
  actor: Actor,
): Promise<DailyRosterDocumentScope | null> {
  if (actor.role === "owner") return null;
  try {
    const row = await env.DB.prepare(
      "SELECT organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    ).bind(actor.id).first<DailyRosterDocumentScope>();
    if (!row?.organizationId) return null;
    return {
      organizationId: String(row.organizationId),
      branchId: row.branchId ? String(row.branchId) : null,
      departmentId: row.departmentId ? String(row.departmentId) : null,
    };
  } catch {
    return null;
  }
}

function dailyRosterDocumentWithinScope(
  documentScope: unknown,
  actorScope: DailyRosterDocumentScope | null,
): boolean {
  if (!actorScope || !documentScope || typeof documentScope !== "object")
    return false;
  const scope = documentScope as Record<string, unknown>;
  const organizationId = String(scope.organizationId || "");
  const branchId = scope.branchId ? String(scope.branchId) : null;
  const departmentId = scope.departmentId ? String(scope.departmentId) : null;
  if (!organizationId || organizationId !== actorScope.organizationId)
    return false;
  if (actorScope.branchId && branchId !== actorScope.branchId)
    return false;
  if (actorScope.departmentId && departmentId !== actorScope.departmentId)
    return false;
  return true;
}

function dailyRosterDocumentAccessible(
  snapshot: any,
  actor: Actor,
  allowedEmployeeIds: Set<string> | null,
  actorScope: DailyRosterDocumentScope | null,
): boolean {
  if (actor.role === "owner") return true;
  if (snapshot?.issuedScope !== undefined)
    return dailyRosterDocumentWithinScope(snapshot.issuedScope, actorScope);

  // Legacy immutable snapshots predate explicit issuer scope. Keep access for
  // non-empty snapshots only when every employee still resolves inside the
  // administrator's current scope; empty legacy snapshots fail closed.
  const rows = Array.isArray(snapshot?.assignments) ? snapshot.assignments : [];
  return !!allowedEmployeeIds && rows.length > 0 && rows.every((row: any) => {
    const employeeId = String(row?.employeeId || "").trim();
    return !!employeeId && allowedEmployeeIds.has(employeeId);
  });
}


/**
 * Read roster employee details in bounded groups to stay below D1's bind limit.
 */
export async function listDailyRosterEmployees(
  db: D1Database,
  employeeIds: string[],
): Promise<any[]> {
  const uniqueEmployeeIds = [
    ...new Set(employeeIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  const employeeRows: any[] = [];
  const batchSize = 96;

  for (let offset = 0; offset < uniqueEmployeeIds.length; offset += batchSize) {
    const batchIds = uniqueEmployeeIds.slice(offset, offset + batchSize);
    const placeholders = batchIds.map(() => "?").join(",");
    const batch = await db.prepare(
      `SELECT id,name,job_number AS jobNumber,phone,status,
              specialties_json AS specialtiesJson,schedule_type AS scheduleType,
              rotation_start_date AS rotationStartDate,work_start_time AS workStartTime,
              work_end_time AS workEndTime,rotation_days_on AS rotationDaysOn,
              rotation_days_off AS rotationDaysOff,work_days_json AS workDaysJson
         FROM employees WHERE id IN (${placeholders})`,
    ).bind(...batchIds).all<any>();
    employeeRows.push(...(batch.results || []));
  }

  return employeeRows;
}

function dailyRosterEligibility(
  employee: any | null | undefined,
  lifecycleEvents: any[],
  rosterDate: string,
  specialty: string,
  scheduleAssignments: any[] = [],
  timeZone = "UTC",
  precomputedScheduleEligibleDates?: ReadonlySet<string>,
  precomputedSpecialties?: readonly string[],
) {
  const employeeId = Object.prototype.hasOwnProperty.call(
    employee || {},
    "employeeRecordId",
  )
    ? employee?.employeeRecordId
    : employee?.id;
  if (!employeeId)
    return { ok: false as const, reason: "employee-missing" as const };
  const fallbackStatus: EmployeeRecord["status"] =
    employee.status === "active" ? "active"
      : employee.status === "suspended" ? "suspended"
        : "terminated";
  const effectiveStatus = employeeStatusFromLifecycle(
    lifecycleEvents,
    rosterDate,
    fallbackStatus,
  );
  return validateDailyRosterEmployee(
    { ...employee, status: effectiveStatus },
    specialty,
    rosterDate,
    scheduleAssignments,
    timeZone,
    precomputedScheduleEligibleDates,
    precomputedSpecialties,
  );
}

function dailyRosterEligibilityMessage(reason: string): string {
  if (reason === "employee-missing") return "الموظف غير موجود";
  if (reason === "employee-inactive") return "الموظف غير نشط في تاريخ المناوبة";
  if (reason === "specialty-mismatch") return "الموظف لا ينتمي إلى الاختصاص المحدد";
  return "الموظف غير مؤهل للدوام في التاريخ المحدد وفق جدول دوامه";
}

export async function handleEnterpriseApi(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "");
  if (
    !path.startsWith("/api/enterprise") &&
    path !== "/api/organizational-reference" &&
    !path.startsWith("/api/organizational-reference/")
  )
    return null;
  if (req.method === "OPTIONS")
    return new Response(null, {
      status: 204,
      headers: { "access-control-allow-origin": origin },
    });
  if (!canRead(actor)) return json({ error: "غير مصرح" }, 401, origin);
  const currentActor = actor as Actor;

  const rosterApprovalPath = "/api/enterprise/rosters/daily/approval";
  const rosterApprovalAction = path.match(
    /^\/api\/enterprise\/rosters\/daily\/approval\/(submit|approve|reject)$/,
  );
  if (path === rosterApprovalPath && req.method === "GET") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const month = String(url.searchParams.get("month") || "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      return json({ error: "الشهر غير صالح" }, 400, origin);
    const state = await env.DB.prepare(
      `SELECT roster_month AS rosterMonth,status,specialties_json AS specialtiesJson,
              snapshot_hash AS snapshotHash,deadline_at AS deadlineAt,
              submitted_at AS submittedAt,submitted_by AS submittedBy,
              approved_at AS approvedAt,approved_by AS approvedBy,
              rejected_at AS rejectedAt,rejected_by AS rejectedBy,
              rejection_reason AS rejectionReason,updated_at AS updatedAt
         FROM daily_roster_approval_state WHERE roster_month=? LIMIT 1`,
    ).bind(month).first<any>();
    let approvedSpecialties: string[];
    try {
      const parsed = state ? JSON.parse(String(state.specialtiesJson || "[]")) : [];
      approvedSpecialties = Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      approvedSpecialties = [];
    }
    let requestedSpecialties: string[] = [];
    const requestedSpecialtiesRaw = url.searchParams.get("specialties");
    if (requestedSpecialtiesRaw) {
      try {
        const parsed = JSON.parse(requestedSpecialtiesRaw);
        if (!Array.isArray(parsed)) throw new Error("invalid-specialties");
        requestedSpecialties = Array.from(
          new Set(parsed.map((value: unknown) => String(value || "").trim()).filter(Boolean)),
        ).sort();
      } catch {
        return json({ error: "قائمة الاختصاصات غير صالحة" }, 400, origin);
      }
    }
    const snapshot = await dailyRosterSnapshot(env.DB, month, approvedSpecialties);
    const requestedSnapshot = requestedSpecialties.length
      ? await dailyRosterSnapshot(env.DB, month, requestedSpecialties)
      : snapshot;
    const selectionChanged = Boolean(
      state &&
      requestedSpecialties.length &&
      JSON.stringify([...approvedSpecialties].sort()) !== JSON.stringify(requestedSpecialties),
    );
    const stale = Boolean(
      state &&
      (snapshot.hash !== String(state.snapshotHash || "") || selectionChanged),
    );
    const currentStatus = !state ? "draft" : stale ? "draft" : String(state.status);
    const deadlineTime = await env.DB.prepare(
      "SELECT deadline_time AS deadlineTime FROM notification_preferences WHERE event_key='roster_approval_late' LIMIT 1",
    ).first<{ deadlineTime: string }>();
    const deadlineAt = state?.deadlineAt || await dailyRosterApprovalDeadline(
      env.DB,
      month,
      String(deadlineTime?.deadlineTime || "18:00"),
      DEFAULT_SYSTEM_TIME_ZONE,
    );
    return json({
      month,
      status: currentStatus,
      stale,
      assignmentCount: requestedSnapshot.count,
      specialties: approvedSpecialties,
      deadlineAt,
      submittedAt: state?.submittedAt || null,
      approvedAt: state?.approvedAt || null,
      rejectedAt: state?.rejectedAt || null,
      rejectionReason: state?.rejectionReason || "",
    }, 200, origin);
  }

  if (rosterApprovalAction && req.method === "POST") {
    const action = rosterApprovalAction[1];
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    if ((action === "approve" || action === "reject") && currentActor.role !== "owner")
      return json({ error: "اعتماد أو رفض جدول المناوبات متاح للمالك فقط." }, 403, origin);
    const input = await body(req);
    const month = String(input.month || "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      return json({ error: "الشهر غير صالح" }, 400, origin);
    const currentState = await env.DB.prepare(
      "SELECT status,specialties_json AS specialtiesJson,snapshot_hash AS snapshotHash FROM daily_roster_approval_state WHERE roster_month=? LIMIT 1",
    ).bind(month).first<any>();
    let specialties: string[];
    if (action === "submit") {
      specialties = Array.isArray(input.specialties)
        ? Array.from(new Set(input.specialties.map((value: unknown) => String(value || "").trim()).filter(Boolean)))
        : [];
    } else {
      try {
        const parsed = currentState ? JSON.parse(String(currentState.specialtiesJson || "[]")) : [];
        specialties = Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        specialties = [];
      }
    }
    if (!specialties.length || specialties.some((value: string) => !value || value.length > 200))
      return json({ error: "حدد اختصاصاً واحداً على الأقل لاعتماد الجدول." }, 400, origin);
    const employeeIds = await dailyRosterEmployeeIds(
      env.DB,
      month,
      specialties,
    );
    if (!employeeIds.length)
      return json({ error: "لا يمكن إرسال جدول فارغ للاعتماد." }, 409, origin);
    const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
    if (allowedEmployeeIds) {
      for (const employeeId of employeeIds) {
        if (!allowedEmployeeIds.has(employeeId))
          return json({ error: "لا يمكنك اعتماد جدول يحتوي على موظفين خارج نطاقك الإداري." }, 403, origin);
      }
    }
    const snapshot = await dailyRosterSnapshot(env.DB, month, specialties);
    if (!snapshot.count)
      return json({ error: "لا توجد تكليفات في هذا الشهر." }, 409, origin);
    if (action === "submit") {
      if (
        currentState?.status === "approved" &&
        String(currentState.snapshotHash || "") === snapshot.hash
      )
        return json({ error: "هذا الجدول معتمد بالفعل ولم تتغير تكليفاته." }, 409, origin);
      const specialtiesRows = specialties;
      const preference = await env.DB.prepare(
        "SELECT deadline_time AS deadlineTime FROM notification_preferences WHERE event_key='roster_approval_late' LIMIT 1",
      ).first<{ deadlineTime: string }>();
      const deadlineAt = await dailyRosterApprovalDeadline(
        env.DB,
        month,
        String(preference?.deadlineTime || "18:00"),
        DEFAULT_SYSTEM_TIME_ZONE,
      );
      const submittedAt = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO daily_roster_approval_state
            (roster_month,status,specialties_json,snapshot_hash,deadline_at,
             submitted_at,submitted_by,approved_at,approved_by,rejected_at,
             rejected_by,rejection_reason,updated_at)
           VALUES(?,'pending',?,?,?,?,?,NULL,NULL,NULL,NULL,NULL,?)
           ON CONFLICT(roster_month) DO UPDATE SET
             status='pending',specialties_json=excluded.specialties_json,
             snapshot_hash=excluded.snapshot_hash,deadline_at=excluded.deadline_at,
             submitted_at=excluded.submitted_at,submitted_by=excluded.submitted_by,
             approved_at=NULL,approved_by=NULL,rejected_at=NULL,rejected_by=NULL,
             rejection_reason=NULL,updated_at=excluded.updated_at`,
        ).bind(month, JSON.stringify(specialtiesRows), snapshot.hash, deadlineAt, submittedAt, currentActor.id, submittedAt),
        env.DB.prepare(
          "INSERT INTO daily_roster_approval_events(id,roster_month,action,actor_id,actor_role,reason,snapshot_hash,created_at) VALUES(?,?,?,?,?,?,?,?)",
        ).bind(crypto.randomUUID(), month, "submitted", currentActor.id, currentActor.role, "", snapshot.hash, submittedAt),
      ]);
      return json({ ok: true, status: "pending", deadlineAt }, 200, origin);
    }
    if (!currentState || currentState.status !== "pending")
      return json({ error: "لا يوجد جدول بانتظار الاعتماد." }, 409, origin);
    if (String(currentState.snapshotHash || "") !== snapshot.hash)
      return json({ error: "تغيرت تكليفات الجدول بعد إرساله. أعد إرساله للاعتماد." }, 409, origin);
    const changedAt = new Date().toISOString();
    if (action === "approve") {
      const results = await env.DB.batch([
        env.DB.prepare(
          "UPDATE daily_roster_approval_state SET status='approved',approved_at=?,approved_by=?,rejected_at=NULL,rejected_by=NULL,rejection_reason=NULL,updated_at=? WHERE roster_month=? AND status='pending' AND snapshot_hash=?",
        ).bind(changedAt, currentActor.id, changedAt, month, snapshot.hash),
        env.DB.prepare(
          "INSERT INTO daily_roster_approval_events(id,roster_month,action,actor_id,actor_role,reason,snapshot_hash,created_at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1",
        ).bind(crypto.randomUUID(), month, "approved", currentActor.id, currentActor.role, "", snapshot.hash, changedAt),
      ]);
      if (Number(results[0]?.meta?.changes || 0) !== 1)
        return json({ error: "تغيرت حالة الاعتماد أثناء تنفيذ العملية." }, 409, origin);
      return json({ ok: true, status: "approved", approvedAt: changedAt }, 200, origin);
    }
    const reason = String(input.reason || "").trim().slice(0, 500);
    if (!reason)
      return json({ error: "سبب رفض الجدول مطلوب." }, 400, origin);
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE daily_roster_approval_state SET status='rejected',rejected_at=?,rejected_by=?,rejection_reason=?,approved_at=NULL,approved_by=NULL,updated_at=? WHERE roster_month=? AND status='pending' AND snapshot_hash=?",
      ).bind(changedAt, currentActor.id, reason, changedAt, month, snapshot.hash),
      env.DB.prepare(
        "INSERT INTO daily_roster_approval_events(id,roster_month,action,actor_id,actor_role,reason,snapshot_hash,created_at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1",
      ).bind(crypto.randomUUID(), month, "rejected", currentActor.id, currentActor.role, reason, snapshot.hash, changedAt),
    ]);
    if (Number(results[0]?.meta?.changes || 0) !== 1)
      return json({ error: "تغيرت حالة الاعتماد أثناء تنفيذ العملية." }, 409, origin);
    return json({ ok: true, status: "rejected", rejectedAt: changedAt }, 200, origin);
  }

  if (path === "/api/enterprise/contract" && req.method === "GET") {
    return json(
      {
        contractVersion: CONTRACT_VERSION,
        engineVersion: ENGINE_VERSION,
        defaultPolicy: DEFAULT_POLICY,
        eventTypes: [
          "CHECK_IN",
          "CHECK_OUT",
          "BREAK_START",
          "BREAK_END",
          "ADJUSTMENT",
        ],
        sources: [
          "WEB",
          "MOBILE",
          "DEVICE",
          "ADMIN",
          "VIP",
          "AUTO",
          "IMPORT",
          "CORRECTION",
        ],
        timezonePolicy: { ambiguous: "EARLIER", nonexistent: "SHIFT_FORWARD" },
      },
      200,
      origin,
    );
  }

  const requiredTables = [
    "raw_time_events",
    "event_corrections",
    "schedule_assignments",
    "timezone_history",
    "attendance_evaluations",
    "employee_lifecycle_events",
    "enterprise_audit_log",
  ];
  const tableRows = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${requiredTables.map(() => "?").join(",")})`,
  )
    .bind(...requiredTables)
    .all<{ name: string }>();
  const existingTables = new Set(
    (tableRows.results || []).map((row) => String(row.name)),
  );
  const missingTables = requiredTables.filter(
    (name) => !existingTables.has(name),
  );
  if (missingTables.length && !path.startsWith("/api/organizational-reference"))
    return json(
      {
        error: "ENTERPRISE_SCHEMA_NOT_READY",
        message: "لم تكتمل ترقية محرك الحضور المؤسسي في قاعدة البيانات.",
        missingTables,
      },
      503,
      origin,
    );

  const lifecycleTriggers = [
    "employee_lifecycle_immutable_update",
    "employee_lifecycle_immutable_delete",
  ];
  const triggerRows = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (${lifecycleTriggers.map(() => "?").join(",")})`,
  )
    .bind(...lifecycleTriggers)
    .all<{ name: string }>();
  const existingLifecycleTriggers = new Set(
    (triggerRows.results || []).map((row) => String(row.name)),
  );
  const missingLifecycleTriggers = lifecycleTriggers.filter(
    (name) => !existingLifecycleTriggers.has(name),
  );
  if (
    missingLifecycleTriggers.length &&
    !path.startsWith("/api/organizational-reference")
  )
    return json(
      {
        error: "EMPLOYEE_LIFECYCLE_SCHEMA_NOT_READY",
        message: "سجل دورة الموظف غير محمي بعد من التعديل أو الحذف.",
        missingTriggers: missingLifecycleTriggers,
      },
      503,
      origin,
    );

  // ---- daily official roster --------------------------------------------
  // This is intentionally separate from schedule_assignments: it describes
  // the signed, printable duty roster for a calendar day and never rewrites
  // historical attendance schedules.
  if (path === "/api/enterprise/rosters/daily/documents" && req.method === "POST") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
    const input = await body(req);
    const month = String(input.month || "").trim();
    const specialty = String(input.specialty || "").trim();
    const hasSpecialties = input.specialties !== undefined;
    const specialties = hasSpecialties && Array.isArray(input.specialties)
      ? input.specialties.map((value: unknown) => String(value || "").trim())
      : [];
    if (
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      specialty.length > 200 ||
      (hasSpecialties && (!Array.isArray(input.specialties) || specialties.length === 0 || specialties.some((value: string) => !value || value.length > 200)))
    )
      return json({ error: "الشهر أو الاختصاص غير صالح" }, 400, origin);
    const allowedSpecialties = hasSpecialties
      ? new Set<string>(specialties)
      : specialty
        ? new Set<string>([specialty])
        : null;
    const dailyPages = input.dailyPages === true;
    if (input.dailyPages !== undefined && typeof input.dailyPages !== "boolean")
      return json({ error: "قيمة dailyPages غير صالحة" }, 400, origin);

    const [yearText, monthText] = month.split("-");
    const lastDate = new Date(0);
    lastDate.setUTCFullYear(Number(yearText), Number(monthText), 0);
    const lastDay = lastDate.getUTCDate();
    const start = `${month}-01`;
    const end = `${month}-${String(lastDay).padStart(2, "0")}`;
    const requestedRows = input.assignments;
    if (requestedRows !== undefined && !Array.isArray(requestedRows))
      return json({ error: "قائمة المناوبات غير صالحة" }, 400, origin);
    const requestedKeys = requestedRows === undefined ? null : new Set<string>();
    const matchedRequestedKeys = new Set<string>();
    if (Array.isArray(requestedRows)) {
      for (const row of requestedRows as Array<Record<string, unknown>>) {
        const rowDate = String(row?.rosterDate || "").trim();
        const rowEmployeeId = String(row?.employeeId || "").trim();
        const rowSpecialty = String(row?.specialty || specialty).trim();
        if (!isDateKey(rowDate) || rowDate.slice(0, 7) !== month || !rowEmployeeId || !rowSpecialty || rowSpecialty.length > 200)
          return json({ error: "أحد صفوف المناوبة غير صالح أو خارج الشهر المحدد" }, 400, origin);
        if (allowedSpecialties && !allowedSpecialties.has(rowSpecialty))
          return json({ error: "اختصاص أحد الصفوف خارج الاختصاصات المحددة" }, 400, origin);
        if (allowedEmployeeIds && !allowedEmployeeIds.has(rowEmployeeId))
          return json({ error: "لا يمكنك إصدار وثيقة تتضمن موظفاً خارج نطاقك" }, 403, origin);
        requestedKeys!.add(`${rowDate}\u0000${rowSpecialty}\u0000${rowEmployeeId}`);
      }
    }

    const result = await env.DB.prepare(
      `SELECT r.id,r.roster_date AS rosterDate,r.specialty,r.employee_id AS employeeId,
              r.position,e.phone AS phone,r.notes,r.sort_order AS sortOrder,
              e.name AS employeeName,e.job_number AS jobNumber,e.job_role AS jobRole,
              e.id AS employeeRecordId,e.status AS status,e.specialties_json AS specialtiesJson,
              e.schedule_type AS scheduleType,e.rotation_start_date AS rotationStartDate,
              e.work_start_time AS workStartTime,e.work_end_time AS workEndTime,
              e.rotation_days_on AS rotationDaysOn,e.rotation_days_off AS rotationDaysOff,
              e.work_days_json AS workDaysJson
         FROM daily_roster_assignments r
         LEFT JOIN employees e ON e.id=r.employee_id
        WHERE r.roster_date>=? AND r.roster_date<=?
        ORDER BY r.roster_date,r.specialty,r.sort_order,r.created_at`,
    )
      .bind(start, end)
      .all<any>();
    const selectedRows = (result.results || []).filter((row: any) => {
      const key = `${row.rosterDate}\u0000${row.specialty}\u0000${row.employeeId}`;
      return (!allowedSpecialties || allowedSpecialties.has(String(row.specialty)))
        && (!requestedKeys || requestedKeys.has(key));
    });
    for (const row of selectedRows) {
      if (allowedEmployeeIds && !allowedEmployeeIds.has(String(row.employeeId)))
        return json({ error: "لا يمكنك إصدار وثيقة تتضمن موظفاً خارج نطاقك" }, 403, origin);
    }
    const selectedEmployeeIds = [...new Set(selectedRows.map((row: any) => String(row.employeeId || "")).filter(Boolean))];
    const [lifecycleByEmployee, schedulesByEmployee, rosterTimeZone] =
      await Promise.all([
        listEmployeeLifecycleEventsForEmployees(env.DB, selectedEmployeeIds),
        listScheduleAssignmentsForEmployees(env.DB, selectedEmployeeIds),
        systemTimeZone(env),
      ]);
    const assignments: any[] = [];
    for (const row of selectedRows) {
      const key = `${row.rosterDate}\u0000${row.specialty}\u0000${row.employeeId}`;
      const eligibility = dailyRosterEligibility(
        row,
        lifecycleByEmployee[String(row.employeeId)] || [],
        String(row.rosterDate),
        String(row.specialty),
        schedulesByEmployee[String(row.employeeId)] || [],
        rosterTimeZone,
      );
      if (eligibility.ok === false)
        return json({ error: dailyRosterEligibilityMessage(eligibility.reason) }, 409, origin);
      assignments.push(row);
      matchedRequestedKeys.add(key);
    }
    if (requestedKeys && [...requestedKeys].some((key) => !matchedRequestedKeys.has(key)))
      return json({ error: "أحد صفوف الإصدار غير موجود في سجل المناوبات" }, 404, origin);
    if (!assignments.length && !dailyPages)
      return json({ error: "لا يمكن إصدار وثيقة دون مناوبات مسجلة ضمن النطاق المحدد" }, 409, origin);

    const snapshotSpecialties = allowedSpecialties ? [...allowedSpecialties] : [];
    const documentSpecialty = allowedSpecialties ? snapshotSpecialties.join(", ") : "";
    const template = input.template && typeof input.template === "object" && !Array.isArray(input.template)
      ? input.template
      : {};
    const branding = input.branding && typeof input.branding === "object" && !Array.isArray(input.branding)
      ? input.branding
      : {};
    const pages = dailyPages
      ? Array.from({ length: lastDay }, (_, index) => {
          const rosterDate = `${month}-${String(index + 1).padStart(2, "0")}`;
          return { rosterDate, assignments: assignments.filter((row) => row.rosterDate === rosterDate) };
        })
      : undefined;
    const issuedAt = new Date().toISOString();
    const issuedScope = currentActor.role === "owner"
      ? null
      : await dailyRosterActorScope(env, currentActor);
    if (currentActor.role !== "owner" && !issuedScope)
      return json({ error: "لا يوجد نطاق مؤسسي صالح لإصدار الوثيقة" }, 403, origin);
    const snapshotJson = JSON.stringify({
      version: 1,
      month,
      specialty: documentSpecialty,
      specialties: snapshotSpecialties,
      dailyPages,
      assignments,
      ...(pages ? { pages } : {}),
      template,
      branding,
      issuedAt,
      issuedBy: { id: currentActor.id, name: currentActor.name },
      ...(issuedScope ? { issuedScope } : {}),
      approval: null,
    });
    if (new TextEncoder().encode(snapshotJson).byteLength > 2_000_000)
      return json({ error: "حجم بيانات الوثيقة أكبر من الحد المسموح" }, 413, origin);

    try {
      const inserted = await env.DB.prepare(
        `INSERT INTO daily_roster_documents
          (roster_month,specialty,snapshot_json,issued_at,issued_by)
         VALUES(?,?,?,?,?)`,
      )
        .bind(month, documentSpecialty, snapshotJson, issuedAt, currentActor.id)
        .run();
      const id = Number(inserted.meta?.last_row_id || 0);
      if (!id) throw new Error("issued-document-id-missing");
      const document = await env.DB.prepare(
        `SELECT id,document_number AS documentNumber,roster_month AS month,
                specialty,snapshot_json AS snapshotJson,issued_at AS issuedAt,
                issued_by AS issuedBy
           FROM daily_roster_documents WHERE id=? LIMIT 1`,
      )
        .bind(id)
        .first<any>();
      if (!document?.documentNumber)
        throw new Error("issued-document-number-missing");
      return json({ ok: true, document }, 201, origin);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/no such table|no such column/i.test(message))
        return json({ error: "يتطلب إصدار الوثائق تطبيق ترحيل قاعدة البيانات 0052 أولاً" }, 503, origin);
      return json({ error: "تعذر حفظ سجل إصدار الوثيقة" }, 500, origin);
    }
  }

  const cancelDocumentMatch = /^\/api\/enterprise\/rosters\/daily\/documents\/(\d+)\/cancel$/.exec(path);
  if (cancelDocumentMatch && req.method === "POST") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const documentId = Number(cancelDocumentMatch[1]);
    const document = await env.DB.prepare(
      "SELECT id,snapshot_json AS snapshotJson FROM daily_roster_documents WHERE id=? LIMIT 1",
    ).bind(documentId).first<any>();
    if (!document) return json({ error: "الإصدار غير موجود" }, 404, origin);
    let snapshot: any;
    try {
      snapshot = JSON.parse(String(document.snapshotJson || "{}"));
    } catch {
      return json({ error: "تعذرت قراءة النسخة المحفوظة للتحقق من النطاق الإداري" }, 409, origin);
    }
    const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
    const actorScope = currentActor.role === "owner"
      ? null
      : await dailyRosterActorScope(env, currentActor);
    if (!dailyRosterDocumentAccessible(
      snapshot,
      currentActor,
      allowedEmployeeIds,
      actorScope,
    ))
      return json({ error: "لا يمكنك إلغاء إصدار خارج نطاقك الإداري" }, 403, origin);
    const existingCancellation = await env.DB.prepare(
      "SELECT document_id FROM daily_roster_document_cancellations WHERE document_id=? LIMIT 1",
    ).bind(documentId).first<any>().catch(() => null);
    if (existingCancellation)
      return json({ error: "هذا الإصدار ملغى مسبقاً", cancelled: true }, 409, origin);
    try {
      await env.DB.prepare(
        "INSERT INTO daily_roster_document_cancellations(document_id,cancelled_at,cancelled_by,reason) VALUES(?,?,?,?)",
      ).bind(documentId, new Date().toISOString(), currentActor.id, "إلغاء إداري").run();
      return json({ ok: true, cancelled: true, documentId }, 200, origin);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/no such table|no such column/i.test(message))
        return json({ error: "يتطلب إلغاء الإصدارات تطبيق ترحيل قاعدة البيانات 0053 أولاً" }, 503, origin);
      return json({ error: "تعذر تسجيل إلغاء الإصدار" }, 500, origin);
    }
  }

  if (path === "/api/enterprise/rosters/daily/eligibility" && req.method === "POST") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    const month = String(input.month || "").trim();
    const requestedIds: string[] = Array.isArray(input.employeeIds)
      ? Array.from(
          new Set(
            input.employeeIds
              .map((value: unknown) => String(value ?? "").trim())
              .filter((value: string) => value.length > 0),
          ),
        )
      : [];
    if (
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      !requestedIds.length ||
      requestedIds.length > 500
    ) {
      return json(
        { error: "الشهر وقائمة موظفين صالحة (حتى 500 موظف) مطلوبة" },
        400,
        origin,
      );
    }
    const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
    const employeeIds = allowedEmployeeIds
      ? requestedIds.filter((id) => allowedEmployeeIds.has(id))
      : requestedIds;
    if (!employeeIds.length)
      return json({ month, eligibleDates: {} }, 200, origin);

    const [employeeRows, lifecycleByEmployee, schedulesByEmployee, rosterTimeZone] =
      await Promise.all([
        listDailyRosterEmployees(env.DB, employeeIds),
        listEmployeeLifecycleEventsForEmployees(env.DB, employeeIds),
        listScheduleAssignmentsForEmployees(env.DB, employeeIds),
        systemTimeZone(env),
      ]);
    const daysInMonth = new Date(Date.UTC(
      Number(month.slice(0, 4)),
      Number(month.slice(5, 7)),
      0,
    )).getUTCDate();
    const eligibleDates: Record<string, string[]> = {};
    for (const employee of employeeRows) {
      const employeeId = String(employee.id || "");
      const specialties = (() => {
        try {
          const parsed = JSON.parse(String(employee.specialtiesJson || "[]"));
          return Array.isArray(parsed)
            ? parsed.map((value: unknown) => String(value).trim()).filter(Boolean)
            : [];
        } catch {
          return [];
        }
      })();
      if (!employeeId || !specialties.length) continue;
      const dates: string[] = [];
      const employeeScheduleAssignments =
        schedulesByEmployee[employeeId] || [];
      const scheduleEligibleDates = getDailyRosterScheduleEligibleDates(
        employee,
        `${month}-01`,
        `${month}-${String(daysInMonth).padStart(2, "0")}`,
        employeeScheduleAssignments,
        rosterTimeZone,
      );
      const employeeLifecycleEvents = lifecycleByEmployee[employeeId] || [];

      for (let day = 1; day <= daysInMonth; day += 1) {
        const rosterDate = `${month}-${String(day).padStart(2, "0")}`;
        const eligibility = dailyRosterEligibility(
          employee,
          employeeLifecycleEvents,
          rosterDate,
          specialties[0],
          employeeScheduleAssignments,
          rosterTimeZone,
          scheduleEligibleDates,
          specialties,
        );
        if (eligibility.ok) dates.push(rosterDate);
      }
      eligibleDates[employeeId] = dates;
    }
    return json({ month, eligibleDates }, 200, origin);
  }

  if (path === "/api/enterprise/rosters/daily" && req.method === "GET") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const month = String(url.searchParams.get("month") || "").trim();
    const specialty = String(url.searchParams.get("specialty") || "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || specialty.length > 200)
      return json({ error: "الشهر غير صالح" }, 400, origin);
    const start = `${month}-01`;
    const end = `${month}-31`;
    const result = await env.DB.prepare(
      `SELECT r.id,r.roster_date AS rosterDate,r.specialty,r.employee_id AS employeeId,
              r.position,e.phone AS phone,r.notes,r.sort_order AS sortOrder,
              e.name AS employeeName,e.job_number AS jobNumber,e.job_role AS jobRole
         FROM daily_roster_assignments r
         LEFT JOIN employees e ON e.id=r.employee_id
        WHERE r.roster_date>=? AND r.roster_date<=?
          AND (?='' OR r.specialty=?)
        ORDER BY r.roster_date,r.specialty,r.sort_order,r.created_at`,
    )
      .bind(start, end, specialty, specialty)
      .all();
    const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
    const actorScope = currentActor.role === "owner"
      ? null
      : await dailyRosterActorScope(env, currentActor);
    const assignments: any[] = [];
    for (const row of result.results || []) {
      if (!allowedEmployeeIds || allowedEmployeeIds.has(String(row.employeeId)))
        assignments.push(row);
    }
    let templates: any;
    if (currentActor.role === "owner") {
      templates = await env.DB.prepare(
        "SELECT specialty,config_json AS configJson,updated_at AS updatedAt FROM daily_roster_templates WHERE ?='' OR specialty=? OR specialty='__default__' ORDER BY CASE WHEN specialty=? THEN 0 WHEN specialty='__default__' THEN 1 ELSE 2 END,specialty",
      ).bind(specialty, specialty, specialty).all();
    } else {
      if (!actorScope)
        return json({ error: "يلزم ربط حساب المدير بنطاق مؤسسة صالح.", code: "ADMIN_SCOPE_REQUIRED" }, 403, origin);
      templates = await env.DB.prepare(
        "SELECT specialty,config_json AS configJson,updated_at AS updatedAt FROM daily_roster_templates_scoped WHERE organization_id=? AND branch_scope_id=? AND department_scope_id=? AND (?='' OR specialty=? OR specialty='__default__') ORDER BY CASE WHEN specialty=? THEN 0 WHEN specialty='__default__' THEN 1 ELSE 2 END,specialty",
      ).bind(actorScope.organizationId, actorScope.branchId || "", actorScope.departmentId || "", specialty, specialty, specialty).all();
    }
    let documentsReady = true;
    let cancellationReady = true;
    const documents: any[] = [];
    const cancelledDocuments: any[] = [];
    try {
      let storedDocuments: any;
      try {
        storedDocuments = await env.DB.prepare(
          `SELECT d.id,d.document_number AS documentNumber,d.roster_month AS month,
                  d.specialty,d.snapshot_json AS snapshotJson,d.issued_at AS issuedAt,
                  d.issued_by AS issuedBy,c.cancelled_at AS cancelledAt,c.cancelled_by AS cancelledBy
             FROM daily_roster_documents d
             LEFT JOIN daily_roster_document_cancellations c ON c.document_id=d.id
            WHERE d.roster_month=?
            ORDER BY d.id DESC LIMIT 20`,
        ).bind(month).all<any>();
      } catch (error) {
        if (!/no such table|no such column/i.test(error instanceof Error ? error.message : String(error))) throw error;
        cancellationReady = false;
        storedDocuments = await env.DB.prepare(
          `SELECT id,document_number AS documentNumber,roster_month AS month,
                  specialty,snapshot_json AS snapshotJson,issued_at AS issuedAt,
                  issued_by AS issuedBy
             FROM daily_roster_documents WHERE roster_month=?
            ORDER BY id DESC LIMIT 20`,
        ).bind(month).all<any>();
      }
      for (const document of storedDocuments.results || []) {
        let snapshot: any;
        try {
          snapshot = JSON.parse(String(document.snapshotJson || "{}"));
        } catch {
          continue;
        }
        const documentSpecialties = Array.isArray(snapshot.specialties)
          ? snapshot.specialties.map((value: unknown) => String(value))
          : [String(document.specialty || "")];
        if (specialty && !documentSpecialties.includes(specialty) && document.specialty !== specialty)
          continue;
        const inScope = dailyRosterDocumentAccessible(
          snapshot,
          currentActor,
          allowedEmployeeIds,
          actorScope,
        );
        if (inScope) {
          if (document.cancelledAt) cancelledDocuments.push(document);
          else documents.push(document);
        }
      }
    } catch {
      // Keep roster viewing operational until the additive document migration is applied.
      documentsReady = false;
    }
    return json(
      {
        month,
        assignments,
        templates: templates.results || [],
        documents,
        cancelledDocuments,
        documentsReady,
        cancellationReady,
      },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/rosters/daily" && req.method === "DELETE") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const rosterDate = String(url.searchParams.get("rosterDate") || "").trim();
    const specialty = String(url.searchParams.get("specialty") || "").trim();
    const employeeId = String(url.searchParams.get("employeeId") || "").trim();
    if (!isDateKey(rosterDate) || !specialty || specialty.length > 200 || !employeeId)
      return json({ error: "التاريخ والاختصاص والموظف مطلوبة لإلغاء الاختيار" }, 400, origin);
    const existing = await env.DB.prepare(
      "SELECT employee_id AS employeeId FROM daily_roster_assignments WHERE roster_date=? AND specialty=? AND employee_id=? LIMIT 1",
    ).bind(rosterDate, specialty, employeeId).first<any>();
    if (!existing) return json({ ok: true, deleted: false }, 200, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "لا يمكنك تعديل هذا الموظف خارج نطاقك الإداري" }, 403, origin);
    await env.DB.prepare(
      "DELETE FROM daily_roster_assignments WHERE roster_date=? AND specialty=? AND employee_id=?",
    ).bind(rosterDate, specialty, employeeId).run();
    return json({ ok: true, deleted: true }, 200, origin);
  }

  if (path === "/api/enterprise/rosters/daily" && req.method === "PUT") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    const rosterDate = String(input.rosterDate || "").trim();
    const specialty = String(input.specialty || "").trim();
    const employeeId = String(input.employeeId || "").trim();
    if (input.month && Array.isArray(input.assignments)) {
      const month = String(input.month).trim();
      const hasSpecialties = input.specialties !== undefined;
      const specialties = hasSpecialties && Array.isArray(input.specialties)
        ? input.specialties.map((value: unknown) => String(value || "").trim())
        : [];
      if (
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
        specialty.length > 200 ||
        (hasSpecialties && (!Array.isArray(input.specialties) || specialties.some((value: string) => !value || value.length > 200))) ||
        (!specialty && !hasSpecialties)
      )
        return json({ error: "الشهر والاختصاص أو قائمة الاختصاصات مطلوبة" }, 400, origin);
      const allowedSpecialties = hasSpecialties ? new Set<string>(specialties) : null;
      const allowedEmployeeIds = await scopedEmployeeIds(env, currentActor);
      const templateScope = currentActor.role === "owner" ? null : await dailyRosterActorScope(env, currentActor);
      if (currentActor.role !== "owner" && !templateScope)
        return json({ error: "يلزم ربط حساب المدير بنطاق مؤسسة صالح.", code: "ADMIN_SCOPE_REQUIRED" }, 403, origin);
      const rows = input.assignments as Array<Record<string, unknown>>;
      const requestedDeleteRows = input.deleteAssignments;
      if (requestedDeleteRows !== undefined && !Array.isArray(requestedDeleteRows))
        return json({ error: "قائمة إلغاءات المناوبات غير صالحة" }, 400, origin);
      const preparedRows: Array<{ row: Record<string, unknown>; date: string; employeeId: string; specialty: string; employee?: any }> = [];
      const seen = new Set<string>();
      for (const row of rows) {
        const rowDate = String(row.rosterDate || "").trim();
        const rowEmployeeId = String(row.employeeId || "").trim();
        const rowSpecialty = String(row.specialty || (hasSpecialties ? "" : specialty)).trim();
        if (!isDateKey(rowDate) || rowDate.slice(0, 7) !== month || !rowEmployeeId || !rowSpecialty || rowSpecialty.length > 200)
          return json({ error: "أحد صفوف المناوبة غير صالح أو خارج الشهر المحدد" }, 400, origin);
        if (!hasSpecialties && rowSpecialty !== specialty)
          return json({ error: "اختصاص الصف لا يطابق الاختصاص المحدد" }, 400, origin);
        if (allowedSpecialties && !allowedSpecialties.has(rowSpecialty))
          return json({ error: "اختصاص أحد الصفوف خارج الاختصاصات المحددة" }, 400, origin);
        const key = `${rowDate}\u0000${rowSpecialty}\u0000${rowEmployeeId}`;
        if (seen.has(key))
          return json({ error: "يوجد تكرار لأحد صفوف المناوبة" }, 409, origin);
        seen.add(key);
        preparedRows.push({ row, date: rowDate, employeeId: rowEmployeeId, specialty: rowSpecialty });
      }

      const preparedDeleteRows: Array<{ date: string; specialty: string; employeeId: string }> = [];
      const deleteKeys = new Set<string>();
      for (const row of (requestedDeleteRows || []) as Array<Record<string, unknown>>) {
        const rowDate = String(row?.rosterDate || "").trim();
        const rowEmployeeId = String(row?.employeeId || "").trim();
        const rowSpecialty = String(row?.specialty || (hasSpecialties ? "" : specialty)).trim();
        if (!isDateKey(rowDate) || rowDate.slice(0, 7) !== month || !rowEmployeeId || !rowSpecialty || rowSpecialty.length > 200)
          return json({ error: "أحد صفوف الإلغاء غير صالح أو خارج الشهر المحدد" }, 400, origin);
        if (!hasSpecialties && rowSpecialty !== specialty)
          return json({ error: "اختصاص صف الإلغاء لا يطابق الاختصاص المحدد" }, 400, origin);
        if (allowedSpecialties && !allowedSpecialties.has(rowSpecialty))
          return json({ error: "اختصاص أحد صفوف الإلغاء خارج الاختصاصات المحددة" }, 400, origin);
        const key = `${rowDate}\u0000${rowSpecialty}\u0000${rowEmployeeId}`;
        if (seen.has(key) || deleteKeys.has(key))
          return json({ error: "يوجد تعارض أو تكرار بين صفوف الحفظ والإلغاء" }, 409, origin);
        if (allowedEmployeeIds && !allowedEmployeeIds.has(rowEmployeeId))
          return json({ error: "لا يمكنك إلغاء تكليف موظف خارج نطاقك الإداري" }, 403, origin);
        deleteKeys.add(key);
        preparedDeleteRows.push({ date: rowDate, specialty: rowSpecialty, employeeId: rowEmployeeId });
      }

      const uniqueEmployeeIds = [...new Set(preparedRows.map((item) => item.employeeId))];
      const employeeRows = await listDailyRosterEmployees(env.DB, uniqueEmployeeIds);
      const employeeById = new Map(employeeRows.map((employee) => [String(employee.id), employee]));
      const [lifecycleByEmployee, schedulesByEmployee, rosterTimeZone] =
        await Promise.all([
          listEmployeeLifecycleEventsForEmployees(env.DB, uniqueEmployeeIds),
          listScheduleAssignmentsForEmployees(env.DB, uniqueEmployeeIds),
          systemTimeZone(env),
        ]);
      for (const item of preparedRows) {
        if (allowedEmployeeIds && !allowedEmployeeIds.has(item.employeeId))
          return json({ error: "لا يمكنك إسناد أحد الموظفين المحددين" }, 403, origin);
        item.employee = employeeById.get(item.employeeId);
        const eligibility = dailyRosterEligibility(
          item.employee,
          lifecycleByEmployee[item.employeeId] || [],
          item.date,
          item.specialty,
          schedulesByEmployee[item.employeeId] || [],
          rosterTimeZone,
        );
        if (eligibility.ok === false) {
          const status = eligibility.reason === "employee-missing" ? 404 : 400;
          return json({ error: dailyRosterEligibilityMessage(eligibility.reason) }, status, origin);
        }
      }

      const statements = preparedDeleteRows.map((item) =>
        env.DB.prepare(
          `DELETE FROM daily_roster_assignments
            WHERE roster_date=? AND specialty=? AND employee_id=?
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
        ).bind(
          item.date,
          item.specialty,
          item.employeeId,
          currentActor.role,
          item.employeeId,
          currentActor.id,
        ),
      );
      statements.push(...preparedRows.map((item) => {
        const now = new Date().toISOString();
        return env.DB.prepare(
          `INSERT INTO daily_roster_assignments
           (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(roster_date,specialty,employee_id) DO UPDATE SET
             position=excluded.position,phone=excluded.phone,notes=excluded.notes,
             sort_order=excluded.sort_order,updated_at=excluded.updated_at`,
        ).bind(
          `${item.date}:${item.specialty}:${item.employeeId}`,
          item.date,
          item.specialty,
          item.employeeId,
          String(item.row.position || item.specialty),
          String(item.employee.phone || "").trim().slice(0, 32),
          String(item.row.notes || ""),
          Number(item.row.sortOrder || 0),
          now,
          currentActor.id,
          now,
        );
      }));
      if (input.template && typeof input.template === "object" && !Array.isArray(input.template)) {
        const templateTargets = hasSpecialties
          ? specialties
          : [specialty];
        const now = new Date().toISOString();
        for (const templateSpecialty of templateTargets) {
          statements.push(
            currentActor.role === "owner"
              ? env.DB.prepare(
                  `INSERT INTO daily_roster_templates(id,specialty,config_json,updated_at,updated_by)
                   VALUES(?,?,?,?,?) ON CONFLICT(specialty) DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
                ).bind(`template:${templateSpecialty}`, templateSpecialty, JSON.stringify(input.template), now, currentActor.id)
              : env.DB.prepare(
                  `INSERT INTO daily_roster_templates_scoped
                    (id,organization_id,branch_scope_id,department_scope_id,specialty,config_json,updated_at,updated_by)
                   VALUES(?,?,?,?,?,?,?,?)
                   ON CONFLICT(organization_id,branch_scope_id,department_scope_id,specialty)
                   DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
                ).bind(
                  crypto.randomUUID(),
                  templateScope!.organizationId, templateScope!.branchId || "", templateScope!.departmentId || "",
                  templateSpecialty, JSON.stringify(input.template), now, currentActor.id,
                ),
          );
        }
      }
      if (statements.length) {
        statements.push(
          env.DB.prepare(
            "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
          ).bind(
            crypto.randomUUID(),
            currentActor.id,
            currentActor.name,
            "roster:daily:monthly-save",
            month,
            JSON.stringify({
              specialties: hasSpecialties ? specialties : [specialty],
              assignmentsSaved: preparedRows.length,
              assignmentsDeleted: preparedDeleteRows.length,
              templateUpdated: Boolean(
                input.template &&
                typeof input.template === "object" &&
                !Array.isArray(input.template)
              ),
            }),
            new Date().toISOString(),
          ),
        );
        try {
          await env.DB.batch(statements);
        } catch (error) {
          console.error("[daily-roster] monthly save batch failed", error);
          return json(
            { error: "تعذر حفظ جدول المناوبات بالكامل؛ لم تُعتمد التغييرات." },
            500,
            origin,
          );
        }
      }
      const count = preparedRows.length;
      return json({ ok: true, atomic: true, month, specialty, specialties: hasSpecialties ? specialties : [specialty], count }, 200, origin);
    }
    if (!employeeId && input.template && typeof input.template === "object") {
      const now = new Date().toISOString();
      const templateSpecialty = specialty || "__default__";
      if (currentActor.role === "owner") {
        await env.DB.prepare(
          `INSERT INTO daily_roster_templates(id,specialty,config_json,updated_at,updated_by)
           VALUES(?,?,?,?,?) ON CONFLICT(specialty) DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
        ).bind(`template:${templateSpecialty}`, templateSpecialty, JSON.stringify(input.template), now, currentActor.id).run();
      } else {
        const scope = await dailyRosterActorScope(env, currentActor);
        if (!scope)
          return json({ error: "يلزم ربط حساب المدير بنطاق مؤسسة صالح.", code: "ADMIN_SCOPE_REQUIRED" }, 403, origin);
        await env.DB.prepare(
          `INSERT INTO daily_roster_templates_scoped
            (id,organization_id,branch_scope_id,department_scope_id,specialty,config_json,updated_at,updated_by)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(organization_id,branch_scope_id,department_scope_id,specialty)
           DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
        ).bind(crypto.randomUUID(),
          scope.organizationId, scope.branchId || "", scope.departmentId || "", templateSpecialty,
          JSON.stringify(input.template), now, currentActor.id).run();
      }
      return json(
        { ok: true, id: `template:${templateSpecialty}`, rosterDate, specialty, employeeId: "" },
        200,
        origin,
      );
    }
    if (input.id && employeeId) {
      if (!isDateKey(rosterDate))
        return json({ error: "التاريخ غير صالح" }, 400, origin);
      const existing = await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,specialty FROM daily_roster_assignments WHERE id=? LIMIT 1",
      )
        .bind(String(input.id))
        .first<any>();
      if (!existing) return json({ error: "المناوبة غير موجودة" }, 404, origin);
      if (
        !(await canAccessEmployee(env, currentActor, String(existing.employeeId))) ||
        !(await canAccessEmployee(env, currentActor, employeeId))
      )
        return json({ error: "لا يمكنك تعديل هذا التكليف" }, 403, origin);
      const targetEmployee = await env.DB.prepare(
        `SELECT id,name,job_number AS jobNumber,phone,status,
                specialties_json AS specialtiesJson,schedule_type AS scheduleType,
                rotation_start_date AS rotationStartDate,work_start_time AS workStartTime,
                work_end_time AS workEndTime,rotation_days_on AS rotationDaysOn,
                rotation_days_off AS rotationDaysOff,work_days_json AS workDaysJson
           FROM employees WHERE id=? LIMIT 1`,
      )
        .bind(employeeId)
        .first<any>();
      const [lifecycleEvents, scheduleAssignments, rosterTimeZone] =
        await Promise.all([
          listEmployeeLifecycleEvents(env.DB, employeeId),
          listScheduleAssignments(env.DB, employeeId),
          systemTimeZone(env),
        ]);
      const editEligibility = dailyRosterEligibility(
        targetEmployee,
        lifecycleEvents,
        rosterDate,
        String(existing.specialty),
        scheduleAssignments,
        rosterTimeZone,
      );
      if (editEligibility.ok === false) {
        const status = editEligibility.reason === "employee-missing" ? 404 : 400;
        return json({ error: dailyRosterEligibilityMessage(editEligibility.reason) }, status, origin);
      }
      const duplicate = await env.DB.prepare(
        `SELECT id FROM daily_roster_assignments
          WHERE roster_date=? AND specialty=? AND employee_id=? AND id<>? LIMIT 1`,
      )
        .bind(rosterDate, String(existing.specialty), employeeId, String(input.id))
        .first<any>();
      if (duplicate)
        return json({ error: "يوجد تكليف مسجل لهذا الموظف في اليوم والاختصاص نفسيهما" }, 409, origin);
      await env.DB.prepare(
        `UPDATE daily_roster_assignments
            SET roster_date=?,employee_id=?,position=?,phone=?,notes=?,sort_order=?,updated_at=?
          WHERE id=?`,
      )
        .bind(
          rosterDate,
          employeeId,
          String(input.position || ""),
          String(targetEmployee.phone || "").trim().slice(0, 32),
          String(input.notes || ""),
          Number(input.sortOrder || 0),
          new Date().toISOString(),
          String(input.id),
        )
        .run();
      return json({ ok: true, id: String(input.id), rosterDate, specialty: String(existing.specialty), employeeId }, 200, origin);
    }
    if (!specialty || !isDateKey(rosterDate) || !employeeId)
      return json({ error: "التاريخ والاختصاص والمناوب مطلوبة" }, 400, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "لا يمكنك إسناد هذا الموظف" }, 403, origin);
    const employee = await env.DB.prepare(
      `SELECT id,name,job_number AS jobNumber,phone,status,
              specialties_json AS specialtiesJson,schedule_type AS scheduleType,
              rotation_start_date AS rotationStartDate,work_start_time AS workStartTime,
              work_end_time AS workEndTime,rotation_days_on AS rotationDaysOn,
              rotation_days_off AS rotationDaysOff,work_days_json AS workDaysJson
         FROM employees WHERE id=? LIMIT 1`,
    ).bind(employeeId).first<any>();
    const [lifecycleEvents, scheduleAssignments, rosterTimeZone] =
      await Promise.all([
        listEmployeeLifecycleEvents(env.DB, employeeId),
        listScheduleAssignments(env.DB, employeeId),
        systemTimeZone(env),
      ]);
    const singleEligibility = dailyRosterEligibility(
      employee,
      lifecycleEvents,
      rosterDate,
      specialty,
      scheduleAssignments,
      rosterTimeZone,
    );
    if (singleEligibility.ok === false) {
      const status = singleEligibility.reason === "employee-missing" ? 404 : 400;
      return json({ error: dailyRosterEligibilityMessage(singleEligibility.reason) }, status, origin);
    }
    const now = new Date().toISOString();
    const id = String(input.id || `${rosterDate}:${specialty}:${employeeId}`);
    await env.DB.prepare(
      `INSERT INTO daily_roster_assignments
       (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(roster_date,specialty,employee_id) DO UPDATE SET
         position=excluded.position,phone=excluded.phone,notes=excluded.notes,
         sort_order=excluded.sort_order,updated_at=excluded.updated_at`,
    )
      .bind(
        id,
        rosterDate,
        specialty,
        employeeId,
        String(input.position || ""),
        String(employee.phone || "").trim().slice(0, 32),
        String(input.notes || ""),
        Number(input.sortOrder || 0),
        now,
        currentActor.id,
        now,
      )
      .run();
    if (input.template && typeof input.template === "object") {
      if (currentActor.role === "owner") {
        await env.DB.prepare(
          `INSERT INTO daily_roster_templates(id,specialty,config_json,updated_at,updated_by)
           VALUES(?,?,?,?,?) ON CONFLICT(specialty) DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
        ).bind(`template:${specialty}`, specialty, JSON.stringify(input.template), now, currentActor.id).run();
      } else {
        const scope = await dailyRosterActorScope(env, currentActor);
        if (!scope)
          return json({ error: "يلزم ربط حساب المدير بنطاق مؤسسة صالح.", code: "ADMIN_SCOPE_REQUIRED" }, 403, origin);
        await env.DB.prepare(
          `INSERT INTO daily_roster_templates_scoped
            (id,organization_id,branch_scope_id,department_scope_id,specialty,config_json,updated_at,updated_by)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(organization_id,branch_scope_id,department_scope_id,specialty)
           DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
        ).bind(crypto.randomUUID(),
          scope.organizationId, scope.branchId || "", scope.departmentId || "", specialty,
          JSON.stringify(input.template), now, currentActor.id).run();
      }
    }
    return json(
      { ok: true, id, rosterDate, specialty, employeeId },
      200,
      origin,
    );
  }

  // ---- raw events -------------------------------------------------------
  if (path === "/api/enterprise/events" && req.method === "POST") {
    const input = await body(req);
    const employeeId = String(input.employeeId || "").trim();
    if (currentActor.role === "staff" && employeeId !== currentActor.id) {
      return json({ error: "لا يمكنك تسجيل حدث لموظف آخر" }, 403, origin);
    }
    const employee = await requireEmployee(env, employeeId);
    if (!employee) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "EMPLOYEE_OUTSIDE_ADMIN_SCOPE" }, 403, origin);
    const requestedSource = String(input.source || "").toUpperCase();
    const allowedSources =
      currentActor.role === "staff"
        ? ["WEB", "MOBILE"]
        : ["WEB", "MOBILE", "DEVICE", "ADMIN", "IMPORT", "CORRECTION"];
    if (!allowedSources.includes(requestedSource)) {
      return json({ error: "EVENT_SOURCE_NOT_ALLOWED" }, 403, origin);
    }
    const systemTimezone = await systemTimeZone(env);
    const occurredAtInput = String(input.occurredAt || "").trim();
    const occurredInstant = new Date(occurredAtInput);
    if (
      !/(?:Z|[+-]\d{2}:\d{2})$/i.test(occurredAtInput) ||
      !Number.isFinite(occurredInstant.getTime())
    ) {
      return json(
        { error: "وقت الحدث يجب أن يكون ISO-8601 مطلقاً مع Z أو فرق زمني" },
        400,
        origin,
      );
    }
    // Normalize to UTC before comparing with effective-dated timezone history.
    const occurredAt = occurredInstant.toISOString();
    const timezoneResolution = await resolveTimeZoneAt(
      env.DB,
      occurredAt,
      systemTimezone,
    );
    const eventTimezone = timezoneResolution.timezone;
    const effectiveStatus = await resolveEmployeeStatusAt(
      env.DB,
      employeeId,
      dayKey(occurredInstant, eventTimezone),
      employee.status,
    );
    if (effectiveStatus !== "active" && currentActor.role === "staff") {
      return json({ error: "الموظف غير نشط في تاريخ الحدث" }, 403, origin);
    }
    const result = await ingestAttendanceEventThroughCentralEngine(env, {
      employeeId,
      type: input.type,
      occurredAt,
      serverReceivedAt: new Date().toISOString(),
      timezone: eventTimezone,
      source: requestedSource as any,
      provenance: {
        ...(input.provenance || {}),
        actorId: currentActor.id,
        actorName: currentActor.name,
        actorRole: currentActor.role,
        timezoneChangeId: timezoneResolution.changeId,
        requestId: req.headers.get("cf-ray") || undefined,
        ip: req.headers.get("cf-connecting-ip") || undefined,
      },
      idempotencyKey: input.idempotencyKey,
      sequence: input.sequence,
    });
    if ("error" in result) {
      return json({ error: result.error, code: result.code }, 400, origin);
    }
    return json(result, result.inserted ? 201 : 200, origin);
  }

  if (path === "/api/enterprise/events" && req.method === "GET") {
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    const from = String(url.searchParams.get("from") || "");
    const to = String(url.searchParams.get("to") || "");
    if (!from || !to) return json({ error: "from و to مطلوبان" }, 400, origin);
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    if (employeeId && !(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const employeeIds =
      !employeeId && currentActor.role !== "owner"
        ? (await listEmployeeIdsInScope(env.DB, currentActor)) || []
        : undefined;
    const timezone = await systemTimeZone(env);
    // Event dates belong to the IANA timezone persisted with each raw event.
    // Query a UTC envelope wide enough for every civil offset (UTC-12..UTC+14),
    // then filter by each event's effective instant and historical timezone.
    const fromUtcDay = Date.UTC(
      Number(from.slice(0, 4)),
      Number(from.slice(5, 7)) - 1,
      Number(from.slice(8, 10)),
    );
    const toUtcDayExclusive = Date.UTC(
      Number(to.slice(0, 4)),
      Number(to.slice(5, 7)) - 1,
      Number(to.slice(8, 10)) + 1,
    );
    const fromInstant = new Date(fromUtcDay - 24 * 60 * 60_000).toISOString();
    const toInstant = new Date(
      toUtcDayExclusive + 24 * 60 * 60_000,
    ).toISOString();
    const raw = await listTimeEvents(env.DB, {
      employeeId: employeeId || undefined,
      employeeIds,
      from: fromInstant,
      to: toInstant,
    });
    const corrections = await listCorrections(env.DB, {
      employeeId: employeeId || undefined,
      employeeIds,
      from: fromInstant,
      to: toInstant,
    });
    const effectiveEvents = applyCorrections(raw, corrections).filter(
      (event) => {
        const effectiveDay = dayKey(
          new Date(event.effectiveOccurredAt),
          event.timezone,
        );
        return effectiveDay >= from && effectiveDay <= to;
      },
    );
    return json(
      {
        contractVersion: CONTRACT_VERSION,
        timezone,
        timezonePolicy: "event-effective-iana",
        events: effectiveEvents,
      },
      200,
      origin,
    );
  }

  const correctionMatch = path.match(
    /^\/api\/enterprise\/events\/([^/]+)\/corrections$/,
  );
  if (correctionMatch && req.method === "POST") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    const eventId = decodeURIComponent(correctionMatch[1]);
    const event = await env.DB.prepare(
      "SELECT employee_id FROM raw_time_events WHERE event_id=? LIMIT 1",
    )
      .bind(eventId)
      .first<{ employee_id: string }>();
    if (!event) return json({ error: "EVENT_NOT_FOUND" }, 404, origin);
    if (
      !(await canAccessEmployee(env, currentActor, String(event.employee_id)))
    )
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const result = await correctAttendanceThroughCentralEngine(env, {
      eventId,
      action: input.action,
      reason: input.reason,
      replacement: input.replacement,
      actorId: currentActor.id,
      actorName: currentActor.name,
      actorRole: currentActor.role,
    });
    if ("ok" in result && result.ok === false) {
      return json({ error: result.error, code: result.code }, 400, origin);
    }
    await logEnterpriseAudit(env.DB, {
      actorId: currentActor.id,
      actorName: currentActor.name,
      action: `correction:${input.action}`,
      subject: correctionMatch[1],
      detail: String(input.reason || ""),
    });
    return json(result, 201, origin);
  }

  // ---- schedules --------------------------------------------------------
  if (path === "/api/enterprise/schedules" && req.method === "GET") {
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (!employeeId) return json({ error: "employeeId مطلوب" }, 400, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    return json(
      { assignments: await listScheduleAssignments(env.DB, employeeId) },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/schedules" && req.method === "PUT") {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    const employeeId = String(input.employeeId || "").trim();
    const employee = await requireEmployee(env, employeeId);
    if (!employee)
      return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    if (!input.schedule || typeof input.schedule !== "object" || Array.isArray(input.schedule)) {
      return json({ error: "بيانات جدول الدوام غير صالحة.", code: "SCHEDULE_PAYLOAD_INVALID" }, 400, origin);
    }
    let normalizedSchedule;
    try {
      normalizedSchedule = normalizeScheduleForAssignment(input.schedule, {
        dailyAttendanceEnabled: employee.rotationDailyAttendanceEnabled,
        dailyAttendanceTime: employee.rotationDailyAttendanceTime,
        dailyAttendanceGraceMinutes: employee.rotationDailyAttendanceGraceMinutes,
      });
    } catch {
      return json(
        { error: "تعذر توحيد إعدادات جدول المناوبة؛ أعد تحميل بيانات الموظف.", code: "SCHEDULE_NORMALIZATION_FAILED" },
        400,
        origin,
      );
    }
    const result = await createScheduleAssignment(env.DB, {
      id: input.id || crypto.randomUUID(),
      employeeId,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo || null,
      schedule: normalizedSchedule,
      policyVersion: String(input.policyVersion || DEFAULT_POLICY.version),
      createdBy: currentActor.id,
      reason: String(input.reason || ""),
      audit: {
        actorId: currentActor.id,
        actorName: currentActor.name,
        action: "schedule:assign",
        subject: employeeId,
        detail: JSON.stringify({
          from: input.effectiveFrom,
          to: input.effectiveTo || null,
          reason: input.reason,
        }),
      },
    });
    if ("ok" in result && result.ok === false) {
      return json({ error: result.error, code: result.code }, 400, origin);
    }
    return json(result, 201, origin);
  }

  // ---- time zones -------------------------------------------------------
  if (path === "/api/enterprise/timezones" && req.method === "GET") {
    const [history, current] = await Promise.all([
      listTimeZoneHistory(env.DB),
      systemTimeZone(env),
    ]);
    return json({ current, history }, 200, origin);
  }

  if (path === "/api/enterprise/timezones" && req.method === "POST") {
    if (!currentActor || currentActor.role !== "owner")
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    if (!isValidTimeZone(input.timezone))
      return json({ error: "منطقة زمنية غير صالحة" }, 400, origin);
    const result = await appendTimeZoneChange(env.DB, {
      timezone: input.timezone,
      effectiveFrom: input.effectiveFrom || new Date().toISOString(),
      effectiveTo: null,
      reason: input.reason,
      changedBy: currentActor.id,
      audit: {
        actorId: currentActor.id,
        actorName: currentActor.name,
        action: "timezone:change",
        subject: input.timezone,
        detail: String(input.reason || ""),
      },
    });
    if ("ok" in result && result.ok === false)
      return json({ error: result.error, code: result.code }, 400, origin);
    return json(result, 201, origin);
  }

  // ---- reports ----------------------------------------------------------
  if (path === "/api/enterprise/reports/activity" && req.method === "GET") {
    const day = String(url.searchParams.get("date") || "");
    if (!isDateKey(day)) return json({ error: "تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (employeeId && !(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const employeeIds =
      !employeeId && currentActor.role !== "owner"
        ? (await listEmployeeIdsInScope(env.DB, currentActor)) || []
        : undefined;
    const events = await buildCentralActivityReport(
      env,
      day,
      employeeId || undefined,
      employeeIds,
    );
    return json(
      {
        contractVersion: CONTRACT_VERSION,
        day,
        employeeId: employeeId || null,
        events,
      },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/reports/day-status" && req.method === "GET") {
    const day = String(url.searchParams.get("date") || "");
    if (!isDateKey(day)) return json({ error: "تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (employeeId && !(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const employeeIds = employeeId
      ? [employeeId]
      : currentActor.role !== "owner"
        ? (await listEmployeeIdsInScope(env.DB, currentActor)) || []
        : undefined;
    const rows = await buildCentralDayStatus(env, day, { employeeIds });
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
    return json(
      { contractVersion: CONTRACT_VERSION, day, counts, employees: rows },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/reports/shifts" && req.method === "GET") {
    const from = String(url.searchParams.get("from") || "");
    const to = String(url.searchParams.get("to") || from);
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (!employeeId)
      return json({ error: "employeeId مطلوب لهذا التقرير" }, 400, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const shifts = await buildCentralShiftReport(env, employeeId, from, to);
    return json(
      { contractVersion: CONTRACT_VERSION, employeeId, from, to, shifts },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/reports/hours" && req.method === "GET") {
    const from = String(url.searchParams.get("from") || "");
    const to = String(url.searchParams.get("to") || "");
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (employeeId && !(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const employeeIds = employeeId
      ? [employeeId]
      : currentActor.role !== "owner"
        ? (await listEmployeeIdsInScope(env.DB, currentActor)) || []
        : undefined;
    const rows = await buildCentralHoursReport(env, from, to, employeeIds);
    return json(
      { contractVersion: CONTRACT_VERSION, from, to, rows },
      200,
      origin,
    );
  }

  if (path === "/api/organizational-reference" && req.method === "GET") {
    if (!canManage(currentActor) && currentActor.role !== "supervisor")
      return json({ error: "غير مصرح" }, 403, origin);
    const required = [
      "organizations",
      "branches",
      "departments",
      "enterprise_policies",
    ];
    const found = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${required.map(() => "?").join(",")})`,
    )
      .bind(...required)
      .all<{ name: string }>();
    const existing = new Set((found.results || []).map((row) => row.name));
    const missing = required.filter((name) => !existing.has(name));
    if (missing.length)
      return json(
        { error: "ORGANIZATIONAL_SCHEMA_NOT_READY", missingTables: missing },
        503,
        origin,
      );
    if (currentActor.role === "owner") {
      const [organizations, branches, departments, policies] =
        await Promise.all([
          env.DB.prepare(
            "SELECT id,code,name,timezone,active FROM organizations WHERE active=1 ORDER BY name",
          ).all(),
          env.DB.prepare(
            "SELECT id,organization_id AS organizationId,code,name,active FROM branches WHERE active=1 ORDER BY name",
          ).all(),
          env.DB.prepare(
            "SELECT id,organization_id AS organizationId,branch_id AS branchId,code,name,active FROM departments WHERE active=1 ORDER BY name",
          ).all(),
          env.DB.prepare(
            "SELECT id,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,version,effective_from AS effectiveFrom,effective_to AS effectiveTo,active FROM enterprise_policies WHERE active=1 ORDER BY effective_from DESC",
          ).all(),
        ]);
      return json(
        {
          organizations: organizations.results || [],
          branches: branches.results || [],
          departments: departments.results || [],
          policies: policies.results || [],
        },
        200,
        origin,
      );
    }
    const scope = await env.DB.prepare(
      "SELECT organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    )
      .bind(currentActor.id)
      .first<{
        organizationId: string | null;
        branchId: string | null;
        departmentId: string | null;
      }>();
    if (!scope?.organizationId)
      return json(
        { error: "الحساب الإداري غير مرتبط بنطاق مؤسسي" },
        403,
        origin,
      );
    const [organizations, branches, departments, policies] = await Promise.all([
      env.DB.prepare(
        "SELECT id,code,name,timezone,active FROM organizations WHERE id=? AND active=1",
      )
        .bind(scope.organizationId)
        .all(),
      env.DB.prepare(
        "SELECT id,organization_id AS organizationId,code,name,active FROM branches WHERE organization_id=? AND (? IS NULL OR id=?) AND active=1 ORDER BY name",
      )
        .bind(scope.organizationId, scope.branchId, scope.branchId)
        .all(),
      env.DB.prepare(
        "SELECT id,organization_id AS organizationId,branch_id AS branchId,code,name,active FROM departments WHERE organization_id=? AND (? IS NULL OR branch_id=?) AND (? IS NULL OR id=?) AND active=1 ORDER BY name",
      )
        .bind(
          scope.organizationId,
          scope.branchId,
          scope.branchId,
          scope.departmentId,
          scope.departmentId,
        )
        .all(),
      env.DB.prepare(
        "SELECT id,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,version,effective_from AS effectiveFrom,effective_to AS effectiveTo,active FROM enterprise_policies WHERE organization_id=? AND (? IS NULL OR branch_id IS NULL OR branch_id=?) AND (? IS NULL OR department_id IS NULL OR department_id=?) AND active=1 ORDER BY effective_from DESC",
      )
        .bind(
          scope.organizationId,
          scope.branchId,
          scope.branchId,
          scope.departmentId,
          scope.departmentId,
        )
        .all(),
    ]);
    return json(
      {
        organizations: organizations.results || [],
        branches: branches.results || [],
        departments: departments.results || [],
        policies: policies.results || [],
      },
      200,
      origin,
    );
  }

  if (path === "/api/organizational-reference" && req.method === "POST") {
    if (currentActor.role !== "owner")
      return json(
        { error: "إدارة الهيكل التنظيمي متاحة للمالك فقط" },
        403,
        origin,
      );
    const input = await body(req);
    const entity = String(input.entity || "").trim();
    const code = String(input.code || "").trim();
    const name = String(input.name || "").trim();
    const id = String(input.id || crypto.randomUUID()).trim();
    const timestamp = new Date().toISOString();
    if (
      !["organization", "branch", "department"].includes(entity) ||
      !/^[A-Za-z0-9._-]{2,40}$/.test(code) ||
      !name ||
      name.length > 120 ||
      id.length > 128
    )
      return json(
        { error: "نوع العنصر أو الرمز أو الاسم غير صالح" },
        400,
        origin,
      );
    try {
      if (entity === "organization") {
        const timezone = String(input.timezone || DEFAULT_SYSTEM_TIME_ZONE).trim();
        if (!isValidTimeZone(timezone))
          return json({ error: "المنطقة الزمنية غير صالحة" }, 400, origin);
        await env.DB.prepare(
          "INSERT INTO organizations(id,code,name,timezone,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
        )
          .bind(id, code, name, timezone, timestamp, timestamp)
          .run();
        await logEnterpriseAudit(env.DB, {
          actorId: currentActor.id,
          actorName: currentActor.name,
          action: "organization:create",
          subject: id,
          detail: JSON.stringify({ code, name, timezone }),
        });
        return json(
          { entity, id, code, name, timezone, active: 1 },
          201,
          origin,
        );
      }
      const organizationId = String(input.organizationId || "").trim();
      const organization = await env.DB.prepare(
        "SELECT id FROM organizations WHERE id=? AND active=1",
      )
        .bind(organizationId)
        .first<{ id: string }>();
      if (!organization)
        return json({ error: "المؤسسة غير موجودة أو غير نشطة" }, 404, origin);
      if (entity === "branch") {
        await env.DB.prepare(
          "INSERT INTO branches(id,organization_id,code,name,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
        )
          .bind(id, organizationId, code, name, timestamp, timestamp)
          .run();
        await logEnterpriseAudit(env.DB, {
          actorId: currentActor.id,
          actorName: currentActor.name,
          action: "branch:create",
          subject: id,
          detail: JSON.stringify({ organizationId, code, name }),
        });
        return json(
          { entity, id, organizationId, code, name, active: 1 },
          201,
          origin,
        );
      }
      const branchId =
        input.branchId == null || input.branchId === ""
          ? null
          : String(input.branchId).trim();
      if (branchId) {
        const branch = await env.DB.prepare(
          "SELECT id FROM branches WHERE id=? AND organization_id=? AND active=1",
        )
          .bind(branchId, organizationId)
          .first<{ id: string }>();
        if (!branch)
          return json({ error: "الفرع لا يتبع المؤسسة المحددة" }, 400, origin);
      }
      await env.DB.prepare(
        "INSERT INTO departments(id,organization_id,branch_id,code,name,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)",
      )
        .bind(id, organizationId, branchId, code, name, timestamp, timestamp)
        .run();
      await logEnterpriseAudit(env.DB, {
        actorId: currentActor.id,
        actorName: currentActor.name,
        action: "department:create",
        subject: id,
        detail: JSON.stringify({ organizationId, branchId, code, name }),
      });
      return json(
        { entity, id, organizationId, branchId, code, name, active: 1 },
        201,
        origin,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed|already exists/i.test(message))
        return json(
          { error: "يوجد عنصر آخر بالرمز نفسه ضمن هذا النطاق" },
          409,
          origin,
        );
      throw error;
    }
  }

  if (
    path.startsWith("/api/organizational-reference/") &&
    req.method === "PATCH"
  ) {
    if (currentActor.role !== "owner")
      return json(
        { error: "تعديل الهيكل التنظيمي متاح للمالك فقط" },
        403,
        origin,
      );
    const [, , , entity, encodedId] = path.split("/");
    const id = decodeURIComponent(encodedId || "");
    if (!id || !["organization", "branch", "department"].includes(entity))
      return json({ error: "مسار العنصر غير صالح" }, 400, origin);
    const input = await body(req);
    const name = input.name == null ? null : String(input.name).trim();
    const code = input.code == null ? null : String(input.code).trim();
    const active =
      input.active == null
        ? null
        : input.active === true
          ? 1
          : input.active === false
            ? 0
            : -1;
    const timezone =
      input.timezone == null ? null : String(input.timezone).trim();
    if (name !== null && (!name || name.length > 120))
      return json({ error: "اسم العنصر غير صالح" }, 400, origin);
    if (code !== null && !/^[A-Za-z0-9._-]{2,40}$/.test(code))
      return json({ error: "رمز العنصر غير صالح" }, 400, origin);
    if (active === -1)
      return json({ error: "قيمة الأرشفة غير صالحة" }, 400, origin);
    if (entity !== "organization" && timezone !== null)
      return json({ error: "المنطقة الزمنية تخص المؤسسة فقط" }, 400, origin);
    if (timezone !== null && !isValidTimeZone(timezone))
      return json({ error: "المنطقة الزمنية غير صالحة" }, 400, origin);
    const table =
      entity === "organization"
        ? "organizations"
        : entity === "branch"
          ? "branches"
          : "departments";
    const current = await env.DB.prepare(
      `SELECT id,active FROM ${table} WHERE id=? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: string; active: number }>();
    if (!current) return json({ error: "العنصر غير موجود" }, 404, origin);
    if (active === 0 && current.active !== 0) {
      const references =
        entity === "organization"
          ? await env.DB.prepare(
              "SELECT (SELECT COUNT(*) FROM employees WHERE organization_id=?) + (SELECT COUNT(*) FROM branches WHERE organization_id=? AND active=1) AS count",
            )
              .bind(id, id)
              .first<{ count: number }>()
          : entity === "branch"
            ? await env.DB.prepare(
                "SELECT (SELECT COUNT(*) FROM employees WHERE branch_id=?) + (SELECT COUNT(*) FROM departments WHERE branch_id=? AND active=1) AS count",
              )
                .bind(id, id)
                .first<{ count: number }>()
            : await env.DB.prepare(
                "SELECT COUNT(*) AS count FROM employees WHERE department_id=?",
              )
                .bind(id)
                .first<{ count: number }>();
      if (Number(references?.count || 0) > 0)
        return json(
          {
            error:
              "لا يمكن أرشفة العنصر قبل نقل الموظفين أو أرشفة العناصر التابعة",
          },
          409,
          origin,
        );
    }
    const assignments: string[] = [];
    const bindings: unknown[] = [];
    if (name !== null) {
      assignments.push("name=?");
      bindings.push(name);
    }
    if (code !== null) {
      assignments.push("code=?");
      bindings.push(code);
    }
    if (timezone !== null && entity === "organization") {
      assignments.push("timezone=?");
      bindings.push(timezone);
    }
    if (active !== null) {
      assignments.push("active=?");
      bindings.push(active);
    }
    if (!assignments.length)
      return json({ error: "لا توجد تغييرات لحفظها" }, 400, origin);
    assignments.push("updated_at=?");
    bindings.push(new Date().toISOString(), id);
    try {
      await env.DB.prepare(
        `UPDATE ${table} SET ${assignments.join(",")} WHERE id=?`,
      )
        .bind(...bindings)
        .run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed/i.test(message))
        return json(
          { error: "الرمز مستخدم بالفعل ضمن هذا النطاق" },
          409,
          origin,
        );
      throw error;
    }
    await logEnterpriseAudit(env.DB, {
      actorId: currentActor.id,
      actorName: currentActor.name,
      action: active === 0 ? `${entity}:archive` : `${entity}:update`,
      subject: id,
      detail: JSON.stringify({ name, code, timezone, active }),
    });
    return json(
      { entity, id, updated: true, active: active ?? current.active },
      200,
      origin,
    );
  }

  // ---- effective-dated enterprise attendance policies ------------------
  if (path === "/api/enterprise/policies" && req.method === "GET") {
    if (!canManage(currentActor) && currentActor.role !== "supervisor")
      return json({ error: "غير مصرح" }, 403, origin);
    const effectiveDate = String(url.searchParams.get("date") || "").trim();
    if (effectiveDate && !isDateKey(effectiveDate))
      return json({ error: "تاريخ السياسة غير صالح" }, 400, origin);
    const actorScope =
      currentActor.role === "owner"
        ? null
        : await env.DB.prepare(
            "SELECT organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
          )
            .bind(currentActor.id)
            .first<{
              organizationId: string | null;
              branchId: string | null;
              departmentId: string | null;
            }>();
    if (currentActor.role !== "owner" && !actorScope?.organizationId)
      return json({ error: "لا يوجد نطاق مؤسسي مرتبط بحسابك" }, 403, origin);
    const requestedOrganization = String(
      url.searchParams.get("organizationId") || "",
    ).trim();
    if (
      actorScope?.organizationId &&
      requestedOrganization &&
      requestedOrganization !== actorScope.organizationId
    )
      return json({ error: "المؤسسة خارج نطاقك الإداري" }, 403, origin);
    const conditions = ["active=1"];
    const bindings: unknown[] = [];
    if (currentActor.role !== "owner") {
      conditions.push("organization_id=?");
      bindings.push(actorScope!.organizationId);
      conditions.push("(? IS NULL OR branch_id IS NULL OR branch_id=?)");
      bindings.push(actorScope!.branchId, actorScope!.branchId);
      conditions.push(
        "(? IS NULL OR department_id IS NULL OR department_id=?)",
      );
      bindings.push(actorScope!.departmentId, actorScope!.departmentId);
    } else if (requestedOrganization) {
      conditions.push("organization_id=?");
      bindings.push(requestedOrganization);
    }
    if (effectiveDate) {
      conditions.push(
        "effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",
      );
      bindings.push(effectiveDate, effectiveDate);
    }
    const rows = await env.DB.prepare(
      `SELECT id,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,version,policy_json AS policyJson,effective_from AS effectiveFrom,effective_to AS effectiveTo,active,created_by AS createdBy,created_at AS createdAt,updated_at AS updatedAt FROM enterprise_policies WHERE ${conditions.join(" AND ")} ORDER BY organization_id,branch_id,department_id,effective_from DESC,version DESC LIMIT 1000`,
    )
      .bind(...bindings)
      .all();
    const policies = (rows.results || []).map((row: any) => {
      let policy: unknown;
      try {
        policy = JSON.parse(String(row.policyJson));
      } catch {
        policy = null;
      }
      return { ...row, policy };
    });
    return json(
      { policies, effectiveDate: effectiveDate || null },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/policies" && req.method === "POST") {
    if (currentActor.role !== "owner")
      return json(
        { error: "إدارة سياسات الحضور متاحة للمالك فقط" },
        403,
        origin,
      );
    const input = await body(req);
    const organizationId = String(input.organizationId || "").trim();
    const branchId =
      input.branchId == null || input.branchId === ""
        ? null
        : String(input.branchId).trim();
    const departmentId =
      input.departmentId == null || input.departmentId === ""
        ? null
        : String(input.departmentId).trim();
    const version = String(input.version || "").trim();
    const effectiveFrom = String(input.effectiveFrom || "").trim();
    const effectiveTo =
      input.effectiveTo == null || input.effectiveTo === ""
        ? null
        : String(input.effectiveTo).trim();
    const reason = String(input.reason || "").trim();
    if (
      !organizationId ||
      !/^[A-Za-z0-9._-]{3,80}$/.test(version) ||
      !isDateKey(effectiveFrom) ||
      (effectiveTo &&
        (!isDateKey(effectiveTo) || effectiveTo < effectiveFrom)) ||
      !reason ||
      reason.length > 1000
    )
      return json(
        { error: "بيانات السياسة أو سبب التغيير غير صالح" },
        400,
        origin,
      );
    const policy = validateAttendancePolicy(input.policy, version);
    if (!policy)
      return json({ error: "قيم سياسة الحضور غير صالحة" }, 400, origin);
    const duplicateVersion = await env.DB.prepare(
      "SELECT id FROM enterprise_policies WHERE organization_id=? AND COALESCE(branch_id,'')=COALESCE(?,'') AND COALESCE(department_id,'')=COALESCE(?,'') AND version=? LIMIT 1",
    )
      .bind(organizationId, branchId, departmentId, version)
      .first<{ id: string }>();
    if (duplicateVersion)
      return json(
        { error: "رقم إصدار السياسة مستخدم مسبقاً ضمن النطاق نفسه" },
        409,
        origin,
      );
    const organization = await env.DB.prepare(
      "SELECT id FROM organizations WHERE id=? AND active=1",
    )
      .bind(organizationId)
      .first<{ id: string }>();
    if (!organization)
      return json({ error: "المؤسسة غير موجودة أو غير نشطة" }, 404, origin);
    if (branchId) {
      const branch = await env.DB.prepare(
        "SELECT id FROM branches WHERE id=? AND organization_id=? AND active=1",
      )
        .bind(branchId, organizationId)
        .first<{ id: string }>();
      if (!branch)
        return json({ error: "الفرع لا يتبع المؤسسة المحددة" }, 400, origin);
    }
    if (departmentId) {
      const department = await env.DB.prepare(
        "SELECT id FROM departments WHERE id=? AND organization_id=? AND (? IS NULL OR branch_id=? ) AND active=1",
      )
        .bind(departmentId, organizationId, branchId, branchId)
        .first<{ id: string }>();
      if (!department)
        return json(
          { error: "القسم لا يتبع المؤسسة/الفرع المحدد" },
          400,
          origin,
        );
    }
    const overlappingFuture = await env.DB.prepare(
      "SELECT id FROM enterprise_policies WHERE organization_id=? AND COALESCE(branch_id,'')=COALESCE(?,'') AND COALESCE(department_id,'')=COALESCE(?,'') AND active=1 AND effective_from<=COALESCE(?,'9999-12-31') AND COALESCE(effective_to,'9999-12-31')>=? AND effective_from>? LIMIT 1",
    )
      .bind(
        organizationId,
        branchId,
        departmentId,
        effectiveTo,
        effectiveFrom,
        effectiveFrom,
      )
      .first<{ id: string }>();
    if (overlappingFuture)
      return json(
        {
          error:
            "توجد نسخة سياسة مستقبلية متداخلة؛ اختر تاريخاً لاحقاً أو عالج النسخة المستقبلية أولاً",
        },
        409,
        origin,
      );
    const previousDay = new Date(
      Date.parse(effectiveFrom + "T00:00:00.000Z") - 86400000,
    )
      .toISOString()
      .slice(0, 10);
    const id = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const results = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO enterprise_policies(id,organization_id,branch_id,department_id,version,policy_json,effective_from,effective_to,active,created_by,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,1,?,?,? WHERE NOT EXISTS (SELECT 1 FROM enterprise_policies p WHERE p.organization_id=? AND COALESCE(p.branch_id,'')=COALESCE(?,'') AND COALESCE(p.department_id,'')=COALESCE(?,'') AND p.active=1 AND p.effective_from>? AND p.effective_from<=COALESCE(?,'9999-12-31') AND COALESCE(p.effective_to,'9999-12-31')>=?)",
      ).bind(
        id,
        organizationId,
        branchId,
        departmentId,
        version,
        JSON.stringify(policy),
        effectiveFrom,
        effectiveTo,
        currentActor.id,
        timestamp,
        timestamp,
        organizationId,
        branchId,
        departmentId,
        effectiveFrom,
        effectiveTo,
        effectiveFrom,
      ),
      env.DB.prepare(
        "UPDATE enterprise_policies SET effective_to=?,updated_at=? WHERE organization_id=? AND branch_id IS ? AND department_id IS ? AND active=1 AND effective_from<? AND (effective_to IS NULL OR effective_to>=?) AND EXISTS (SELECT 1 FROM enterprise_policies WHERE id=?)",
      ).bind(
        previousDay,
        timestamp,
        organizationId,
        branchId,
        departmentId,
        effectiveFrom,
        effectiveFrom,
        id,
      ),
      env.DB.prepare(
        "UPDATE enterprise_policies SET active=0,updated_at=? WHERE organization_id=? AND branch_id IS ? AND department_id IS ? AND active=1 AND effective_from=? AND id<>? AND EXISTS (SELECT 1 FROM enterprise_policies WHERE id=?)",
      ).bind(
        timestamp,
        organizationId,
        branchId,
        departmentId,
        effectiveFrom,
        id,
        id,
      ),
    ]);
    if (Number((results[0] as any)?.meta?.changes || 0) !== 1)
      return json(
        { error: "تعارضت السياسة مع نسخة فعالة أخرى؛ لم يتم حفظها" },
        409,
        origin,
      );
    await logEnterpriseAudit(env.DB, {
      actorId: currentActor.id,
      actorName: currentActor.name,
      action: "attendance:policy:create",
      subject: id,
      detail: JSON.stringify({
        organizationId,
        branchId,
        departmentId,
        version,
        effectiveFrom,
        effectiveTo,
        reason,
      }),
    });
    return json(
      {
        id,
        organizationId,
        branchId,
        departmentId,
        version,
        effectiveFrom,
        effectiveTo,
        supersededPolicies:
          Number((results[1] as any)?.meta?.changes || 0) +
          Number((results[2] as any)?.meta?.changes || 0),
        policy,
      },
      201,
      origin,
    );
  }

  // ---- evaluation / recomputation ---------------------------------------
  if (path === "/api/enterprise/evaluations" && req.method === "GET") {
    const from = String(url.searchParams.get("from") || "");
    const to = String(url.searchParams.get("to") || "");
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (employeeId && !(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const employeeIds = employeeId
      ? [employeeId]
      : currentActor.role !== "owner"
        ? (await listEmployeeIdsInScope(env.DB, currentActor)) || []
        : undefined;
    const resetCutoff = await env.DB.prepare(
      "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
    ).first<{ value: string }>();
    const operationalStart = String(resetCutoff?.value || "").slice(0, 10);
    if (operationalStart && to < operationalStart) {
      return json({ contractVersion: CONTRACT_VERSION, from, to, evaluations: [] }, 200, origin);
    }
    const effectiveFrom = operationalStart && from < operationalStart ? operationalStart : from;
    const records = await listEvaluations(env.DB, {
      employeeId: employeeId || undefined,
      employeeIds,
      fromDay: effectiveFrom,
      toDay: to,
    });
    return json(
      { contractVersion: CONTRACT_VERSION, from: effectiveFrom, to, evaluations: records },
      200,
      origin,
    );
  }

  if (
    path === "/api/enterprise/evaluations/recompute" &&
    req.method === "POST"
  ) {
    if (!canManage(currentActor))
      return json({ error: "غير مصرح" }, 403, origin);
    const input = await body(req);
    const from = String(input.from || input.date || "");
    const to = String(input.to || input.date || "");
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    if (!String(input.reason || "").trim())
      return json({ error: "سبب إعادة الحساب مطلوب" }, 400, origin);
    let employeeIds = Array.isArray(input.employeeIds)
      ? input.employeeIds.map(String)
      : undefined;
    if (currentActor.role !== "owner") {
      const allowedIds =
        (await listEmployeeIdsInScope(env.DB, currentActor)) || [];
      if (employeeIds && employeeIds.some((id) => !allowedIds.includes(id)))
        return json(
          { error: "تتضمن إعادة الحساب موظفين خارج نطاقك الإداري" },
          403,
          origin,
        );
      employeeIds = employeeIds || allowedIds;
      if (!employeeIds.length)
        return json(
          { error: "لا يوجد موظفون ضمن نطاقك لإعادة الحساب" },
          403,
          origin,
        );
    }
    const results = await calculateAttendanceThroughCentralEngine(env, {
      from,
      to,
      employeeIds,
      persist: true,
      reason: String(input.reason),
    });
    const saved = results.reduce(
      (total, result) => total + result.saved.length,
      0,
    );
    await logEnterpriseAudit(env.DB, {
      actorId: currentActor.id,
      actorName: currentActor.name,
      action: "evaluation:recompute",
      subject: `${from}..${to}`,
      detail: `${saved} تقييم — ${input.reason}`,
    });
    return json(
      {
        contractVersion: CONTRACT_VERSION,
        from,
        to,
        employees: results.length,
        saved,
        results: results.map((result) => ({
          employeeId: result.employee.id,
          shifts: result.shifts.length,
          evaluations: result.evaluations,
        })),
      },
      200,
      origin,
    );
  }

  if (path === "/api/enterprise/evaluations/preview" && req.method === "GET") {
    const from = String(url.searchParams.get("from") || "");
    const to = String(url.searchParams.get("to") || from);
    if (!isValidDateRange(from, to))
      return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
    const employeeId = scopedEmployeeId(
      currentActor,
      url.searchParams.get("employeeId"),
    );
    if (!employeeId) return json({ error: "employeeId مطلوب" }, 400, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
    const result = await evaluateEmployee(env, employeeId, from, to, {
      persist: false,
    });
    if (!result) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
    return json(
      {
        contractVersion: CONTRACT_VERSION,
        employeeId,
        timezone: result.timezone,
        shifts: result.shifts,
        evaluations: result.evaluations,
        unassigned: result.pairing.unassigned,
      },
      200,
      origin,
    );
  }

  // ---- effective-dated employee lifecycle -------------------------------
  const lifecycleMatch = path.match(
    /^\/api\/enterprise\/employees\/([^/]+)\/lifecycle$/,
  );
  if (lifecycleMatch) {
    const employeeId = decodeURIComponent(lifecycleMatch[1]);
    const employee = await requireEmployee(env, employeeId);
    if (!employee) return json({ error: "EMPLOYEE_NOT_FOUND" }, 404, origin);
    if (!(await canAccessEmployee(env, currentActor, employeeId)))
      return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);

    if (req.method === "GET") {
      const from = url.searchParams.get("from") || undefined;
      const to = url.searchParams.get("to") || undefined;
      if (
        (from && !isDateKey(from)) ||
        (to && !isDateKey(to)) ||
        (from && to && from > to)
      )
        return json({ error: "نطاق تاريخ غير صالح" }, 400, origin);
      const events = await listEmployeeLifecycleEvents(
        env.DB,
        employeeId,
        from,
        to,
      );
      return json({ employeeId, events }, 200, origin);
    }

    if (req.method === "POST") {
      if (!canManage(currentActor))
        return json({ error: "غير مصرح" }, 403, origin);
      const input = await body(req);
      const eventType = String(input.eventType || "").toUpperCase();
      if (!EMPLOYEE_LIFECYCLE_EVENT_TYPES.includes(eventType as any))
        return json({ error: "LIFECYCLE_EVENT_INVALID" }, 400, origin);
      const lifecycleTimezone = await systemTimeZone(env);
      const lifecycleCreatedAt = new Date().toISOString();
      const result = await appendEmployeeLifecycleEvent(env.DB, {
        employeeId,
        eventType: eventType as (typeof EMPLOYEE_LIFECYCLE_EVENT_TYPES)[number],
        effectiveDate: String(input.effectiveDate || ""),
        data: input.data,
        reason: String(input.reason || ""),
        createdBy: currentActor.id,
        createdAt: lifecycleCreatedAt,
        syncStatusAsOf: dayKey(new Date(), lifecycleTimezone),
        fallbackStatus: employee.status,
        audit: {
          actorId: currentActor.id,
          actorName: currentActor.name,
          action: `employee:lifecycle:${eventType.toLowerCase()}`,
          subject: employeeId,
          detail: JSON.stringify({
            effectiveDate: input.effectiveDate,
            reason: input.reason,
            data: input.data || {},
          }),
          timestamp: lifecycleCreatedAt,
        },
      });
      if ("ok" in result && result.ok === false)
        return json({ error: result.error, code: result.code }, 400, origin);
      return json(result, 201, origin);
    }

    return json({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
  }

  // ---- employees & time zone resolution helper --------------------------
  if (path === "/api/enterprise/employees" && req.method === "GET") {
    if (!canManage(currentActor) && currentActor.role !== "supervisor") {
      return json({ error: "غير مصرح" }, 403, origin);
    }
    const allowedIds = await listEmployeeIdsInScope(env.DB, currentActor);
    const employees = await listEmployees(env.DB, allowedIds || undefined);
    const timezone = await systemTimeZone(env);
    const today = dayKey(new Date(), timezone);
    const lifecycleByEmployee = await listEmployeeLifecycleEventsForEmployees(
      env.DB,
      employees.map((employee) => employee.id),
    );
    const currentEmployees = employees.map((employee) => ({
      ...employee,
      status: employeeStatusFromLifecycle(
        lifecycleByEmployee[employee.id] || [],
        today,
        employee.status,
      ),
    }));
    return json({ employees: currentEmployees }, 200, origin);
  }

  if (path === "/api/enterprise/timezone/resolve" && req.method === "GET") {
    const instant = String(
      url.searchParams.get("at") || new Date().toISOString(),
    );
    if (!Number.isFinite(new Date(instant).getTime()))
      return json({ error: "وقت غير صالح" }, 400, origin);
    const fallback = await systemTimeZone(env);
    const resolved = await resolveTimeZoneAt(
      env.DB,
      new Date(instant).toISOString(),
      fallback,
    );
    const resolver = await timeZoneResolver(env, fallback);
    return json(
      { ...resolved, resolvedForReport: resolver(instant) },
      200,
      origin,
    );
  }

  return json({ error: "NOT_FOUND" }, 404, origin);
}
