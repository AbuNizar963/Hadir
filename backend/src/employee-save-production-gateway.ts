import base, { HadirRealtime } from "./device-rebind-gateway";
import { generateDailyReportPdf } from "./report-pdf";
import { refreshProfessionalAttendanceFact } from "./professional-attendance-fact-builder";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { administratorCanAccessEmployee, resolveOrganizationAssignment } from "./organizational-scope";
import { addDays, dayKey } from "./enterprise/time";
import { DEFAULT_POLICY_VERSION } from "./enterprise/types";
import { resolveEmployeeStatusAt } from "./enterprise/repository";
import { rejectUntrustedOrigin, resolveAllowedOrigin } from "./cors";
import { isSessionExpired } from "./session-expiry";
import {
  validateEmployeeArrayFields,
  validateEmployeeBooleanFields,
} from "./employee-input-validation";
import { normalizeEmployeeSpecialties } from "./employee-assignment-history";

type Env = {
  DB: D1Database;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  APP_TIMEZONE?: string;
  JWT_SECRET?: string;
  OWNER_RECOVERY_CODE?: string;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  BROWSER?: BrowserRun;
};

type Actor = {
  id: string;
  name: string;
  role: "owner" | "manager" | "supervisor" | "staff";
};

const SESSION_COOKIE = "hadir_session";
const now = () => new Date().toISOString();
const json = (data: unknown, status = 200, origin = "") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id, x-requested-with",
      "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      "access-control-max-age": "86400",
      vary: "Origin",
      "cache-control": "no-store",
    },
  });

function origin(req: Request, env: Env) {
  return resolveAllowedOrigin(req, env, true);
}

function preflight(req: Request, env: Env, o: string) {
  const requestedHeaders = String(
    req.headers.get("access-control-request-headers") || "",
  ).trim();
  return new Response(null, {
    status: 204,
    headers: {
      ...(o ? { "access-control-allow-origin": o } : {}),
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        requestedHeaders ||
        "content-type, authorization, x-device-id, x-requested-with",
      "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      "access-control-max-age": "86400",
      vary: "Origin, Access-Control-Request-Headers, Access-Control-Request-Method",
      "cache-control": "no-store",
    },
  });
}

