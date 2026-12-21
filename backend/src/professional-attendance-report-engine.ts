import { handleDailyStatus } from "./attendance-engine";
import { localDateTime } from "./attendance-period";
import { dayKey } from "./enterprise/time";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import {
  ensureProfessionalAttendanceFacts,
  PROFESSIONAL_FACT_CALCULATION_VERSION,
} from "./professional-attendance-fact-builder";

type Env = { DB: D1Database; APP_TIMEZONE?: string };

function attendanceReportScopePredicate(
  actor: any,
  employeeIdExpression: string,
) {
  if (!actor || !["manager", "supervisor"].includes(String(actor.role))) {
    return { sql: "", bindings: [] as string[] };
  }
  const actorId = String(actor.id || "").trim();
  if (!actorId) return { sql: " AND 1=0", bindings: [] as string[] };
  return {
    sql:
      " AND EXISTS (" +
      "SELECT 1 FROM employees scoped_employee " +
      "JOIN admin_accounts scoped_admin " +
      "ON scoped_admin.id=? AND scoped_admin.active=1 " +
      "AND scoped_admin.organization_id=scoped_employee.organization_id " +
      "WHERE scoped_employee.id=" +
      employeeIdExpression +
      " AND (scoped_admin.branch_id IS NULL OR scoped_admin.branch_id=scoped_employee.branch_id)" +
      " AND (scoped_admin.department_id IS NULL OR scoped_admin.department_id=scoped_employee.department_id)" +
      ")",

    bindings: [actorId],
  };
}

type FactRow = {
  attendanceDay: string;
  employeeId: string;
  jobNumber: string | null;
  employeeName: string;
  locationId: string | null;
  locationName?: string | null;
  specialties?: string[];
  assignmentHistoryQuality?: string;
  locationHistoryQuality?: string;
  specialtyHistoryQuality?: string;
  jobRole?: string | null;
  jobRoleHistoryQuality?: string;
  organizationId?: string | null;
  organizationName?: string | null;
  organizationHistoryQuality?: string;
  branchId?: string | null;
  branchName?: string | null;
  branchHistoryQuality?: string;
  departmentId?: string | null;
  departmentName?: string | null;
  departmentHistoryQuality?: string;
  status: string;
  scheduleType: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  expectedMinutes: number | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  checkOutOrigin?: "ACTUAL" | "SCHEDULED_OR_DERIVED" | null;
  workedMinutes: number | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  permissionMinutes: number;
  hourlyLeaveMinutes: number;
  approvedExcusedMinutes: number;
  open: number;
  exceptionCode: string | null;
  notes?: string;
  attendanceEventIdsJson: string;
  requestIdsJson: string;
  auditIdsJson: string;
  attendanceSource: string;
  calculationSource: string;
  calculationVersion: string;
  historicalDataQuality: string;
  timezone: string;
  computedAt: string;
  scheduleSnapshotJson?: string;
};

const MAX_DAYS = 366;
type BuildOptions = {
  rebuildStaleFacts?: boolean;
  asOf?: Date;
  liveStatusPayload?: unknown;
};
const VALID_STATUSES = new Set([
  "PRESENT",
  "LATE",
  "ABSENT",
  "REST",
  "LEAVE",
  "PERMISSION",
  "ESCAPED",
  "NOT_STARTED",
  "HOLIDAY",
  "INVALID",
]);

const jsonArray = (value: string | null | undefined): string[] => {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

export function classifyCheckOutOrigin(
  checkOutAt: string | null | undefined,
  events: Array<{ type?: unknown }>,
): "ACTUAL" | "SCHEDULED_OR_DERIVED" | null {
  if (!checkOutAt) return null;
  return events.some(
    (event) => String(event.type || "").trim().toLowerCase() === "check-out",
  )
    ? "ACTUAL"
    : "SCHEDULED_OR_DERIVED";
}

const dateNumber = (day: string) =>
  Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  ) / 86400000;

const daysBetween = (from: string, to: string) =>
  Math.round(dateNumber(to) - dateNumber(from)) + 1;
const addDays = (day: string, amount: number) =>
  new Date((dateNumber(day) + amount) * 86400000).toISOString().slice(0, 10);
const SYSTEM_DAY_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
const systemDay = (date: Date, timeZone: string) => {
  let formatter = SYSTEM_DAY_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    SYSTEM_DAY_FORMATTERS.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

/**
 * Return contiguous date ranges whose reporting facts are missing.
 * A live current-day snapshot is authoritative for that day and can be skipped.
 */
export function findMissingFactRanges(
  from: string,
  to: string,
  rows: Array<Pick<FactRow, "attendanceDay">>,
  skipDay?: string,
  forceMissingDays: string[] = [],
): Array<{ from: string; to: string }> {
  const materializedDays = new Set(rows.map((row) => row.attendanceDay));
  const forcedDays = new Set(forceMissingDays);
  const ranges: Array<{ from: string; to: string }> = [];
  let rangeStart: string | null = null;
  let previousMissingDay: string | null = null;

  const flushRange = () => {
    if (rangeStart && previousMissingDay) {
      ranges.push({ from: rangeStart, to: previousMissingDay });
    }
    rangeStart = null;
    previousMissingDay = null;
  };

  const dayCount = daysBetween(from, to);
  for (let offset = 0; offset < dayCount; offset += 1) {
    const day = addDays(from, offset);
    const missing =
      day !== skipDay &&
      (!materializedDays.has(day) || forcedDays.has(day));

    if (!missing) {
      flushRange();
      continue;
    }

    if (!rangeStart) {
      rangeStart = day;
    } else if (previousMissingDay !== addDays(day, -1)) {
      flushRange();
      rangeStart = day;
    }
    previousMissingDay = day;
  }

  flushRange();
  return ranges;
}

/**
 * Detect missing employee/day facts even when another employee already has
 * a fact for the same date. Daily status is the expected-row source; facts
 * are the materialized reporting projection.
 */
export function findMissingFactEmployeeDays(
  expectedRows: Array<{ attendanceDay: string; employeeId: string }>,
  factRows: Array<{ attendanceDay: string; employeeId: string }>,
  skipDay?: string,
): string[] {
  const factKeys = new Set(
    factRows.map((row) => `${row.attendanceDay}\u0000${row.employeeId}`),
  );
  const missingDays = new Set<string>();

  for (const row of expectedRows) {
    if (row.attendanceDay === skipDay) continue;
    const key = `${row.attendanceDay}\u0000${row.employeeId}`;
    if (!factKeys.has(key)) missingDays.add(row.attendanceDay);
  }

  return [...missingDays].sort();
}

function validatePeriod(from: string, to: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new Error("الفترة الزمنية غير صالحة");
  }

  const days = daysBetween(from, to);
  if (days < 1) throw new Error("الفترة الزمنية غير صالحة");
  if (days > MAX_DAYS) {
    throw new Error(`الفترة تتجاوز الحد المسموح (${MAX_DAYS} يومًا)`);
  }

  return days;
}

export type ScheduleMeta = {
  scheduleType: string;
  workDaysJson: string | null;
  workStartTime: string | null;
  workEndTime: string | null;
  rotationStartDate: string | null;
  rotationDaysOn: number | null;
  rotationDaysOff: number | null;
};

export function shouldIncludeReportRow(
  row: Pick<
    FactRow,
    | "attendanceDay"
    | "status"
    | "scheduledStart"
    | "scheduledEnd"
    | "scheduleType"
    | "timezone"
  >,
  _meta: ScheduleMeta | undefined,
  dailyReport: boolean,
  timeZone = DEFAULT_SYSTEM_TIME_ZONE,
  asOf = new Date(),
): boolean {
  const status = String(row.status || "")
    .trim()
    .toUpperCase();
  if (status === "REST" || status === "HOLIDAY") return false;
  if (
    (status === "LEAVE" || status === "PERMISSION") &&
    (!row.scheduledStart || !row.scheduledEnd)
  )
    return false;

  // A historical fact already carries the effective schedule interval for
  // its report day. Never filter it using today's mutable employee schedule.
  if (
    dailyReport &&
    String(row.scheduleType || "")
      .trim()
      .toUpperCase() === "ROTATION"
  ) {
    if (!row.scheduledStart || !row.scheduledEnd) return false;
    const shiftStart = new Date(row.scheduledStart);
    const shiftEnd = new Date(row.scheduledEnd);
    if (
      !Number.isFinite(shiftStart.getTime()) ||
      !Number.isFinite(shiftEnd.getTime()) ||
      shiftEnd.getTime() < shiftStart.getTime() ||
      asOf.getTime() < shiftStart.getTime()
    ) return false;
    const rowTimezone = String(row.timezone || timeZone);
    const startDay = dayKey(shiftStart, rowTimezone);
    const endDay = dayKey(shiftEnd, rowTimezone);
    return row.attendanceDay >= startDay && row.attendanceDay <= endDay;
  }

  // Rest days, holidays, and days without a scheduled shift are not workdays.
  // Scheduled absences and approved leave remain reportable.
  return true;
}

/**
 * Applies the single reportable-day policy shared by daily and historical reports.
 * The policy is evaluated server-side so every report consumer receives the same rows.
 */
export function isReportableEmployeeDay(
  attendanceDay: string,
  status: string,
  meta: ScheduleMeta | undefined,
  dailyReport: boolean,
  scheduledStart: string | null = null,
  scheduledEnd: string | null = null,
  timeZone = DEFAULT_SYSTEM_TIME_ZONE,
  asOf = new Date(),
): boolean {
  return shouldIncludeReportRow(
    {
      attendanceDay,
      status,
      scheduledStart,
      scheduledEnd,
      scheduleType: meta?.scheduleType || "",
      timezone: timeZone,
    },
    meta,
    dailyReport,
    timeZone,
    asOf,
  );
}

async function filterReportableRows(
  _env: Env,
  rows: FactRow[],
  dailyReport: boolean,
  timeZone = DEFAULT_SYSTEM_TIME_ZONE,
  asOf = new Date(),
): Promise<FactRow[]> {
  if (!rows.length) return [];

  return rows.filter((row) =>
    shouldIncludeReportRow(
      row,
      undefined,
      dailyReport,
      timeZone,
      asOf,
    ),
  );
}

async function loadFacts(
  env: Env,
  from: string,
  to: string,
  employeeId?: string,
  actor?: any,
): Promise<FactRow[]> {
  const scope = attendanceReportScopePredicate(actor, "f.employee_id");
  const sourceExpression = `(SELECT CASE
    WHEN EXISTS (
      SELECT 1
      FROM json_each(f.attendance_event_ids_json) ids
      JOIN attendance a ON a.id = ids.value
      WHERE COALESCE(a.device_id,'') = 'AUTO_VIP'
         OR COALESCE(a.qr_code,'') = 'AUTO_VIP'
         OR COALESCE(a.device_id,'') LIKE 'CENTRAL_AUTO:%'
    )
      AND NOT EXISTS (
        SELECT 1
        FROM json_each(f.attendance_event_ids_json) ids
        JOIN attendance a ON a.id = ids.value
        WHERE NOT (
          COALESCE(a.device_id,'') IN ('AUTO_VIP','ADMIN_DIRECT:التلقائي')
          OR COALESCE(a.device_id,'') LIKE 'CENTRAL_AUTO:%'
          OR COALESCE(a.qr_code,'') IN ('AUTO_VIP','AUTO_DIRECT','CENTRAL_ENGINE')
        )
      ) THEN 'AUTOMATIC_VIP'
    WHEN EXISTS (
      SELECT 1
      FROM json_each(f.attendance_event_ids_json) ids
      JOIN attendance a ON a.id = ids.value
      WHERE COALESCE(a.qr_code,'') = 'AUTO_DIRECT'
         OR COALESCE(a.device_id,'') = 'ADMIN_DIRECT:التلقائي'
    )
      AND NOT EXISTS (
        SELECT 1
        FROM json_each(f.attendance_event_ids_json) ids
        JOIN attendance a ON a.id = ids.value
        WHERE NOT (
          COALESCE(a.device_id,'') IN ('AUTO_VIP','ADMIN_DIRECT:التلقائي')
          OR COALESCE(a.device_id,'') LIKE 'CENTRAL_AUTO:%'
          OR COALESCE(a.qr_code,'') IN ('AUTO_VIP','AUTO_DIRECT','CENTRAL_ENGINE')
        )
      ) THEN 'AUTOMATIC'
    WHEN EXISTS (
      SELECT 1
      FROM json_each(f.attendance_event_ids_json) ids
      JOIN attendance a ON a.id = ids.value
      WHERE COALESCE(a.device_id,'') IN ('AUTO_VIP','ADMIN_DIRECT:التلقائي')
         OR COALESCE(a.device_id,'') LIKE 'CENTRAL_AUTO:%'
         OR COALESCE(a.qr_code,'') IN ('AUTO_VIP','AUTO_DIRECT')
    ) THEN 'MIXED'
    WHEN EXISTS (
      SELECT 1
      FROM json_each(f.attendance_event_ids_json) ids
      JOIN attendance a ON a.id = ids.value
      WHERE COALESCE(a.device_id,'') LIKE 'ADMIN_DIRECT:%'
         OR COALESCE(a.qr_code,'') = 'ADMIN_DIRECT'
    ) THEN 'MANUAL_OWNER'
    WHEN json_array_length(f.attendance_event_ids_json) > 0 THEN 'MANUAL_EMPLOYEE'
    ELSE 'UNKNOWN'
  END FROM attendance_reporting_facts f2
  WHERE f2.attendance_day = f.attendance_day
    AND f2.employee_id = f.employee_id)`;

  const select = `SELECT
    f.attendance_day AS attendanceDay,
    f.employee_id AS employeeId,
    f.job_number AS jobNumber,
    f.employee_name AS employeeName,
    f.location_id AS locationId,
    f.status AS status,
    f.schedule_type AS scheduleType,
    f.scheduled_start AS scheduledStart,
    f.scheduled_end AS scheduledEnd,
    f.expected_minutes AS expectedMinutes,
    f.check_in_at AS checkInAt,
    f.check_out_at AS checkOutAt,
    CASE
      WHEN f.check_out_at IS NULL THEN NULL
      WHEN EXISTS (
        SELECT 1
        FROM json_each(f.attendance_event_ids_json) ids
        JOIN attendance a ON a.id = ids.value
        WHERE LOWER(COALESCE(a.type, '')) = 'check-out'
      ) THEN 'ACTUAL'
      ELSE 'SCHEDULED_OR_DERIVED'
    END AS checkOutOrigin,
    f.worked_minutes AS workedMinutes,
    f.late_minutes AS lateMinutes,
    f.early_leave_minutes AS earlyLeaveMinutes,
    f.overtime_minutes AS overtimeMinutes,
    f.permission_minutes AS permissionMinutes,
    f.hourly_leave_minutes AS hourlyLeaveMinutes,
    f.approved_excused_minutes AS approvedExcusedMinutes,
    CASE
      WHEN f.exception_code = 'MISSING_CHECKOUT' THEN 1
      ELSE 0
    END AS open,
    CASE
      WHEN f.exception_code IS NULL AND f.check_in_at IS NOT NULL AND f.check_out_at IS NULL THEN 'MISSING_CHECKOUT'
      ELSE f.exception_code
    END AS exceptionCode,
    f.attendance_event_ids_json AS attendanceEventIdsJson,
    f.request_ids_json AS requestIdsJson,
    f.audit_ids_json AS auditIdsJson,
    ${sourceExpression} AS attendanceSource,
    f.calculation_source AS calculationSource,
    f.calculation_version AS calculationVersion,
    f.historical_data_quality AS historicalDataQuality,
    f.timezone,
    f.computed_at AS computedAt,
    f.schedule_snapshot_json AS scheduleSnapshotJson
  FROM attendance_reporting_facts f
  WHERE f.attendance_day >= ?
    AND f.attendance_day <= ?`;

  const query = employeeId
    ? env.DB.prepare(
        `${select} AND f.employee_id = ?${scope.sql} ORDER BY f.attendance_day ASC, f.employee_name ASC`,
      ).bind(from, to, employeeId, ...scope.bindings)
    : env.DB.prepare(
        `${select}${scope.sql} ORDER BY f.attendance_day ASC, f.employee_name ASC`,
      ).bind(from, to, ...scope.bindings);

  const result = await query.all<FactRow>();
  return result.results || [];
}