function token(req: Request) {
  const cookie = req.headers.get("cookie") || "";
  const item = cookie
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${SESSION_COOKIE}=`));
  return (
    req.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ||
    (item ? decodeURIComponent(item.slice(SESSION_COOKIE.length + 1)) : "")
  );
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest))
    binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function actor(req: Request, env: Env): Promise<Actor | null> {
  const raw = token(req);
  if (!raw) return null;
  try {
    const hash = await sha256(raw);
    const session = await env.DB.prepare(
      `SELECT user_id AS userId,
              user_type AS userType,
              created_at AS createdAt,
              last_seen_at AS lastSeenAt,
              revoked_at AS revokedAt
         FROM auth_sessions
        WHERE token_hash=?
        LIMIT 1`,
    )
      .bind(hash)
      .first<any>();
    if (!session || session.revokedAt || session.userType !== "admin") return null;
    if (isSessionExpired(session.createdAt, session.lastSeenAt)) {
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")
        .bind(new Date().toISOString(), hash).run().catch(() => undefined);
      return null;
    }
    const row = await env.DB.prepare(
      "SELECT id,name,role,active FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    )
      .bind(session.userId)
      .first<any>();
    return row
      ? { id: String(row.id), name: String(row.name || ""), role: row.role }
      : null;
  } catch {
    return null;
  }
}

function employeeOut(row: any, policyMinutes = 0, statusOverride?: string) {
  let specialties: string[] = [];
  let workDays: number[] = [];
  try {
    specialties = JSON.parse(String(row.specialties_json || "[]"));
  } catch (error) {
    console.warn(
      "Invalid employee specialties JSON in employee record.",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  try {
    workDays = JSON.parse(String(row.work_days_json || "[]"));
  } catch (error) {
    console.warn(
      "Invalid employee work-days JSON in employee record.",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  return {
    id: String(row.id),
    profileVersion: String(row.profile_version || ""),
    scheduleVersion: String(row.schedule_version || ""),
    jobNumber: String(row.job_number || ""),
    name: String(row.name || ""),
    phone: String(row.phone || ""),
    pinHash: "",
    status: statusOverride ?? row.status,
    deviceId: row.device_id,
    deviceLabel: row.device_label,
    createdAt: row.created_at,
    scheduleType: row.schedule_type,
    rotationStartDate: row.rotation_start_date,
    avatar: row.avatar || null,
    workStartTime: row.work_start_time,
    workEndTime: row.work_end_time,
    rotationDailyAttendanceEnabled: Boolean(
      row.rotation_daily_attendance_enabled,
    ),
    rotationDailyAttendanceTime: row.rotation_daily_attendance_time || null,
    rotationDailyAttendanceGraceMinutes: Number(
      row.rotation_daily_attendance_grace_minutes ?? 0,
    ),
    gracePeriodMinutes: Number(row.grace_period_minutes ?? 0),
    earlyCheckoutGraceMinutes: policyMinutes,
    role: row.role,
    jobRole: row.job_role || null,
    locationId: row.location_id,
    organizationId: row.organization_id || null,
    branchId: row.branch_id || null,
    departmentId: row.department_id || null,
    rotationDaysOn: row.rotation_days_on,
    rotationDaysOff: row.rotation_days_off,
    specialties,
    workDays,
    isVip: Boolean(row.is_vip),
    autoCheckIn: Boolean(row.auto_check_in),
    autoCheckOut: Boolean(row.auto_check_out),
  };
}

function normalizeClockTime(value: unknown): string | null {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const hour = Number(match[1]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

function isValidClockTime(value: unknown): boolean {
  return normalizeClockTime(value) !== null;
}

function isValidIsoDay(value: unknown): boolean {
  const day = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day
  );
}

function jsonArray(value: unknown): unknown[] {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function scheduleSnapshot(employee: any, body: Record<string, any>) {
  const kind = String(body.scheduleType ?? employee.schedule_type ?? "ADMIN").toUpperCase() === "ROTATION"
    ? "ROTATION"
    : "FIXED";
  const start = body.workStartTime ?? employee.work_start_time ?? null;
  const end = body.workEndTime ?? employee.work_end_time ?? null;
  const snapshot: Record<string, unknown> = {
    kind,
    workDays: Array.isArray(body.workDays) ? body.workDays : jsonArray(employee.work_days_json),
    segments: [{ start, end }],
    graceMinutes: Number(body.gracePeriodMinutes ?? employee.grace_period_minutes ?? 10),
  };
  if (kind === "ROTATION") {
    const onDays = Math.max(1, Number(body.rotationDaysOn ?? employee.rotation_days_on ?? 4));
    snapshot.rotation = {
      anchorDate: body.rotationStartDate ?? employee.rotation_start_date,
      onDays,
      offDays: Number(body.rotationDaysOff ?? employee.rotation_days_off ?? 4),
      startTime: start,
      shiftDurationMinutes: onDays * 24 * 60,
      dailyAttendanceEnabled: Number(
        body.rotationDailyAttendanceEnabled ?? employee.rotation_daily_attendance_enabled ?? 0,
      ) === 1,
      dailyAttendanceTime:
        body.rotationDailyAttendanceTime ?? employee.rotation_daily_attendance_time ?? null,
      dailyAttendanceGraceMinutes: Number(
        body.rotationDailyAttendanceGraceMinutes ??
          employee.rotation_daily_attendance_grace_minutes ?? 0,
      ),
    };
  }
  return snapshot;
}

async function saveEmployee(
  req: Request,
  env: Env,
  id: string,
  a: Actor,
  o: string,
) {
  if (!["owner", "manager"].includes(a.role))
    return json({ error: "لا تملك صلاحية الكتابة" }, 403, o);
  const parsedBody = await req.json().catch(() => null);
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody))
    return json({ error: "بيانات الموظف غير صالحة" }, 400, o);
  const body = parsedBody as Record<string, any>;
  if (
    Object.prototype.hasOwnProperty.call(body, "deviceId") ||
    Object.prototype.hasOwnProperty.call(body, "deviceLabel")
  ) {
    return json(
      {
        error:
          "لا يمكن تغيير جهاز الموظف من نموذج تعديل البيانات. استخدم إجراء إعادة ضبط الجهاز أو طلب إعادة الربط المعتمد.",
        code: "DEVICE_CHANGE_REQUIRES_APPROVAL",
      },
      400,
      o,
    );
  }
  const arrayValidation = validateEmployeeArrayFields(body);
  if (arrayValidation.ok === false)
    return json({ error: arrayValidation.error }, 400, o);
  const booleanValidation = validateEmployeeBooleanFields(body);
  if (booleanValidation.ok === false)
    return json({ error: booleanValidation.error }, 400, o);
  if (arrayValidation.specialties !== undefined)
    body.specialties = arrayValidation.specialties;
  if (arrayValidation.workDays !== undefined)
    body.workDays = arrayValidation.workDays;
  const current = await env.DB.prepare(
    "SELECT * FROM employees WHERE id=? LIMIT 1",
  )
    .bind(id)
    .first<any>();
  if (!current) return json({ error: "الموظف غير موجود" }, 404, o);
  if (!(await administratorCanAccessEmployee(env.DB, a, id)))
    return json({ error: "الموظف خارج نطاقك الإداري" }, 403, o);

  const hasExpectedProfileVersion = Object.prototype.hasOwnProperty.call(
    body,
    "expectedProfileVersion",
  );
  const expectedProfileVersion = hasExpectedProfileVersion
    ? String(body.expectedProfileVersion ?? "").trim()
    : undefined;
  if (hasExpectedProfileVersion && !expectedProfileVersion) {
    return json(
      { error: "نسخة بيانات الموظف المطلوبة غير صالحة", code: "EMPLOYEE_VERSION_REQUIRED" },
      400,
      o,
    );
  }
  if (
    expectedProfileVersion !== undefined &&
    expectedProfileVersion !== String(current.profile_version || "")
  ) {
    return json(
      {
        error: "تم تعديل بيانات الموظف بواسطة مستخدم آخر. أعد تحميل البيانات ثم أعد تطبيق تعديلاتك.",
        code: "EMPLOYEE_EDIT_CONFLICT",
      },
      409,
      o,
    );
  }

  const nextScheduleType = String(
    body.scheduleType ?? current.schedule_type ?? "ADMIN",
  )
    .trim()
    .toUpperCase();
  if (
    body.scheduleType !== undefined &&
    !["ADMIN", "ROTATION"].includes(nextScheduleType)
  ) {
    return json({ error: "نوع جدول الدوام غير صالح" }, 400, o);
  }

  for (const key of ["workStartTime", "workEndTime"] as const) {
    if (body[key] === undefined) continue;
    const value =
      body[key] === null || body[key] === ""
        ? null
        : String(body[key]).trim();
    const normalizedTime = value ? normalizeClockTime(value) : null;
    if (value && !normalizedTime) {
      return json(
        { error: key === "workStartTime" ? "وقت بداية الدوام غير صالح؛ استخدم HH:MM" : "وقت نهاية الدوام غير صالح؛ استخدم HH:MM" },
        400,
        o,
      );
    }
    body[key] = normalizedTime;
  }

  if (body.rotationStartDate !== undefined) {
    const value =
      body.rotationStartDate === null || body.rotationStartDate === ""
        ? null
        : String(body.rotationStartDate).trim();
    if (value && !isValidIsoDay(value)) {
      return json({ error: "تاريخ بداية المناوبة غير صالح" }, 400, o);
    }
    body.rotationStartDate = value;
  }

  const currentScheduleType = String(
    current.schedule_type ?? "ADMIN",
  ).trim().toUpperCase();
  const rotationScheduleRelevant =
    currentScheduleType === "ROTATION" || nextScheduleType === "ROTATION";
  const fixedScheduleRelevant =
    currentScheduleType === "ADMIN" && nextScheduleType === "ADMIN";
  const scheduleChanged =
    (body.scheduleType !== undefined &&
      nextScheduleType !== currentScheduleType) ||
    (rotationScheduleRelevant &&
      body.rotationStartDate !== undefined &&
      (String(body.rotationStartDate ?? "").trim() || null) !==
        (String(current.rotation_start_date ?? "").trim() || null)) ||
    (body.workStartTime !== undefined &&
      normalizeClockTime(body.workStartTime) !==
        normalizeClockTime(current.work_start_time)) ||
    (body.workEndTime !== undefined &&
      normalizeClockTime(body.workEndTime) !==
        normalizeClockTime(current.work_end_time)) ||
    (rotationScheduleRelevant &&
      body.rotationDaysOn !== undefined &&
      (body.rotationDaysOn == null || body.rotationDaysOn === ""
        ? null
        : Number(body.rotationDaysOn)) !==
        (current.rotation_days_on == null
          ? null
          : Number(current.rotation_days_on))) ||
    (rotationScheduleRelevant &&
      body.rotationDaysOff !== undefined &&
      (body.rotationDaysOff == null || body.rotationDaysOff === ""
        ? null
        : Number(body.rotationDaysOff)) !==
        (current.rotation_days_off == null
          ? null
          : Number(current.rotation_days_off))) ||
    (rotationScheduleRelevant &&
      body.rotationDailyAttendanceEnabled !== undefined &&
      Number(body.rotationDailyAttendanceEnabled) !==
        Number(current.rotation_daily_attendance_enabled || 0)) ||
    (rotationScheduleRelevant &&
      body.rotationDailyAttendanceTime !== undefined &&
      String(body.rotationDailyAttendanceTime || "") !==
        String(current.rotation_daily_attendance_time || "")) ||
    (rotationScheduleRelevant &&
      body.rotationDailyAttendanceGraceMinutes !== undefined &&
      Number(body.rotationDailyAttendanceGraceMinutes) !==
        Number(current.rotation_daily_attendance_grace_minutes || 0)) ||
    (body.gracePeriodMinutes !== undefined &&
      Number(body.gracePeriodMinutes) !==
        Number(current.grace_period_minutes ?? 10)) ||
    (fixedScheduleRelevant &&
      body.workDays !== undefined &&
      JSON.stringify(
        (Array.isArray(body.workDays) ? body.workDays : [])
          .map(Number)
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
          .sort((left, right) => left - right),
      ) !==
        JSON.stringify(
          jsonArray(current.work_days_json)
            .map(Number)
            .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
            .sort((left, right) => left - right),
        ));

  const hasExpectedScheduleVersion = Object.prototype.hasOwnProperty.call(
    body,
    "expectedScheduleVersion",
  );
  const expectedScheduleVersion = hasExpectedScheduleVersion
    ? String(body.expectedScheduleVersion ?? "").trim()
    : undefined;
  if (expectedProfileVersion !== undefined && scheduleChanged) {
    if (!expectedScheduleVersion) {
      return json(
        {
          error: "نسخة جدول الموظف المطلوبة غير متاحة؛ أعد تحميل بيانات الموظف.",
          code: "EMPLOYEE_SCHEDULE_VERSION_REQUIRED",
        },
        400,
        o,
      );
    }
    if (expectedScheduleVersion !== String(current.schedule_version || "")) {
      return json(
        {
          error: "تم تعديل جدول دوام الموظف بواسطة مستخدم آخر. أعد تحميل الجدول ثم أعد تطبيق تعديلاتك.",
          code: "EMPLOYEE_EDIT_CONFLICT",
        },
        409,
        o,
      );
    }
  }

  if (scheduleChanged) {
    const startTime = Object.prototype.hasOwnProperty.call(body, "workStartTime")
      ? body.workStartTime
      : current.work_start_time;
    const endTime = Object.prototype.hasOwnProperty.call(body, "workEndTime")
      ? body.workEndTime
      : current.work_end_time;
    if (!isValidClockTime(startTime) || !isValidClockTime(endTime)) {
      return json(
        { error: "لا يمكن حفظ جدول الموظف دون وقت بداية ونهاية صالحين بصيغة HH:MM" },
        400,
        o,
      );
    }
  }

  if (scheduleChanged && nextScheduleType === "ROTATION") {
    const rotationStartDate = Object.prototype.hasOwnProperty.call(
      body,
      "rotationStartDate",
    )
      ? body.rotationStartDate
      : current.rotation_start_date;
    if (!isValidIsoDay(rotationStartDate)) {
      return json(
        { error: "لا يمكن حفظ المناوبة دون تاريخ بداية صالح بصيغة YYYY-MM-DD" },
        400,
        o,
      );
    }
  }

  if (
    body.organizationId !== undefined ||
    body.branchId !== undefined ||
    body.departmentId !== undefined
  ) {
    const requestedOrganizationId =
      body.organizationId === ""
        ? current.organization_id
        : body.organizationId ?? current.organization_id;
    const requestedBranchId =
      body.branchId === undefined
        ? current.branch_id
        : body.branchId === "" || body.branchId == null
          ? null
          : body.branchId;
    const requestedDepartmentId =
      body.departmentId === undefined
        ? current.department_id
        : body.departmentId === "" || body.departmentId == null
          ? null
          : body.departmentId;
    const hasOrganization = Boolean(
      String(requestedOrganizationId ?? "").trim(),
    );

    // Employees that have never been assigned to an organization are valid
    // records. The manager form sends all three scope fields as null for them;
    // do not interpret that unchanged, empty scope as an attempted transfer.
    if (!hasOrganization) {
      if (requestedBranchId || requestedDepartmentId) {
        return json(
          { error: "لا يمكن تعيين فرع أو قسم دون مؤسسة صالحة" },
          403,
          o,
        );
      }
      body.organizationId = null;
      body.branchId = null;
      body.departmentId = null;
    } else {
      const assignment = await resolveOrganizationAssignment(env.DB, a, {
        organizationId: requestedOrganizationId,
        branchId: requestedBranchId,
        departmentId: requestedDepartmentId,
      });
      if (!assignment) {
        return json(
          { error: "لا يمكن نقل الموظف خارج النطاق المؤسسي المصرح به" },
          403,
          o,
        );
      }
      body.organizationId = assignment.organizationId;
      body.branchId = assignment.branchId;
      body.departmentId = assignment.departmentId;
    }
  }

  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const systemDay = dayKey(new Date(), timezone);
  let effectiveScheduleSnapshot: Record<string, unknown> | null = null;
  let previousEffectiveScheduleSnapshot: Record<string, unknown> | null = null;
  if (scheduleChanged) {
    const scheduleTable = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schedule_assignments' LIMIT 1",
    ).first<{ name: string }>();
    if (scheduleTable) {
      const activeSchedule = await env.DB.prepare(
        `SELECT schedule_json AS scheduleJson
           FROM schedule_assignments
          WHERE employee_id=?
            AND effective_from<=?
            AND (effective_to IS NULL OR effective_to>=?)
          ORDER BY effective_from DESC
          LIMIT 1`,
      ).bind(id, systemDay, systemDay).first<{ scheduleJson: string }>();
      if (activeSchedule?.scheduleJson) {
        let parsedSchedule: unknown;
        try {
          parsedSchedule = JSON.parse(String(activeSchedule.scheduleJson));
        } catch {
          return json(
            {
              error: "تعذر تعديل جدول الموظف لأن إسناد الدوام الساري يحتوي بيانات غير صالحة؛ لم يتم حفظ أي تعديل.",
              code: "SCHEDULE_HISTORY_INVALID",
            },
            409,
            o,
          );
        }
        if (
          !parsedSchedule ||
          typeof parsedSchedule !== "object" ||
          Array.isArray(parsedSchedule)
        ) {
          return json(
            {
              error: "تعذر تعديل جدول الموظف لأن بنية إسناد الدوام الساري غير صالحة؛ لم يتم حفظ أي تعديل.",
              code: "SCHEDULE_HISTORY_INVALID",
            },
            409,
            o,
          );
        }
        {
          const existingSchedule = parsedSchedule as Record<string, unknown>;
          const scheduleKind = String(existingSchedule.kind || "").toUpperCase();
          if (!["FIXED", "FLEXIBLE", "ROTATION", "SPLIT", "ON_CALL"].includes(scheduleKind)) {
            return json(
              {
                error: "نوع إسناد الدوام الساري غير معروف؛ لم يتم حفظ أي تعديل.",
                code: "SCHEDULE_HISTORY_INVALID",
              },
              409,
              o,
            );
          }
          previousEffectiveScheduleSnapshot = existingSchedule;
          const segments = Array.isArray(existingSchedule.segments)
            ? existingSchedule.segments
            : [];
          const advancedSchedule =
            ["FLEXIBLE", "SPLIT", "ON_CALL"].includes(
              String(existingSchedule.kind || "").toUpperCase(),
            ) || segments.length > 1;
          const scheduleShapeChanged =
            (body.scheduleType !== undefined &&
              nextScheduleType !== currentScheduleType) ||
            (rotationScheduleRelevant &&
              body.rotationStartDate !== undefined &&
              (String(body.rotationStartDate ?? "").trim() || null) !==
                (String(current.rotation_start_date ?? "").trim() || null)) ||
            (body.workStartTime !== undefined &&
              normalizeClockTime(body.workStartTime) !==
                normalizeClockTime(current.work_start_time)) ||
            (body.workEndTime !== undefined &&
              normalizeClockTime(body.workEndTime) !==
                normalizeClockTime(current.work_end_time)) ||
            (rotationScheduleRelevant &&
              body.rotationDaysOn !== undefined &&
              (body.rotationDaysOn == null || body.rotationDaysOn === ""
                ? null
                : Number(body.rotationDaysOn)) !==
                (current.rotation_days_on == null
                  ? null
                  : Number(current.rotation_days_on))) ||
            (rotationScheduleRelevant &&
              body.rotationDaysOff !== undefined &&
              (body.rotationDaysOff == null || body.rotationDaysOff === ""
                ? null
                : Number(body.rotationDaysOff)) !==
                (current.rotation_days_off == null
                  ? null
                  : Number(current.rotation_days_off))) ||
            (fixedScheduleRelevant &&
              body.workDays !== undefined &&
              JSON.stringify(
                (Array.isArray(body.workDays) ? body.workDays : [])
                  .map(Number)
                  .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
                  .sort((left, right) => left - right),
              ) !==
                JSON.stringify(
                  jsonArray(current.work_days_json)
                    .map(Number)
                    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
                    .sort((left, right) => left - right),
                ));
          if (advancedSchedule && scheduleShapeChanged) {
            return json(
              {
                error: "جدول الموظف الحالي يحتوي فترات أو نوع دوام متقدماً؛ عدّله من شاشة إسناد الجداول حتى لا تُفقد تفاصيله.",
                code: "ADVANCED_SCHEDULE_REQUIRES_SCHEDULE_EDITOR",
              },
              409,
              o,
            );
          }
          if (advancedSchedule) {
            effectiveScheduleSnapshot = {
              ...existingSchedule,
              graceMinutes: Number(
                body.gracePeriodMinutes ??
                  existingSchedule.graceMinutes ??
                  current.grace_period_minutes ??
                  10,
              ),
            };
          }
        }
      }
    }
    effectiveScheduleSnapshot ||= scheduleSnapshot(current, body);
  }
  const lifecycleTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
  ).first<{ name: string }>();
  const legacyStatus = current.status === "active"
    ? "active"
    : current.status === "suspended"
      ? "suspended"
      : "terminated";
  const currentStatus = lifecycleTable
    ? await resolveEmployeeStatusAt(env.DB, id, systemDay, legacyStatus)
    : legacyStatus;

  const sets: string[] = [];
  const values: any[] = [];
  if (body.status !== undefined && !["active", "suspended", "inactive", "terminated"].includes(String(body.status))) {
    return json({ error: "حالة الموظف غير صالحة" }, 400, o);
  }
  const requestedStatus = body.status === undefined
    ? currentStatus
    : body.status === "active"
      ? "active"
      : body.status === "suspended"
        ? "suspended"
        : "terminated";

  // Older production schemas constrain employees.status to active/suspended.
  // The immutable lifecycle event is authoritative for termination; mirror the
  // same schema-aware fallback used by the DELETE archive route.
  let storedStatus: string = requestedStatus;
  if (requestedStatus === "terminated") {
    const employeeSchema = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='employees' LIMIT 1",
    ).first<{ sql: string }>();
    storedStatus = String(employeeSchema?.sql || "").includes("'inactive'")
      ? "inactive"
      : "suspended";
  }
  if (currentStatus === "terminated" && requestedStatus === "suspended") {
    return json({ error: "يجب إعادة تعيين الموظف قبل إيقافه" }, 400, o);
  }
  const lifecycleEventTypes: Array<"RESUME" | "REHIRE" | "SUSPEND" | "TERMINATE" | "TRANSFER"> = [];
  if (currentStatus !== requestedStatus) {
    if (requestedStatus === "active") lifecycleEventTypes.push(currentStatus === "terminated" ? "REHIRE" : "RESUME");
    else if (requestedStatus === "suspended") lifecycleEventTypes.push("SUSPEND");
    else lifecycleEventTypes.push("TERMINATE");
  }
  if (body.locationId !== undefined) {
    body.locationId =
      body.locationId == null || String(body.locationId).trim() === ""
        ? null
        : String(body.locationId).trim();
  }

  const transferChanges: Record<string, { from: unknown; to: unknown }> = {};
  const identityChanges: Record<string, { from: unknown; to: unknown }> = {};
  for (const [bodyKey, column] of [
    ["name", "name"],
    ["jobNumber", "job_number"],
    ["phone", "phone"],
  ] as const) {
    if (body[bodyKey] === undefined) continue;
    const rawValue = body[bodyKey] == null ? "" : String(body[bodyKey]);
    const nextValue = bodyKey === "phone"
      ? rawValue.trim().slice(0, 32)
      : rawValue.normalize("NFC").trim();
    if (bodyKey === "name" && !nextValue) {
      return json({ error: "اسم الموظف لا يمكن أن يكون فارغاً" }, 400, o);
    }
    const previousValue = current[column] == null ? "" : String(current[column]);
    if (previousValue !== nextValue) {
      identityChanges[column] = {
        from: current[column] ?? null,
        to: nextValue,
      };
    }
    body[bodyKey] = nextValue;
  }
  // Queue one combined TRANSFER event after identity and assignment changes
  // have both been collected, so a single save cannot duplicate the ledger row.
  for (const [bodyKey, column] of [
    ["organizationId", "organization_id"],
    ["branchId", "branch_id"],
    ["departmentId", "department_id"],
    ["locationId", "location_id"],
  ] as const) {
    if (body[bodyKey] === undefined) continue;
    const nextValue = body[bodyKey] === "" ? null : body[bodyKey];
    if (String(nextValue ?? "") !== String(current[column] ?? "")) {
      transferChanges[column] = { from: current[column] ?? null, to: nextValue };
    }
  }
  if (body.jobRole !== undefined) {
    const nextJobRole = body.jobRole == null || String(body.jobRole).trim() === ""
      ? null
      : String(body.jobRole).normalize("NFC").trim();
    const previousJobRole = current.job_role == null || String(current.job_role).trim() === ""
      ? null
      : String(current.job_role).normalize("NFC").trim();
    body.jobRole = nextJobRole;
    if (previousJobRole !== nextJobRole) {
      transferChanges.job_role = { from: previousJobRole, to: nextJobRole };
    }
  }
  if (body.specialties !== undefined) {
    let previousSpecialties: unknown;
    try {
      previousSpecialties = JSON.parse(String(current.specialties_json || "[]"));
    } catch {
      return json(
        { error: "تعذر حفظ سجل الاختصاص التاريخي لأن بيانات اختصاص الموظف الحالية غير صالحة" },
        409,
        o,
      );
    }
    if (!Array.isArray(previousSpecialties)) {
      return json(
        { error: "تعذر حفظ سجل الاختصاص التاريخي لأن بيانات اختصاص الموظف الحالية غير صالحة" },
        409,
        o,
      );
    }
    const nextSpecialties = normalizeEmployeeSpecialties(
      body.specialties as unknown[],
    );
    body.specialties = nextSpecialties;
    if (JSON.stringify(previousSpecialties) !== JSON.stringify(nextSpecialties)) {
      transferChanges.specialties_json = {
        from: JSON.stringify(previousSpecialties),
        to: JSON.stringify(nextSpecialties),
      };
    }
  }
  let locationNames: { from: string | null; to: string | null } | undefined;
  const locationChange = transferChanges.location_id;
  if (locationChange) {
    const locationIds = [locationChange.from, locationChange.to]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    const locationNameById = new Map<string, string>();
    if (locationIds.length) {
      const placeholders = locationIds.map(() => "?").join(",");
      const locationRows = await env.DB.prepare(
        `SELECT id,name FROM locations WHERE id IN (${placeholders})`,
      ).bind(...locationIds).all<{ id: string; name: string }>();
      for (const row of locationRows.results || [])
        locationNameById.set(String(row.id), String(row.name));
    }
    const nextLocationId =
      locationChange.to == null ? null : String(locationChange.to).trim();
    if (nextLocationId && !locationNameById.has(nextLocationId)) {
      return json({ error: "موقع العمل المحدد غير موجود" }, 400, o);
    }
    locationNames = {
      from: locationChange.from == null ? null : locationNameById.get(String(locationChange.from)) || null,
      to: locationChange.to == null ? null : locationNameById.get(String(locationChange.to)) || null,
    };
  }
  const organizationalScopeNames: Record<string, { from: string | null; to: string | null }> = {};
  for (const [changeKey, table] of [
    ["organization_id", "organizations"],
    ["branch_id", "branches"],
    ["department_id", "departments"],
  ] as const) {
    const change = transferChanges[changeKey];
    if (!change) continue;
    const ids = [change.from, change.to]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    const names = new Map<string, string>();
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      const rows = await env.DB.prepare(
        `SELECT id,name FROM ${table} WHERE id IN (${placeholders})`,
      ).bind(...ids).all<{ id: string; name: string }>();
      for (const row of rows.results || []) names.set(String(row.id), String(row.name));
    }
    const fromId = change.from == null ? null : String(change.from);
    const toId = change.to == null ? null : String(change.to);
    if (toId && !names.has(toId)) {
      return json({ error: "تعذر توثيق اسم المؤسسة أو الفرع أو القسم المحدد" }, 409, o);
    }
    organizationalScopeNames[
      changeKey === "organization_id" ? "organization" :
        changeKey === "branch_id" ? "branch" : "department"
    ] = {
      from: fromId == null ? null : names.get(fromId) || null,
      to: toId == null ? null : names.get(toId) || null,
    };
  }
  if (scheduleChanged) {
    transferChanges.schedule_json = {
      from: JSON.stringify(previousEffectiveScheduleSnapshot || scheduleSnapshot(current, {})),
      to: JSON.stringify(effectiveScheduleSnapshot),
    };
  }
  if (Object.keys(transferChanges).length || Object.keys(identityChanges).length) {
    lifecycleEventTypes.push("TRANSFER");
  }
  const textMap: Record<string, string> = {
    name: "name",
    status: "status",
    scheduleType: "schedule_type",
    rotationStartDate: "rotation_start_date",
    workStartTime: "work_start_time",
    workEndTime: "work_end_time",
    role: "role",
    locationId: "location_id",
    organizationId: "organization_id",
    branchId: "branch_id",
    departmentId: "department_id",
    jobRole: "job_role",
  };
  for (const [key, column] of Object.entries(textMap))
    if (body[key] !== undefined) {
      sets.push(`${column}=?`);
      values.push(
        key === "status" ? storedStatus : body[key] === "" ? null : body[key],
      );
    }
  if (body.gracePeriodMinutes !== undefined) {
    const n = Number(body.gracePeriodMinutes);
    if (!Number.isInteger(n) || n < 0 || n > 180)
      return json(
        { error: "مهلة التأخر يجب أن تكون بين 0 و180 دقيقة" },
        400,
        o,
      );
    sets.push("grace_period_minutes=?");
    values.push(n);
  }
  if (body.rotationDaysOn !== undefined) {
    const n = Number(body.rotationDaysOn);
    if (!Number.isInteger(n) || n < 1 || n > 31)
      return json({ error: "أيام المناوبة غير صحيحة" }, 400, o);
    sets.push("rotation_days_on=?");
    values.push(n);
  }
  if (body.rotationDaysOff !== undefined) {
    const n = Number(body.rotationDaysOff);
    if (!Number.isInteger(n) || n < 0 || n > 31)
      return json({ error: "أيام الراحة غير صحيحة" }, 400, o);
    sets.push("rotation_days_off=?");
    values.push(n);
  }
  if (body.rotationDailyAttendanceEnabled !== undefined) {
    sets.push("rotation_daily_attendance_enabled=?");
    values.push(body.rotationDailyAttendanceEnabled ? 1 : 0);
  }
  if (body.rotationDailyAttendanceTime !== undefined) {
    const value =
      body.rotationDailyAttendanceTime == null ||
      body.rotationDailyAttendanceTime === ""
        ? null
        : String(body.rotationDailyAttendanceTime);
    if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
      return json({ error: "وقت التسجيل اليومي غير صالح" }, 400, o);
    sets.push("rotation_daily_attendance_time=?");
    values.push(value);
  }
  if (body.rotationDailyAttendanceGraceMinutes !== undefined) {
    const n = Number(body.rotationDailyAttendanceGraceMinutes);
    if (!Number.isInteger(n) || n < 0 || n > 180)
      return json(
        { error: "مهلة التسجيل اليومي يجب أن تكون بين 0 و180 دقيقة" },
        400,
        o,
      );
    sets.push("rotation_daily_attendance_grace_minutes=?");
    values.push(n);
  }
  if (body.specialties !== undefined) {
    sets.push("specialties_json=?");
    values.push(
      JSON.stringify(body.specialties),
    );
  }
  if (body.workDays !== undefined) {
    sets.push("work_days_json=?");
    values.push(
      JSON.stringify(body.workDays),
    );
  }
  if (body.phone !== undefined) {
    sets.push("phone=?");
    values.push(String(body.phone || "").trim().slice(0, 32));
  }
  if (body.jobNumber !== undefined) {
    const job = String(body.jobNumber || "").trim();
    if (!job)
      return json({ error: "الرقم الوظيفي لا يمكن أن يكون فارغًا" }, 400, o);
    const duplicate = await env.DB.prepare(
      "SELECT id FROM employees WHERE job_number=? AND id<>? LIMIT 1",
    )
      .bind(job, id)
      .first<any>();
    if (duplicate)
      return json({ error: "الرقم الوظيفي مستخدم من موظف آخر" }, 409, o);
    sets.push("job_number=?");
    values.push(job);
  }
  if (body.pin !== undefined || body.password !== undefined) {
    const password = String(body.pin ?? body.password ?? "");
    if (password.length < 4)
      return json({ error: "رمز PIN يجب أن يكون 4 محارف على الأقل" }, 400, o);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
      key,
      256,
    );
    const b64 = (data: ArrayBuffer | Uint8Array) => {
      let s = "";
      for (const b of new Uint8Array(data)) s += String.fromCharCode(b);
      return btoa(s)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/g, "");
    };
    sets.push("pin_hash=?");
    values.push(`pbkdf2$100000$${b64(salt)}$${b64(bits)}`);
  }
  if (body.isVip !== undefined) {
    sets.push("is_vip=?");
    values.push(body.isVip ? 1 : 0);
  }
  if (body.autoCheckIn !== undefined) {
    sets.push("auto_check_in=?");
    values.push(body.autoCheckIn ? 1 : 0);
  }
  if (body.autoCheckOut !== undefined) {
    sets.push("auto_check_out=?");
    values.push(body.autoCheckOut ? 1 : 0);
  }

  let policyMinutes: number | undefined;
  if (body.earlyCheckoutGraceMinutes !== undefined) {
    const n = Number(body.earlyCheckoutGraceMinutes);
    if (!Number.isInteger(n) || n < 0 || n > 180)
      return json(
        { error: "مهلة الانصراف المبكر يجب أن تكون بين 0 و180 دقيقة" },
        400,
        o,
      );
    policyMinutes = n;
  }
  if (!sets.length && policyMinutes === undefined)
    return json({ ok: true, employee: employeeOut(current) }, 200, o);

  const timestamp = now();
  const nextProfileVersion =
    expectedProfileVersion !== undefined ? crypto.randomUUID() : null;
  const profileGuardSql =
    expectedProfileVersion !== undefined
      ? " AND EXISTS (SELECT 1 FROM employees WHERE id=? AND profile_version=?)"
      : "";
  const profileInsertGuardSql =
    expectedProfileVersion !== undefined
      ? " WHERE EXISTS (SELECT 1 FROM employees WHERE id=? AND profile_version=?)"
      : "";
  const profileGuardBindings =
    expectedProfileVersion !== undefined
      ? [id, nextProfileVersion]
      : [];

  try {
    const statements: D1PreparedStatement[] = [];
    if (expectedProfileVersion !== undefined) {
      const employeeSets = [...sets, "profile_version=?"];
      const employeeValues = [...values, nextProfileVersion];
      statements.push(
        env.DB.prepare(
          `UPDATE employees SET ${employeeSets.join(",")} WHERE id=? AND profile_version=?${scheduleChanged ? " AND schedule_version=?" : ""}`,
        ).bind(
          ...employeeValues,
          id,
          expectedProfileVersion,
          ...(scheduleChanged ? [expectedScheduleVersion] : []),
        ),
      );
    } else if (sets.length) {
      statements.push(
        env.DB.prepare(
          `UPDATE employees SET ${sets.join(",")} WHERE id=?`,
        ).bind(...values, id),
      );
    }
    if (scheduleChanged) {
      const scheduleTable = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='schedule_assignments' LIMIT 1",
      ).first<{ name: string }>();
      if (!scheduleTable) {
        return json(
          {
            error: "يلزم تطبيق ترحيل سجل جداول الدوام قبل تعديل جدول الموظف؛ لم يتم حفظ أي تعديل.",
            code: "SCHEDULE_HISTORY_UNAVAILABLE",
          },
          503,
          o,
        );
      }
      {
        const previous = await env.DB.prepare(
          "SELECT id,effective_from AS effectiveFrom,effective_to AS effectiveTo FROM schedule_assignments WHERE employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY effective_from DESC LIMIT 1",
        ).bind(id, systemDay, systemDay).first<any>();
        const next = await env.DB.prepare(
          "SELECT id,effective_from AS effectiveFrom FROM schedule_assignments WHERE employee_id=? AND effective_from>? ORDER BY effective_from ASC LIMIT 1",
        ).bind(id, systemDay).first<any>();
        const nextEffectiveTo = next?.effectiveFrom
          ? addDays(String(next.effectiveFrom), -1)
          : null;
        const snapshot = JSON.stringify(effectiveScheduleSnapshot || scheduleSnapshot(current, body));
        const reason =
          String(body.scheduleReason || body.reason || "تغيير جدول الموظف").trim() ||
          "تغيير جدول الموظف";

        if (previous?.effectiveFrom === systemDay) {
          statements.push(
            env.DB.prepare(
              `UPDATE schedule_assignments SET effective_to=?,schedule_json=?,policy_version=?,created_at=?,created_by=?,reason=? WHERE id=?${profileGuardSql}`,
            ).bind(
              nextEffectiveTo,
              snapshot,
              DEFAULT_POLICY_VERSION,
              timestamp,
              a.id,
              reason,
              previous.id,
              ...profileGuardBindings,
            ),
          );
        } else {
          if (previous) {
            statements.push(
              env.DB.prepare(
                `UPDATE schedule_assignments SET effective_to=? WHERE id=?${profileGuardSql}`,
              ).bind(addDays(systemDay, -1), previous.id, ...profileGuardBindings),
            );
          } else {
            const historical = await env.DB.prepare(
              "SELECT id FROM schedule_assignments WHERE employee_id=? AND effective_from<? LIMIT 1",
            ).bind(id, systemDay).first<any>();
            if (!historical) {
              statements.push(
                env.DB.prepare(
                  `INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) ${expectedProfileVersion !== undefined ? "SELECT ?,?,?,?,?,?,?,?,?,?" + profileInsertGuardSql : "VALUES(?,?,?,?,?,?,?,?,?,?)"}`,
                ).bind(
                  crypto.randomUUID(),
                  id,
                  "2000-01-01",
                  addDays(systemDay, -1),
                  JSON.stringify(scheduleSnapshot(current, {})),
                  DEFAULT_POLICY_VERSION,
                  timestamp,
                  a.id,
                  "لقطة تاريخية قبل أول تغيير لجدول الموظف",
                  null,
                  ...profileGuardBindings,
                ),
              );
            }
          }
          statements.push(
            env.DB.prepare(
              `INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) ${expectedProfileVersion !== undefined ? "SELECT ?,?,?,?,?,?,?,?,?,?" + profileInsertGuardSql : "VALUES(?,?,?,?,?,?,?,?,?,?)"}`,
            ).bind(
              crypto.randomUUID(),
              id,
              systemDay,
              nextEffectiveTo,
              snapshot,
              DEFAULT_POLICY_VERSION,
              timestamp,
              a.id,
              reason,
              previous?.id || null,
              ...profileGuardBindings,
            ),
          );
        }
      }
    }
    if (lifecycleEventTypes.length) {
      const lifecycleTable = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
      ).first<{ name: string }>();
      if (!lifecycleTable) {
        return json(
          {
            error: "يلزم إكمال ترقية سجل دورة حياة الموظف قبل تغيير بياناته؛ لم يتم حفظ أي تعديل.",
          },
          503,
          o,
        );
      }

      const triggers = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
      ).all<{ name: string }>();
      const triggerNames = new Set((triggers.results || []).map((row) => row.name));
      if (
        !triggerNames.has("employee_lifecycle_immutable_update") ||
        !triggerNames.has("employee_lifecycle_immutable_delete")
      ) {
        return json(
          {
            error: "يلزم إكمال ترقية سجل دورة حياة الموظف قبل تغيير بياناته؛ لم يتم حفظ أي تعديل.",
          },
          503,
          o,
        );
      }

      for (const eventType of lifecycleEventTypes) {
        const defaultReason = eventType === "TRANSFER"
          ? Object.keys(identityChanges).length && !Object.keys(transferChanges).length
            ? "تحديث بيانات هوية الموظف"
            : "تحديث الارتباط المؤسسي للموظف"
          : "تغيير حالة الموظف من لوحة إدارة الموظفين";
        const lifecycleReason = String(body.lifecycleReason || body.reason || "").trim() || defaultReason;
        const eventData = {
          previousStatus: currentStatus,
          nextStatus: requestedStatus,
          transferChanges,
          identityChanges,
          locationNames,
          organizationalScopeNames,
          source: "employee-save",
        };
        statements.push(
          env.DB.prepare(
            `INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) ${expectedProfileVersion !== undefined ? "SELECT ?,?,?,?,?,?,?,?" + profileInsertGuardSql : "VALUES(?,?,?,?,?,?,?,?)"}`,
          ).bind(
            crypto.randomUUID(),
            id,
            eventType,
            systemDay,
            JSON.stringify(eventData),
            lifecycleReason,
            a.id,
            timestamp,
            ...profileGuardBindings,
          ),
        );
        statements.push(
          env.DB.prepare(
            `INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) ${expectedProfileVersion !== undefined ? "SELECT ?,?,?,?,?,?,?" + profileInsertGuardSql : "VALUES(?,?,?,?,?,?,?)"}`,
          ).bind(
            crypto.randomUUID(),
            a.id,
            a.name,
            `employee:lifecycle:${eventType.toLowerCase()}`,
            id,
            JSON.stringify({
              effectiveDate: systemDay,
              reason: lifecycleReason,
              transferChanges,
              identityChanges,
            }),
            timestamp,
            ...profileGuardBindings,
          ),
        );
      }
    }
    if (policyMinutes !== undefined) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO employee_checkout_policies(employee_id,early_checkout_minutes,updated_at) ${expectedProfileVersion !== undefined ? "SELECT ?,?,?" + profileInsertGuardSql : "VALUES(?,?,?)"} ON CONFLICT(employee_id) DO UPDATE SET early_checkout_minutes=excluded.early_checkout_minutes,updated_at=excluded.updated_at`,
        ).bind(id, policyMinutes, now(), ...profileGuardBindings),
      );
    }
    const batchResults = await env.DB.batch(statements);
    if (
      expectedProfileVersion !== undefined &&
      Number(batchResults[0]?.meta?.changes || 0) !== 1
    ) {
      const employeeStillExists = await env.DB.prepare(
        "SELECT id FROM employees WHERE id=? LIMIT 1",
      ).bind(id).first<{ id: string }>();
      if (!employeeStillExists)
        return json(
          { error: "الموظف غير موجود", code: "EMPLOYEE_NOT_FOUND" },
          404,
          o,
        );
      return json(
        {
          error: "تم تعديل بيانات الموظف أو جدول دوامه بواسطة مستخدم آخر. لم يتم حفظ أي جزء من تعديلاتك؛ أعد تحميل البيانات ثم أعد المحاولة.",
          code: "EMPLOYEE_EDIT_CONFLICT",
        },
        409,
        o,
      );
    }
  } catch (error) {
    // A competing save may claim the same unique job number after the
    // preflight duplicate check but before this atomic batch commits.
    // Translate that database race into the same actionable conflict
    // returned by the preflight check instead of a generic server error.
    if (body.jobNumber !== undefined) {
      const requestedJobNumber = String(body.jobNumber || "").trim();
      if (requestedJobNumber) {
        const conflictingEmployee = await env.DB.prepare(
          "SELECT id FROM employees WHERE job_number=? AND id<>? LIMIT 1",
        )
          .bind(requestedJobNumber, id)
          .first<any>()
          .catch(() => null);
        if (conflictingEmployee) {
          return json(
            {
              error: "الرقم الوظيفي مستخدم من موظف آخر",
              code: "EMPLOYEE_JOB_NUMBER_CONFLICT",
            },
            409,
            o,
          );
        }
      }
    }
    const requestId =
      req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
    const errorName =
      error instanceof Error ? error.name : "UnknownDatabaseError";
    const errorMessage =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "Unknown database failure";
    console.error("[employee-save] database batch failed", {
      requestId,
      employeeId: id,
      actorId: a.id,
      errorName,
      errorMessage,
    });
    return json(
      {
        error: "تعذر تحديث بيانات الموظف",
        requestId,
      },
      500,
      o,
    );
  }

  const updated = await env.DB.prepare(
    "SELECT * FROM employees WHERE id=? LIMIT 1",
  )
    .bind(id)
    .first<any>();
  const policy = await env.DB.prepare(
    "SELECT early_checkout_minutes AS minutes FROM employee_checkout_policies WHERE employee_id=? LIMIT 1",
  )
    .bind(id)
    .first<any>();
  const result = employeeOut(
    updated,
    Number(policy?.minutes || 0),
    requestedStatus === "terminated" ? "inactive" : requestedStatus,
  );
  try {
    await refreshProfessionalAttendanceFact(env, systemDay, a, id, timezone);
  } catch (error) {
    console.error("[employee-save] professional fact refresh deferred", {
      employeeId: id,
      error,
    });
  }
  if (
    body.rotationDailyAttendanceEnabled !== undefined ||
    body.isVip !== undefined ||
    body.autoCheckIn !== undefined ||
    body.autoCheckOut !== undefined
  ) {
    await env.DB.prepare(
      "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        crypto.randomUUID(),
        id,
        result.jobNumber,
        a.name,
        "workforce-controls",
        "success",
        "تحديث إعدادات الموظف من لوحة الموظفين",
        now(),
        req.headers.get("x-device-id") || "OWNER_PANEL",
        req.headers.get("CF-Connecting-IP") || "unknown",
      )
      .run()
      .catch(() => undefined);
  }
  return json({ ok: true, employee: result }, 200, o);
}