function deriveNotes(
  row: Pick<
    FactRow,
    | "attendanceDay"
    | "status"
    | "scheduleType"
    | "checkInAt"
    | "checkOutAt"
    | "checkOutOrigin"
    | "scheduledEnd"
    | "exceptionCode"
    | "lateMinutes"
    | "earlyLeaveMinutes"
    | "overtimeMinutes"
    | "timezone"
  >,
) {
  if (row.status === "HOLIDAY") return "عطلة رسمية؛ لا يوجد دوام إداري مقرر لهذا اليوم";
  if (row.status === "REST") return "يوم راحة مجدول؛ لا يوجد دوام مقرر لهذا اليوم";
  if (row.status === "LEAVE") return "إجازة معتمدة تغطي هذا اليوم";
  if (row.status === "PERMISSION") return "استئذان معتمد يغطي فترة الدوام";
  if (row.status === "NOT_STARTED") return "لم يحِن موعد الدوام بعد";
  if (row.status === "INVALID") return "تعذر احتساب الحالة بسبب خلل في جدول الدوام";
  if (row.status === "ESCAPED") return "تم رصد هروب؛ يتطلب مراجعة الإدارة";
  if (row.exceptionCode === "MISSING_CHECKOUT")
    return "سُجل الحضور ولم يُسجل الانصراف";
  if (row.checkOutOrigin === "SCHEDULED_OR_DERIVED")
    return "انصراف مجدول أو محسوب آلياً؛ لا يوجد حدث انصراف فعلي مسجل";
  if (row.status === "ABSENT") return "لم يسجل حضورًا ولم يوجد عذر معتمد";
  if (
    row.scheduleType === "ROTATION" &&
    row.checkOutAt &&
    row.scheduledEnd &&
    row.attendanceDay === systemDay(new Date(row.scheduledEnd), row.timezone)
  )
    return Date.parse(row.checkOutAt) < Date.parse(row.scheduledEnd)
      ? "انصرف قبل نهاية المناوبة"
      : "انتهت المناوبة وسُجل الانصراف";
  if (row.status === "LATE" && row.lateMinutes > 0) {
    const hours = Math.floor(row.lateMinutes / 60);
    const minutes = row.lateMinutes % 60;
    const formatHours = (value: number) =>
      value === 1
        ? "ساعة"
        : value === 2
          ? "ساعتين"
          : value <= 10
            ? `${value} ساعات`
            : `${value} ساعة`;
    const formatMinutes = (value: number) =>
      value === 1
        ? "دقيقة"
        : value === 2
          ? "دقيقتين"
          : value <= 10
            ? `${value} دقائق`
            : `${value} دقيقة`;
    const duration = hours
      ? `${formatHours(hours)}${minutes ? ` و${formatMinutes(minutes)}` : ""}`
      : formatMinutes(minutes);
    return `حضور متأخر عن بداية الدوام بمقدار ${duration}`;
  }
  if (row.scheduleType === "ROTATION" && row.checkInAt && row.scheduledEnd) {
    const ended = Date.now() >= Date.parse(row.scheduledEnd);
    const endDay = systemDay(new Date(row.scheduledEnd), row.timezone);
    if (ended && row.attendanceDay === endDay)
      return row.checkOutAt
        ? "انتهت المناوبة وسُجل الانصراف"
        : "سُجل الحضور ولم يُسجل الانصراف";
    return "الدوام مستمر حتى نهاية المناوبة";
  }
  if (row.earlyLeaveMinutes > 0)
    return `انصراف مبكر بمقدار ${row.earlyLeaveMinutes} دقيقة`;
  if (row.overtimeMinutes > 0)
    return `عمل إضافي بمقدار ${row.overtimeMinutes} دقيقة`;
  return "";
}

export function resolvePublicAssignmentFields(
  row: Pick<
    FactRow,
    | "scheduleSnapshotJson"
    | "locationId"
    | "locationName"
    | "specialties"
    | "assignmentHistoryQuality"
    | "locationHistoryQuality"
    | "specialtyHistoryQuality"
    | "jobRole"
    | "jobRoleHistoryQuality"
    | "organizationId"
    | "organizationName"
    | "organizationHistoryQuality"
    | "branchId"
    | "branchName"
    | "branchHistoryQuality"
    | "departmentId"
    | "departmentName"
    | "departmentHistoryQuality"
  >,
) {
  let assignmentSnapshot: Record<string, unknown> = {};
  try {
    const snapshot = JSON.parse(String(row.scheduleSnapshotJson || "{}"));
    if (
      snapshot &&
      typeof snapshot === "object" &&
      !Array.isArray(snapshot) &&
      snapshot.assignment &&
      typeof snapshot.assignment === "object" &&
      !Array.isArray(snapshot.assignment)
    ) {
      assignmentSnapshot = snapshot.assignment as Record<string, unknown>;
    }
  } catch {
    // Legacy facts may not have an assignment snapshot.
  }

  const hasSnapshotField = (field: string) =>
    Object.prototype.hasOwnProperty.call(assignmentSnapshot, field);
  const assignmentHistoryQuality = String(
    assignmentSnapshot.historyQuality ||
      row.assignmentHistoryQuality ||
      "unverified",
  );
  const locationHistoryQuality = String(
    assignmentSnapshot.locationHistoryQuality ||
      row.locationHistoryQuality ||
      assignmentHistoryQuality,
  );
  const specialtyHistoryQuality = String(
    assignmentSnapshot.specialtyHistoryQuality ||
      row.specialtyHistoryQuality ||
      assignmentHistoryQuality,
  );
  const jobRoleHistoryQuality = String(
    assignmentSnapshot.jobRoleHistoryQuality || row.jobRoleHistoryQuality || "unverified",
  );
  const organizationHistoryQuality = String(assignmentSnapshot.organizationHistoryQuality || row.organizationHistoryQuality || "unverified");
  const branchHistoryQuality = String(assignmentSnapshot.branchHistoryQuality || row.branchHistoryQuality || "unverified");
  const departmentHistoryQuality = String(assignmentSnapshot.departmentHistoryQuality || row.departmentHistoryQuality || "unverified");
  const locationIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(locationHistoryQuality);
  const specialtyIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(specialtyHistoryQuality);
  const jobRoleIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(jobRoleHistoryQuality);
  const organizationIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(organizationHistoryQuality);
  const branchIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(branchHistoryQuality);
  const departmentIsVerified = [
    "current-day",
    "lifecycle-reconstructed",
  ].includes(departmentHistoryQuality);

  return {
    locationId: locationIsVerified
      ? hasSnapshotField("locationId")
        ? assignmentSnapshot.locationId == null
          ? null
          : String(assignmentSnapshot.locationId)
        : row.locationId == null
          ? null
          : String(row.locationId)
      : null,
    locationName: locationIsVerified
      ? hasSnapshotField("locationName")
        ? assignmentSnapshot.locationName == null
          ? null
          : String(assignmentSnapshot.locationName)
        : row.locationName == null
          ? null
          : String(row.locationName)
      : null,
    specialties: specialtyIsVerified
      ? Array.isArray(assignmentSnapshot.specialties)
        ? assignmentSnapshot.specialties.map(String)
        : Array.isArray(row.specialties)
          ? row.specialties.map(String)
          : []
      : [],
    jobRole: jobRoleIsVerified
      ? hasSnapshotField("jobRole")
        ? assignmentSnapshot.jobRole == null
          ? null
          : String(assignmentSnapshot.jobRole)
        : row.jobRole == null ? null : String(row.jobRole)
      : null,
    jobRoleHistoryQuality,
    organizationId:
      organizationIsVerified && hasSnapshotField("organizationId")
        ? assignmentSnapshot.organizationId == null
          ? null
          : String(assignmentSnapshot.organizationId)
        : null,
    organizationName:
      organizationIsVerified && hasSnapshotField("organizationName")
        ? assignmentSnapshot.organizationName == null
          ? null
          : String(assignmentSnapshot.organizationName)
        : null,
    organizationHistoryQuality,
    branchId:
      branchIsVerified && hasSnapshotField("branchId")
        ? assignmentSnapshot.branchId == null
          ? null
          : String(assignmentSnapshot.branchId)
        : null,
    branchName:
      branchIsVerified && hasSnapshotField("branchName")
        ? assignmentSnapshot.branchName == null
          ? null
          : String(assignmentSnapshot.branchName)
        : null,
    branchHistoryQuality,
    departmentId:
      departmentIsVerified && hasSnapshotField("departmentId")
        ? assignmentSnapshot.departmentId == null
          ? null
          : String(assignmentSnapshot.departmentId)
        : null,
    departmentName:
      departmentIsVerified && hasSnapshotField("departmentName")
        ? assignmentSnapshot.departmentName == null
          ? null
          : String(assignmentSnapshot.departmentName)
        : null,
    departmentHistoryQuality,
    assignmentHistoryQuality,
    locationHistoryQuality,
    specialtyHistoryQuality,
  };
}

function toPublicRow(row: FactRow) {
  const assignment = resolvePublicAssignmentFields(row);

  return {
    attendanceDay: row.attendanceDay,
    employeeId: row.employeeId,
    employeeName: row.employeeName,
    jobNumber: row.jobNumber,
    ...assignment,
    status: row.status,
    attendanceSource: row.attendanceSource,
    scheduleType: row.scheduleType,
    scheduledStart: row.scheduledStart,
    scheduledEnd: row.scheduledEnd,
    expectedMinutes: row.expectedMinutes,
    checkInAt: row.checkInAt,
    checkOutAt: row.checkOutAt,
    checkOutOrigin: row.checkOutOrigin || null,
    workedMinutes: row.workedMinutes,
    lateMinutes: Number(row.lateMinutes || 0),
    earlyLeaveMinutes: Number(row.earlyLeaveMinutes || 0),
    overtimeMinutes: Number(row.overtimeMinutes || 0),
    permissionMinutes: Number(row.permissionMinutes || 0),
    hourlyLeaveMinutes: Number(row.hourlyLeaveMinutes || 0),
    approvedExcusedMinutes: Number(row.approvedExcusedMinutes || 0),
    open: Boolean(row.open),
    exceptionCode: row.exceptionCode,
    notes: deriveNotes(row),
    attendanceEventIds: jsonArray(row.attendanceEventIdsJson),
    requestIds: jsonArray(row.requestIdsJson),
    auditIds: jsonArray(row.auditIdsJson),
    calculationSource: row.calculationSource,
    calculationVersion: row.calculationVersion,
    historicalDataQuality: row.historicalDataQuality,
    timezone: row.timezone,
    computedAt: row.computedAt,
  };
}