export { HadirRealtime };

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const originRejection = rejectUntrustedOrigin(req, env, true);
    if (originRejection) return originRejection;
    const o = origin(req, env);
    if (req.method === "OPTIONS") return preflight(req, env, o);
    const url = new URL(req.url);
    if (url.pathname.replace(/\/$/, "") === "/api/reports/daily/pdf") {
      const a = await actor(req, env);
      if (!a) return json({ error: "غير مصرح" }, 401, o);
      return generateDailyReportPdf(req, env, o);
    }
    const match = url.pathname.match(/^\/api\/employees\/([^/]+)$/);
    if (match && req.method === "PATCH") {
      const a = await actor(req, env);
      if (!a) return json({ error: "غير مصرح" }, 401, o);
      try {
        return await saveEmployee(req, env, decodeURIComponent(match[1]), a, o);
      } catch (error) {
        const requestId =
          req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
        console.error("employee save failed", {
          requestId,
          employeeId: decodeURIComponent(match[1]),
          errorName: error instanceof Error ? error.name : "UnknownError",
          errorMessage:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "Unknown employee save failure",
        });
        return json(
          {
            error: "تعذر حفظ بيانات الموظف",
            requestId,
          },
          500,
          o,
        );
      }
    }
    return base.fetch(req, env, ctx);
  },
  async scheduled(controller: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const scheduled = (base as any).scheduled;
    if (typeof scheduled === "function") return scheduled(controller, env, ctx);
  },
};