async function loadLiveTodayFacts(
  env: Env,
  day: string,
  employeeId: string | undefined,
  actor: any,
  timezone: string,
  asOf = new Date(),
  liveStatusPayload?: unknown,
): Promise<FactRow[] | null> {
  if (day !== systemDay(asOf, timezone) || !actor) return null;

  try {
    let payload: any;
    if (liveStatusPayload !== undefined && liveStatusPayload !== null) {
      payload = liveStatusPayload;
    } else {
      const response = await handleDailyStatus(
        new Request(
          `https://internal/api/manager/daily-status?date=${encodeURIComponent(day)}${
            employeeId ? `&employeeId=${encodeURIComponent(employeeId)}` : ""
          }`,
        ),
        env,
        actor,
        false,
        timezone,
        asOf,
      );

      if (!response.ok) return null;
      payload = (await response.json()) as any;
    }
    const liveEmployees = (
      Array.isArray(payload.employees) ? payload.employees : []
    ).filter(
      (row: any) => !employeeId || String(row.employeeId) === employeeId,
    );

    // null means the live snapshot could not be obtained. An empty array is a
    // valid snapshot only when the server explicitly returned an empty employee
    // collection, and the caller can then safely use that snapshot.
    if (!Array.isArray(payload.employees)) return null;
    if (employeeId && !liveEmployees.length) return [];
    if (!liveEmployees.length) return [];

    const dayStart = localDateTime(day, "00:00", timezone);
    const dayEnd = localDateTime(addDays(day, 1), "00:00", timezone);
    // A rotation shift may have started on a previous local day. Keep a bounded
    // event window so the live report can resolve the actual check-in location.
    const eventWindowStart = new Date(
      dayStart.getTime() - 7 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const liveScope = attendanceReportScopePredicate(
      actor,
      "attendance_event.employee_id",
    );
    const attendanceQuery = employeeId
      ? env.DB.prepare(
          "SELECT attendance_event.id,attendance_event.employee_id AS employeeId,attendance_event.type,attendance_event.timestamp,attendance_event.device_id AS deviceId,attendance_event.qr_code AS qrCode,attendance_event.location_id AS locationId FROM attendance attendance_event WHERE attendance_event.employee_id=? AND attendance_event.timestamp>=? AND attendance_event.timestamp<?" +
            liveScope.sql +
            " ORDER BY attendance_event.timestamp ASC",
        ).bind(
          employeeId,
          eventWindowStart,
          dayEnd.toISOString(),
          ...liveScope.bindings,
        )
      : env.DB.prepare(
          "SELECT attendance_event.id,attendance_event.employee_id AS employeeId,attendance_event.type,attendance_event.timestamp,attendance_event.device_id AS deviceId,attendance_event.qr_code AS qrCode,attendance_event.location_id AS locationId FROM attendance attendance_event WHERE attendance_event.timestamp>=? AND attendance_event.timestamp<?" +
            liveScope.sql +
            " ORDER BY attendance_event.timestamp ASC",
        ).bind(eventWindowStart, dayEnd.toISOString(), ...liveScope.bindings);

    const attendanceRows = await attendanceQuery.all<any>();
    const eventsByEmployee = new Map<string, any[]>();
    const locationEventsByEmployee = new Map<string, any[]>();

    for (const event of attendanceRows.results || []) {
      const id = String(event.employeeId || "");
      if (!id) continue;

      const locationEvents = locationEventsByEmployee.get(id) || [];
      locationEvents.push(event);
      locationEventsByEmployee.set(id, locationEvents);

      if (systemDay(new Date(String(event.timestamp)), timezone) !== day)
        continue;
      const list = eventsByEmployee.get(id) || [];
      list.push(event);
      eventsByEmployee.set(id, list);
    }

    const liveAssignments = new Map<
      string,
      { locationId: string | null; locationName: string | null; specialties: string[] }
    >();
    const employeeColumns = await env.DB
      .prepare("PRAGMA table_info(employees)")
      .all<{ name: string }>();
    const hasSpecialtiesColumn = (employeeColumns.results || []).some(
      (column) => column.name === "specialties_json",
    );
    const locationsTable = await env.DB
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='locations' LIMIT 1",
      )
      .first<{ name: string }>();
    const liveEmployeeIds = liveEmployees
      .map((row: any) => String(row.employeeId || ""))
      .filter(Boolean);

    for (let offset = 0; offset < liveEmployeeIds.length; offset += 80) {
      const chunk = liveEmployeeIds.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const assignmentRows = await env.DB.prepare(
        `SELECT
           employee.id,
           employee.location_id AS locationId,
           ${locationsTable ? "location.name" : "NULL"} AS locationName,
           ${hasSpecialtiesColumn ? "employee.specialties_json" : "'[]'"} AS specialtiesJson
         FROM employees employee
         ${locationsTable ? "LEFT JOIN locations location ON location.id=employee.location_id" : ""}
         WHERE employee.id IN (${placeholders})`,
      ).bind(...chunk).all<any>();

      for (const assignment of assignmentRows.results || []) {
        let specialties: string[] = [];
        try {
          const parsed = JSON.parse(String(assignment.specialtiesJson || "[]"));
          if (Array.isArray(parsed)) {
            specialties = parsed.map((value) => String(value));
          }
        } catch {
          specialties = [];
        }

        liveAssignments.set(String(assignment.id), {
          locationId:
            assignment.locationId == null ? null : String(assignment.locationId),
          locationName:
            assignment.locationName == null ? null : String(assignment.locationName),
          specialties,
        });
      }
    }

    const locationNameById = new Map<string, string>();
    if (locationsTable) {
      const locationRows = await env.DB.prepare(
        "SELECT id,name FROM locations",
      ).all<{ id: string; name: string }>();
      for (const location of locationRows.results || []) {
        locationNameById.set(String(location.id), String(location.name || ""));
      }
    }

    const classifySource = (events: any[]) => {
      const sources = new Set<string>();

      for (const event of events) {
        const deviceId = String(event.deviceId || "");
        const qrCode = String(event.qrCode || "");

        if (
          deviceId === "AUTO_VIP" ||
          qrCode === "AUTO_VIP" ||
          deviceId.startsWith("CENTRAL_AUTO:")
        ) {
          sources.add("AUTOMATIC_VIP");
        } else if (
          qrCode === "AUTO_DIRECT" ||
          deviceId === "ADMIN_DIRECT:التلقائي"
        ) {
          sources.add("AUTOMATIC");
        } else if (
          deviceId.startsWith("ADMIN_DIRECT:") ||
          deviceId === "ADMIN_DIRECT" ||
          qrCode === "ADMIN_DIRECT"
        ) {
          sources.add("MANUAL_OWNER");
        } else {
          sources.add("MANUAL_EMPLOYEE");
        }
      }

      if (!sources.size) return "UNKNOWN";
      if (sources.size === 1) return Array.from(sources)[0];
      return "MIXED";
    };

    return liveEmployees.map((row: any): FactRow => {
      const employeeKey = String(row.employeeId);
      const events = eventsByEmployee.get(employeeKey) || [];
      const locationEvents = locationEventsByEmployee.get(employeeKey) || [];
      const assignment = liveAssignments.get(employeeKey);
      const checkInAt = row.checkInAt || null;
      const checkInTarget = row.rotationPeriodCheckInAt || checkInAt;
      const { checkInEvent, locationId: eventLocationId } =
        resolveLiveCheckInLocation(
          locationEvents,
          checkInTarget ? String(checkInTarget) : null,
          String(row.status || ""),
          dayEnd.getTime(),
        );
      const locationId = eventLocationId || assignment?.locationId || null;
      const locationName =
        (locationId ? locationNameById.get(locationId) : null) ||
        (locationId === assignment?.locationId ? assignment?.locationName : null) ||
        null;
      const checkOutAt = row.checkOutAt || null;
      const expectedStart = row.scheduledStart || null;
      const expectedEnd = row.scheduledEnd || null;
      const isRotation =
        String(row.scheduleType || "").toUpperCase() === "ROTATION";
      const dailyRotationAttendance =
        isRotation && Boolean(row.rotationDailyAttendanceEnabled);
      const isRotationStartDay =
        isRotation &&
        !!expectedStart &&
        systemDay(new Date(expectedStart), timezone) === day;
      const isRotationEndDay =
        isRotation &&
        !!expectedEnd &&
        systemDay(new Date(expectedEnd), timezone) === day;
      const periodCheckInAt = row.rotationPeriodCheckInAt || checkInAt;
      const calculatedExpectedMinutes = dailyRotationAttendance
        ? 0
        : isRotation && !isRotationStartDay
          ? 0
          : expectedStart && expectedEnd
            ? Math.max(
                0,
                Math.round(
                  (Date.parse(expectedEnd) - Date.parse(expectedStart)) / 60000,
                ),
              )
            : 0;
      const expectedMinutes =
        row.expectedMinutes !== undefined && row.expectedMinutes !== null
          ? Math.max(0, Number(row.expectedMinutes) || 0)
          : calculatedExpectedMinutes;
      const calculatedWorkedMinutes =
        !dailyRotationAttendance &&
        (isRotation ? isRotationEndDay && periodCheckInAt : checkInAt) &&
        checkOutAt
          ? Math.max(
              0,
              Math.round(
                (Date.parse(checkOutAt) -
                  Date.parse(isRotation ? periodCheckInAt : checkInAt)) /
                  60000,
              ),
            )
          : null;
      const workedMinutes =
        row.workedMinutes === null
          ? null
          : row.workedMinutes !== undefined &&
              Number.isFinite(Number(row.workedMinutes))
            ? Math.max(0, Number(row.workedMinutes))
            : calculatedWorkedMinutes;
      const lateMinutes = Math.max(0, Math.floor(Number(row.lateMinutes) || 0));
      const calculatedEarlyLeaveMinutes =
        !dailyRotationAttendance &&
        (!isRotation || isRotationEndDay) &&
        checkOutAt &&
        expectedEnd
          ? Math.max(
              0,
              Math.round(
                (Date.parse(expectedEnd) - Date.parse(checkOutAt)) / 60000,
              ),
            )
          : 0;
      const earlyLeaveMinutes =
        row.earlyLeaveMinutes !== undefined && row.earlyLeaveMinutes !== null
          ? Math.max(0, Number(row.earlyLeaveMinutes) || 0)
          : calculatedEarlyLeaveMinutes;
      const calculatedOvertimeMinutes =
        !dailyRotationAttendance &&
        (!isRotation || isRotationEndDay) &&
        checkOutAt &&
        expectedEnd
          ? Math.max(
              0,
              Math.round(
                (Date.parse(checkOutAt) - Date.parse(expectedEnd)) / 60000,
              ),
            )
          : 0;
      const overtimeMinutes =
        row.overtimeMinutes !== undefined && row.overtimeMinutes !== null
          ? Math.max(0, Number(row.overtimeMinutes) || 0)
          : calculatedOvertimeMinutes;
      const permissionMinutes = Math.max(0, Number(row.permissionMinutes) || 0);
      const hourlyLeaveMinutes = Math.max(0, Number(row.hourlyLeaveMinutes) || 0);
      const approvedExcusedMinutes = Math.max(
        0,
        Number(row.approvedExcusedMinutes) || 0,
      );
      const shiftEnded =
        String(row.exceptionCode || "") === "MISSING_CHECKOUT" ||
        (!dailyRotationAttendance &&
          !!checkInAt &&
          !checkOutAt &&
          !!expectedEnd &&
          Date.now() >= Date.parse(expectedEnd));
      const exceptionCode =
        row.exceptionCode ||
        (row.status === "ABSENT"
          ? "ABSENT_NO_APPROVED_REASON"
          : checkOutAt && !checkInAt && !isRotationEndDay
            ? "CHECKOUT_WITHOUT_CHECKIN"
            : shiftEnded && (row.status === "PRESENT" || row.status === "LATE")
              ? "MISSING_CHECKOUT"
              : lateMinutes
                ? "LATE_ARRIVAL"
                : earlyLeaveMinutes
                  ? "EARLY_LEAVE"
                  : overtimeMinutes
                    ? "OVERTIME"
                    : null);

      return {
        attendanceDay: day,
        employeeId: String(row.employeeId),
        jobNumber: String(row.jobNumber || ""),
        employeeName: String(row.employeeName || ""),
        locationId,
        locationName,
        specialties: assignment?.specialties ?? [],
        assignmentHistoryQuality: "current-day",
        locationHistoryQuality: "current-day",
        specialtyHistoryQuality: "current-day",
        status: String(row.status || "INVALID"),
        scheduleType: String(row.scheduleType || "ADMIN"),
        scheduledStart: expectedStart,
        scheduledEnd: expectedEnd,
        expectedMinutes,
        checkInAt,
        checkOutAt,
        checkOutOrigin: classifyCheckOutOrigin(checkOutAt, events),
        workedMinutes,
        lateMinutes,
        earlyLeaveMinutes,
        overtimeMinutes,
        permissionMinutes,
        hourlyLeaveMinutes,
        approvedExcusedMinutes,
        open: exceptionCode === "MISSING_CHECKOUT" ? 1 : 0,
        exceptionCode,
        notes: deriveNotes({
          attendanceDay: day,
          status: String(row.status || "INVALID"),
          scheduleType: String(row.scheduleType || "ADMIN"),
          checkInAt,
          checkOutAt,
          checkOutOrigin: classifyCheckOutOrigin(checkOutAt, events),
          scheduledEnd: expectedEnd,
          exceptionCode,
          lateMinutes,
          earlyLeaveMinutes,
          overtimeMinutes,
          timezone,
        }),
        attendanceEventIdsJson: JSON.stringify(
          events.map((event) => String(event.id)),
        ),
        requestIdsJson: "[]",
        auditIdsJson: "[]",
        attendanceSource: classifySource(
          events.length ? events : checkInEvent ? [checkInEvent] : [],
        ),
        calculationSource: "attendance-engine-live",
        calculationVersion: PROFESSIONAL_FACT_CALCULATION_VERSION,
        historicalDataQuality: "exact",
        timezone,
        computedAt: String(payload.computedAt || new Date().toISOString()),
      };
    });
  } catch (error) {
    console.error("professional attendance live read failed", { day, error });
    return null;
  }
}

export function resolveLiveCheckInLocation(
  events: Array<Record<string, unknown>>,
  checkInTarget: string | null,
  status: string,
  dayEndTime: number,
): { checkInEvent: Record<string, unknown> | null; locationId: string | null } {
  const candidates = events.filter(
    (event) => String(event.type || "") === "check-in",
  );
  const targetTime = Date.parse(String(checkInTarget || ""));
  const checkInEvent = (
    checkInTarget
      ? candidates.find(
          (event) => String(event.timestamp || "") === checkInTarget,
        ) ||
        candidates
          .filter(
            (event) => Date.parse(String(event.timestamp || "")) <= targetTime,
          )
          .sort(
            (left, right) =>
              Date.parse(String(right.timestamp || "")) -
              Date.parse(String(left.timestamp || "")),
          )[0]
      : null
  ) || (
    ["PRESENT", "LATE", "OPEN"].includes(status.toUpperCase())
      ? candidates
          .filter(
            (event) => Date.parse(String(event.timestamp || "")) < dayEndTime,
          )
          .sort(
            (left, right) =>
              Date.parse(String(right.timestamp || "")) -
              Date.parse(String(left.timestamp || "")),
          )[0]
      : null
  ) || null;

  return {
    checkInEvent,
    locationId: String(checkInEvent?.locationId || "").trim() || null,
  };
}

export function shouldUseLiveSnapshotForStaleFactCheck(
  from: string,
  to: string,
  currentDay: string,
  hasLiveStatusPayload: boolean,
) {
  return hasLiveStatusPayload && from === currentDay && to === currentDay;
}

export async function buildProfessionalAttendanceReport(
  env: Env,
  from: string,
  to: string,
  employeeId?: string,
  actor?: any,
  options: BuildOptions = {},
) {
  const dayCount = validatePeriod(from, to);
  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const asOf = options.asOf || new Date();
  const currentDay = systemDay(asOf, timezone);
  const liveCurrentDayOnly = shouldUseLiveSnapshotForStaleFactCheck(
    from,
    to,
    currentDay,
    options.liveStatusPayload !== undefined,
  );
  let sourceRows = await loadFacts(env, from, to, employeeId, actor);
  const employeeFilter = employeeId ? " AND fact.employee_id=?" : "";
  const staleScope = attendanceReportScopePredicate(actor, "fact.employee_id");
  const staleQuery = env.DB.prepare(
    `SELECT 1 AS stale
       FROM attendance_reporting_facts AS fact
      WHERE fact.attendance_day>=?
        AND fact.attendance_day<=?
        AND (
          fact.calculation_version<>?
          OR COALESCE(fact.timezone,'')<>COALESCE(
            (
              SELECT history.timezone
                FROM timezone_history AS history
               WHERE history.effective_from<=(fact.attendance_day || 'T12:00:00.000Z')
                 AND (history.effective_to IS NULL OR history.effective_to>(fact.attendance_day || 'T12:00:00.000Z'))
               ORDER BY history.effective_from DESC
               LIMIT 1
            ),
            ?
          )
        )${employeeFilter}${staleScope.sql}
      LIMIT 1`,
  );
  // The current-day attendance-center report is built from its canonical
  // live snapshot. Do not block it because a persisted projection for today
  // belongs to an older calculation version; live rows replace matching facts
  // below, while historical report requests still rebuild stale projections.
  const staleFact = liveCurrentDayOnly
    ? null
    : await staleQuery
        .bind(
          from,
          to,
          PROFESSIONAL_FACT_CALCULATION_VERSION,
          timezone,
          ...(employeeId ? [employeeId] : []),
          ...staleScope.bindings,
        )
        .first<any>();
  if (staleFact) {
    // Never delete the last known projection before its replacement has been
    // built successfully. If rebuilding fails, the old facts remain intact
    // and the report request fails rather than silently losing report data.
    if (options.rebuildStaleFacts === false) {
      throw new Error(
        "توجد حقائق حضور قديمة؛ لا يمكن عرض التقرير مع تعطيل إعادة البناء",
      );
    }

    await ensureProfessionalAttendanceFacts(
      env,
      from,
      to,
      actor,
      employeeId,
      timezone,
      asOf,
    );

    // The rebuild upserts current facts first. Only after every requested day
    // has completed successfully do we remove rows that are still stale
    // (for example, facts for employees no longer eligible on those dates).
    const deleteEmployeeFilter = employeeId ? " AND employee_id=?" : "";
    const deleteScope = attendanceReportScopePredicate(
      actor,
      "attendance_reporting_facts.employee_id",
    );
    const deleteQuery = env.DB.prepare(
      `DELETE FROM attendance_reporting_facts
        WHERE attendance_day>=?
          AND attendance_day<=?
          AND (
            calculation_version<>?
            OR COALESCE(timezone,'')<>COALESCE(
              (
                SELECT history.timezone
                  FROM timezone_history AS history
                 WHERE history.effective_from<=(attendance_reporting_facts.attendance_day || 'T12:00:00.000Z')
                   AND (history.effective_to IS NULL OR history.effective_to>(attendance_reporting_facts.attendance_day || 'T12:00:00.000Z'))
                 ORDER BY history.effective_from DESC
                 LIMIT 1
              ),
              ?
            )
          )${deleteEmployeeFilter}${deleteScope.sql}`,
    );
    await deleteQuery
      .bind(
        from,
        to,
        PROFESSIONAL_FACT_CALCULATION_VERSION,
        timezone,
        ...(employeeId ? [employeeId] : []),
        ...deleteScope.bindings,
      )
      .run();

    sourceRows = await loadFacts(env, from, to, employeeId, actor);
  }

  const skipCurrentDay =
    options.liveStatusPayload !== undefined ? currentDay : undefined;
  const expectedScope = attendanceReportScopePredicate(actor, "s.employee_id");
  const expectedFactQuery = env.DB.prepare(
    `SELECT
      s.attendance_day AS attendanceDay,
      s.employee_id AS employeeId
     FROM daily_attendance_status s
     LEFT JOIN attendance_reporting_facts f
       ON f.attendance_day = s.attendance_day
      AND f.employee_id = s.employee_id
     WHERE s.attendance_day >= ?
       AND s.attendance_day <= ?
       AND f.employee_id IS NULL
       ${employeeId ? "AND s.employee_id = ?" : ""}${expectedScope.sql}`,
  );
  const expectedFactResult = await expectedFactQuery
    .bind(
      from,
      to,
      ...(employeeId ? [employeeId] : []),
      ...expectedScope.bindings,
    )
    .all<{ attendanceDay: string; employeeId: string }>();
  const partialMissingDays = findMissingFactEmployeeDays(
    expectedFactResult.results || [],
    sourceRows,
    skipCurrentDay,
  );
  const missingFactRanges = findMissingFactRanges(
    from,
    to,
    sourceRows,
    skipCurrentDay,
    partialMissingDays,
  );

  // Historical reports must not silently omit an entire date merely because
  // a scheduled refresh failed to materialize that day's derivative facts.
  // Rebuild only missing date ranges, leaving raw attendance events untouched.
  if (missingFactRanges.length) {
    for (const range of missingFactRanges) {
      await ensureProfessionalAttendanceFacts(
        env,
        range.from,
        range.to,
        actor,
        employeeId,
        timezone,
        asOf,
      );
    }
    sourceRows = await loadFacts(env, from, to, employeeId, actor);
  }

  const reportRows = await filterReportableRows(
    env,
    sourceRows,
    dayCount === 1,
    timezone,
    asOf,
  );
  const liveRows =
    from <= currentDay && currentDay <= to
      ? await loadLiveTodayFacts(
          env,
          currentDay,
          employeeId,
          actor,
          timezone,
          asOf,
          options.liveStatusPayload,
        )
      : null;

  // Historical facts are authoritative for completed days. For the current day
  // the live engine is preferred, but it must never make a report lose employees
  // merely because the live snapshot was temporarily incomplete/unavailable.
  // Merge by employee/day so a fresh live row replaces its fact while every fact
  // without a live counterpart remains visible as the stable fallback.
  const rowsByKey = new Map<string, FactRow>();

  for (const row of reportRows) {
    rowsByKey.set(`${row.attendanceDay}:${row.employeeId}`, row);
  }

  if (liveRows !== null) {
    const filteredLiveRows = await filterReportableRows(
      env,
      liveRows,
      dayCount === 1,
      timezone,
      asOf,
    );

    for (const row of filteredLiveRows) {
      rowsByKey.set(`${row.attendanceDay}:${row.employeeId}`, row);
    }
  }
  const rows = Array.from(rowsByKey.values())
    .filter((row) => VALID_STATUSES.has(row.status))
    .map(toPublicRow);

  const employees = new Map<
    string,
    {
      employeeId: string;
      employeeName: string;
      jobNumber: string | null;
      days: number;
      present: number;
      late: number;
      absent: number;
      leave: number;
      permission: number;
      rest: number;
      escaped: number;
      open: number;
      workedMinutes: number;
      expectedMinutes: number;
      lateMinutes: number;
      earlyLeaveMinutes: number;
      overtimeMinutes: number;
      permissionMinutes: number;
      hourlyLeaveMinutes: number;
      approvedExcusedMinutes: number;
    }
  >();
  const daily = new Map<string, any>();
  const exceptionCounts: Record<string, number> = {};
  let present = 0,
    late = 0,
    absent = 0,
    leave = 0,
    permission = 0,
    rest = 0,
    escaped = 0,
    notStarted = 0,
    invalid = 0,
    open = 0;
  let workedMinutes = 0,
    expectedMinutes = 0,
    lateMinutes = 0,
    earlyLeaveMinutes = 0,
    overtimeMinutes = 0,
    permissionMinutes = 0,
    hourlyLeaveMinutes = 0,
    approvedExcusedMinutes = 0;
  const qualityCounts: Record<string, number> = {};
  const sourceCounts: Record<string, number> = {};

  for (const row of rows) {
    if (row.status === "PRESENT") present++;
    else if (row.status === "LATE") late++;
    else if (row.status === "ABSENT") absent++;
    else if (row.status === "LEAVE") leave++;
    else if (row.status === "PERMISSION") permission++;
    else if (row.status === "REST") rest++;
    else if (row.status === "ESCAPED") escaped++;
    else if (row.status === "NOT_STARTED") notStarted++;
    else if (row.status === "INVALID") invalid++;
    if (row.open) open++;

    workedMinutes += Number(row.workedMinutes || 0);
    expectedMinutes += Number(row.expectedMinutes || 0);
    lateMinutes += row.lateMinutes;
    earlyLeaveMinutes += row.earlyLeaveMinutes;
    overtimeMinutes += row.overtimeMinutes;
    permissionMinutes += row.permissionMinutes;
    hourlyLeaveMinutes += row.hourlyLeaveMinutes;
    approvedExcusedMinutes += row.approvedExcusedMinutes;

    if (row.exceptionCode) {
      exceptionCounts[row.exceptionCode] =
        (exceptionCounts[row.exceptionCode] || 0) + 1;
    }

    qualityCounts[row.historicalDataQuality] =
      (qualityCounts[row.historicalDataQuality] || 0) + 1;
    sourceCounts[row.attendanceSource] =
      (sourceCounts[row.attendanceSource] || 0) + 1;

    const current = employees.get(row.employeeId) || {
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      jobNumber: row.jobNumber,
      days: 0,
      present: 0,
      late: 0,
      absent: 0,
      leave: 0,
      permission: 0,
      rest: 0,
      escaped: 0,
      open: 0,
      workedMinutes: 0,
      expectedMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      permissionMinutes: 0,
      hourlyLeaveMinutes: 0,
      approvedExcusedMinutes: 0,
    };

    current.days++;
    if (row.status === "PRESENT") current.present++;
    if (row.status === "LATE") current.late++;
    if (row.status === "ABSENT") current.absent++;
    if (row.status === "LEAVE") current.leave++;
    if (row.status === "PERMISSION") current.permission++;
    if (row.status === "REST") current.rest++;
    if (row.status === "ESCAPED") current.escaped++;
    if (row.open) current.open++;
    current.workedMinutes += Number(row.workedMinutes || 0);
    current.expectedMinutes += Number(row.expectedMinutes || 0);
    current.lateMinutes += row.lateMinutes;
    current.earlyLeaveMinutes += row.earlyLeaveMinutes;
    current.overtimeMinutes += row.overtimeMinutes;
    current.permissionMinutes += row.permissionMinutes;
    current.hourlyLeaveMinutes += row.hourlyLeaveMinutes;
    current.approvedExcusedMinutes += row.approvedExcusedMinutes;
    employees.set(row.employeeId, current);

    const series = daily.get(row.attendanceDay) || {
      attendanceDay: row.attendanceDay,
      present: 0,
      late: 0,
      absent: 0,
      leave: 0,
      permission: 0,
      rest: 0,
      escaped: 0,
      open: 0,
      workedMinutes: 0,
      expectedMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      permissionMinutes: 0,
      hourlyLeaveMinutes: 0,
      approvedExcusedMinutes: 0,
    };

    if (row.status === "PRESENT") series.present++;
    if (row.status === "LATE") series.late++;
    if (row.status === "ABSENT") series.absent++;
    if (row.status === "LEAVE") series.leave++;
    if (row.status === "PERMISSION") series.permission++;
    if (row.status === "REST") series.rest++;
    if (row.status === "ESCAPED") series.escaped++;
    if (row.open) series.open++;
    series.workedMinutes += Number(row.workedMinutes || 0);
    series.expectedMinutes += Number(row.expectedMinutes || 0);
    series.lateMinutes += row.lateMinutes;
    series.earlyLeaveMinutes += row.earlyLeaveMinutes;
    series.overtimeMinutes += row.overtimeMinutes;
    series.permissionMinutes += row.permissionMinutes;
    series.hourlyLeaveMinutes += row.hourlyLeaveMinutes;
    series.approvedExcusedMinutes += row.approvedExcusedMinutes;
    daily.set(row.attendanceDay, series);
  }

  const attendanceDenominator = present + late + absent;
  const attendanceRate = attendanceDenominator
    ? Number((((present + late) / attendanceDenominator) * 100).toFixed(2))
    : 0;
  const punctualityDenominator = present + late;
  const punctualityRate = punctualityDenominator
    ? Number(((present / punctualityDenominator) * 100).toFixed(2))
    : 0;
  const workVarianceMinutes = workedMinutes - expectedMinutes;

  return {
    ok: true,
    reportVersion: "2.0",
    generatedAt: new Date().toISOString(),
    timezone,
    calculationTimezones: [
      ...new Set(rows.map((row) => row.timezone).filter(Boolean)),
    ].sort(),
    from,
    to,
    days: dayCount,
    filters: { employeeId: employeeId || null },
    summary: {
      employees: employees.size,
      employeeDays: rows.length,
      present,
      late,
      absent,
      leave,
      permission,
      rest,
      escaped,
      notStarted,
      invalid,
      open,
      workedMinutes,
      expectedMinutes,
      workVarianceMinutes,
      lateMinutes,
      earlyLeaveMinutes,
      overtimeMinutes,
      permissionMinutes,
      hourlyLeaveMinutes,
      approvedExcusedMinutes,
      attendanceRate,
      punctualityRate,
    },
    analytics: {
      dailySeries: Array.from(daily.values()).sort((a, b) =>
        a.attendanceDay.localeCompare(b.attendanceDay),
      ),
      employeeSummaries: Array.from(employees.values()).sort((a, b) =>
        a.employeeName.localeCompare(b.employeeName, "ar"),
      ),
      exceptionCounts,
      attendanceSourceCounts: sourceCounts,
      exceptions: rows
        .filter((row) => row.exceptionCode)
        .map((row) => ({
          attendanceDay: row.attendanceDay,
          employeeId: row.employeeId,
          employeeName: row.employeeName,
          jobNumber: row.jobNumber,
          code: row.exceptionCode,
          status: row.status,
          attendanceSource: row.attendanceSource,
          minutes:
            row.lateMinutes ||
            row.earlyLeaveMinutes ||
            row.overtimeMinutes ||
            0,
          attendanceEventIds: row.attendanceEventIds,
          requestIds: row.requestIds,
          auditIds: row.auditIds,
        })),
    },
    rows,
    dataQuality: {
      byStatus: qualityCounts,
      complete: (qualityCounts.exact || 0) === rows.length,
    },
    integrity: {
      sourceOfTruth: "attendance_reporting_facts",
      rawSource: "attendance",
      noRawAttendanceMutation: true,
      periodScoped: true,
      maxDays: MAX_DAYS,
      drillDownAvailable: true,
      sourceEventIdsIncluded: true,
      requestIdsIncluded: true,
      auditIdsIncluded: true,
      attendanceSourceDerivedFromRawEvents: true,
    },
  };
}
