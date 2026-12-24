/**
 * Orchestration: load raw inputs, expand effective schedules, pair events and
 * evaluate shifts. No HTTP or UI concerns live here.
 */
import {
  DEFAULT_POLICY,
  type AttendancePolicy,
  type DayStatusRow,
  type EventCorrection,
  type EffectiveTimeEvent,
  type EvaluationRecord,
  type RawTimeEvent,
  type ScheduleAssignment,
  type ShiftEvaluation,
  type ShiftOccurrence,
  type ShiftRecord,
  type WorkSchedule,
} from "./types";
import {
  addDays,
  dayKey,
  isDateKey,
  localDateTimeToInstant,
  startOfLocalDay,
  endOfLocalDay,
} from "./time";
import {
  expandScheduleOccurrences,
  resolveScheduleAssignment,
} from "./schedules";
import { pairEvents, type PairingResult } from "./pairing";
import { resolveEffectiveAttendancePolicies } from "./policies";
import { applyCorrections, activeEvents } from "./corrections";
import {
  combineEvaluations,
  evaluateShift,
  inputsHash,
  type EvaluationContext,
} from "./evaluation";
import {
  buildDailyActivity,
  buildHoursReport,
  buildShiftReport as buildShiftReportRows,
} from "./reports";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "../system-timezone";
import {
  employeeStatusFromLifecycle,
  listEmployeeLifecycleEvents,
  listEmployeeLifecycleEventsForEmployees,
  listCorrections,
  listEmployees,
  listEvaluations,
  listScheduleAssignments,
  listScheduleAssignmentsForEmployees,
  listTimeEvents,
  listTimeZoneHistory,
  saveEvaluation,
  type EmployeeRecord,
} from "./repository";

export type EngineEnv = { DB: D1Database; APP_TIMEZONE?: string };
export async function systemTimeZone(env: EngineEnv): Promise<string> {
  return getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
}

export type EvaluationReadCache = {
  resetFromDay?: Promise<string>;
  timeZoneResolvers: Map<
    string,
    Promise<Awaited<ReturnType<typeof timeZoneResolver>>>
  >;
  holidayDates: Map<string, Promise<Set<string>>>;
  scheduleAssignmentsByEmployee?: Map<string, ScheduleAssignment[]>;
  lifecycleEventsByEmployee?: Map<
    string,
    Awaited<ReturnType<typeof listEmployeeLifecycleEvents>>
  >;
  timeEventsByEmployee?: Map<string, RawTimeEvent[]>;
  correctionsByEmployee?: Map<string, EventCorrection[]>;
  leaveDataByEmployee?: Map<string, EvaluationLeaveData>;
  employeeRowsById?: Map<string, EmployeeRow>;
  policiesByScope: Map<string, Promise<Map<string, AttendancePolicy>>>;
};

export function createEvaluationReadCache(): EvaluationReadCache {
  return {
    timeZoneResolvers: new Map(),
    holidayDates: new Map(),
    policiesByScope: new Map(),
  };
}

/**
 * Preload schedule assignments once for a notification batch. The cache is
 * scoped to one scheduler tick and is never reused by later evaluations.
 */
export async function preloadEvaluationScheduleAssignments(
  env: EngineEnv,
  employeeIds: string[],
  readCache: EvaluationReadCache,
): Promise<void> {
  if (readCache.scheduleAssignmentsByEmployee) return;
  const grouped = await listScheduleAssignmentsForEmployees(env.DB, employeeIds);
  readCache.scheduleAssignmentsByEmployee = new Map(Object.entries(grouped));
}

/**
 * Preload lifecycle history for a notification batch. The repository helper
 * groups every event by employee and preserves the full effective-date history.
 */
export async function preloadEvaluationLifecycleEvents(
  env: EngineEnv,
  employeeIds: string[],
  readCache: EvaluationReadCache,
): Promise<void> {
  if (readCache.lifecycleEventsByEmployee) return;
  const grouped = await listEmployeeLifecycleEventsForEmployees(
    env.DB,
    employeeIds,
  );
  readCache.lifecycleEventsByEmployee = new Map(Object.entries(grouped));
}

/**
 * Load a conservative superset of attendance events and correction history
 * for one notification batch. Each employee is narrowed back to the exact
 * evaluation window inside evaluateEmployee before corrections are applied.
 */
export async function preloadEvaluationTimeEvents(
  env: EngineEnv,
  employeeIds: string[],
  fromDay: string,
  toDay: string,
  timezone: string,
  readCache: EvaluationReadCache,
): Promise<void> {
  if (
    readCache.timeEventsByEmployee &&
    readCache.correctionsByEmployee
  ) {
    return;
  }

  // Every employee starts 10 days before fromDay. The batch end is based
  // on the largest day offset actually assigned in this batch, plus the
  // existing 3-day safety tail, rather than the theoretical 31-day maximum.
  const scheduleAssignmentsByEmployee =
    readCache.scheduleAssignmentsByEmployee;
  let maxDayOffset = scheduleAssignmentsByEmployee ? 0 : 31;
  if (scheduleAssignmentsByEmployee) {
    for (const employeeId of employeeIds) {
      const assignments =
        scheduleAssignmentsByEmployee.get(employeeId) || [];
      for (const assignment of assignments) {
        for (const segment of assignment.schedule.segments || []) {
          const offset = Number(segment.dayOffset || 0);
          if (Number.isFinite(offset)) {
            maxDayOffset = Math.max(
              maxDayOffset,
              Math.min(31, Math.max(0, Math.floor(offset))),
            );
          }
        }
      }
    }
  }

  const windowFrom = localDateTimeToInstant(
    addDays(fromDay, -10),
    "00:00",
    timezone,
  ).instant.toISOString();
  const windowTo = localDateTimeToInstant(
    addDays(toDay, maxDayOffset + 3),
    "00:00",
    timezone,
  ).instant.toISOString();

  const [rawEvents, corrections] = await Promise.all([
    listTimeEvents(env.DB, {
      employeeIds,
      from: windowFrom,
      to: windowTo,
    }),
    listCorrections(env.DB, {
      employeeIds,
      from: windowFrom,
      to: windowTo,
    }),
  ]);

  const eventsByEmployee = new Map<string, RawTimeEvent[]>();
  const employeeByEventId = new Map<string, string>();
  for (const event of rawEvents) {
    const events = eventsByEmployee.get(event.employeeId) || [];
    events.push(event);
    eventsByEmployee.set(event.employeeId, events);
    employeeByEventId.set(event.eventId, event.employeeId);
  }

  const correctionsByEmployee = new Map<string, EventCorrection[]>();
  for (const correction of corrections) {
    const employeeId = employeeByEventId.get(correction.eventId);
    if (!employeeId) continue;
    const history = correctionsByEmployee.get(employeeId) || [];
    history.push(correction);
    correctionsByEmployee.set(employeeId, history);
  }

  readCache.timeEventsByEmployee = eventsByEmployee;
  readCache.correctionsByEmployee = correctionsByEmployee;
}

export async function timeZoneResolver(env: EngineEnv, fallback: string) {
  const history = await listTimeZoneHistory(env.DB);
  return (instant: string): { timezone: string; changeId: string | null } => {
    const at = new Date(instant).getTime();
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const change = history[index];
      const effectiveFrom = new Date(change.effectiveFrom).getTime();
      const effectiveTo = change.effectiveTo
        ? new Date(change.effectiveTo).getTime()
        : Number.POSITIVE_INFINITY;
      if (effectiveFrom <= at && at < effectiveTo) {
        return { timezone: change.timezone, changeId: change.id };
      }
    }
    return { timezone: fallback, changeId: null };
  };
}

type EmployeeRow = EmployeeRecord & {
  scheduleType?: string;
  workStartTime?: string | null;
  workEndTime?: string | null;
  workDaysJson?: string | null;
  rotationStartDate?: string | null;
  rotationDaysOn?: number | null;
  rotationDaysOff?: number | null;
  gracePeriodMinutes?: number | null;
  organizationId: string | null;
  branchId: string | null;
  departmentId: string | null;
};

function legacyWorkDays(json: string | null | undefined): number[] {
  try {
    const parsed = JSON.parse(String(json || "[]"));
    if (Array.isArray(parsed)) {
      const values = [
        ...new Set(
          parsed
            .map(Number)
            .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
        ),
      ];
      if (values.length) return values;
    }
  } catch {
    // Fall through to the legacy default working week.
  }
  return [0, 1, 2, 3, 4];
}

/**
 * Bridge for employees that have not been migrated to effective-dated
 * assignments yet. The legacy columns are wrapped in an open-ended assignment
 * whose start date precedes any event, so behaviour does not change.
 */
export function legacyAssignment(employee: EmployeeRow): ScheduleAssignment {
  const kind = String(employee.scheduleType || "ADMIN").toUpperCase();
  const rotationStart = String(employee.rotationStartDate || "").slice(0, 10);
  let schedule: WorkSchedule;
  if (kind === "ROTATION" && isDateKey(rotationStart)) {
    schedule = {
      kind: "ROTATION",
      timezone: undefined,
      workDays: [],
      segments: [{ start: employee.workStartTime || "09:00", breakMinutes: 0 }],
      graceMinutes: Number(employee.gracePeriodMinutes ?? 10),
      rotation: {
        anchorDate: rotationStart,
        onDays: Math.max(1, Math.floor(Number(employee.rotationDaysOn ?? 4))),
        offDays: Math.max(0, Math.floor(Number(employee.rotationDaysOff ?? 4))),
        startTime: employee.workStartTime || "09:00",
        shiftDurationMinutes: Math.max(
          60,
          Math.round(
            (localDateTimeToInstant(
              addDays(
                rotationStart,
                Math.max(1, Math.floor(Number(employee.rotationDaysOn ?? 4))),
              ),
              employee.workStartTime || "09:00",
              DEFAULT_SYSTEM_TIME_ZONE,
            ).instant.getTime() -
              localDateTimeToInstant(
                rotationStart,
                employee.workStartTime || "09:00",
                DEFAULT_SYSTEM_TIME_ZONE,
              ).instant.getTime()) /
              60_000,
          ),
        ),
      },
    };
  } else {
    schedule = {
      kind: "FIXED",
      workDays: legacyWorkDays(employee.workDaysJson),
      segments: [
        {
          start: employee.workStartTime || "09:00",
          end: employee.workEndTime || "16:00",
        },
      ],
      graceMinutes: Number(employee.gracePeriodMinutes ?? 10),
    };
  }
  return {
    id: `legacy:${employee.id}`,
    employeeId: employee.id,
    effectiveFrom: "2000-01-01",
    effectiveTo: null,
    schedule,
    policyVersion: DEFAULT_POLICY.version,
    createdAt: new Date(0).toISOString(),
    createdBy: "system:legacy",
    reason: "إسناد مشتق من حقول الموظف الحالية",
    supersedesId: null,
  };
}

const EMPLOYEE_ROW_SELECT = `
  SELECT
    id,
    name,
    job_number AS jobNumber,
    status,
    location_id AS locationId,
    schedule_type AS scheduleType,
    work_start_time AS workStartTime,
    work_end_time AS workEndTime,
    work_days_json AS workDaysJson,
    rotation_start_date AS rotationStartDate,
    rotation_days_on AS rotationDaysOn,
    rotation_days_off AS rotationDaysOff,
    grace_period_minutes AS gracePeriodMinutes,
    organization_id AS organizationId,
    branch_id AS branchId,
    department_id AS departmentId
  FROM employees
`;

async function employeeRow(
  env: EngineEnv,
  employeeId: string,
): Promise<EmployeeRow | null> {
  const row = await env.DB.prepare(
    `${EMPLOYEE_ROW_SELECT} WHERE id=? LIMIT 1`,
  )
    .bind(employeeId)
    .first<EmployeeRow>();
  return row || null;
}

/**
 * Preload the employee profiles for one bounded scheduler batch. This avoids
 * one identical profile query per employee while preserving the full row
 * required by legacy schedule and organizational-policy evaluation.
 */
export async function preloadEvaluationEmployeeRows(
  env: EngineEnv,
  employeeIds: string[],
  readCache: EvaluationReadCache,
): Promise<void> {
  if (readCache.employeeRowsById) return;
  const uniqueIds = [
    ...new Set(employeeIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  const rowsById = new Map<string, EmployeeRow>();
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const batch = uniqueIds.slice(offset, offset + 80);
    if (!batch.length) continue;
    const placeholders = batch.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      `${EMPLOYEE_ROW_SELECT} WHERE id IN (${placeholders})`,
    )
      .bind(...batch)
      .all<EmployeeRow>();
    for (const row of rows.results || []) {
      rowsById.set(row.id, row);
    }
  }
  readCache.employeeRowsById = rowsById;
}

async function listEmployeeRows(env: EngineEnv): Promise<EmployeeRow[]> {
  const rows = await env.DB.prepare(
    `${EMPLOYEE_ROW_SELECT} ORDER BY name`,
  ).all<EmployeeRow>();
  return rows.results || [];
}

async function holidayDatesFor(
  env: EngineEnv,
  fromDay: string,
  toDay: string,
): Promise<Set<string>> {
  const setting = await env.DB.prepare(
    "SELECT value FROM settings WHERE key='holidayCountry' LIMIT 1",
  ).first<{
    value: string;
  }>();
  if (!setting?.value) return new Set();
  let country = setting.value;
  try {
    country = JSON.parse(setting.value);
  } catch {
    // Plain string country code.
  }
  if (!country) return new Set();
  const rows = await env.DB.prepare(
    "SELECT holiday_date AS date FROM official_holidays WHERE country_code=? AND holiday_date>=? AND holiday_date<=?",
  )
    .bind(String(country), fromDay, toDay)
    .all<{ date: string }>();
  return new Set((rows.results || []).map((row) => row.date));
}

async function leaveDaysFor(
  env: EngineEnv,
  employeeId: string,
  fromDay: string,
  toDay: string,
  timezone: string,
): Promise<{
  days: Set<string>;
  intervals: Array<{ date: string; requestId: string }>;
}> {
  const legacyRows = await env.DB.prepare(
    `SELECT r.id AS requestId,r.start_date AS startDate,r.end_date AS endDate,r.created_at AS createdAt
       FROM requests r
      WHERE r.employee_id=?
        AND r.status IN ('approved','confirmed')
        AND (r.type='leave' OR (
          r.type='permission'
          AND NOT EXISTS (
            SELECT 1 FROM request_time_intervals interval
             WHERE interval.request_id=r.id
          )
        ))
        AND (r.start_date IS NOT NULL OR r.created_at IS NOT NULL)`,
  )
    .bind(employeeId)
    .all<{
      requestId: string;
      startDate: string | null;
      endDate: string | null;
      createdAt: string;
    }>();
  const hrRows = await env.DB.prepare(
    "SELECT r.id AS requestId,r.start_at AS startAt,r.end_at AS originalEndAt,COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) AS endAt,r.effective_end_at AS effectiveEndAt,r.actual_return_at AS actualReturnAt FROM hr_leave_requests r INNER JOIN hr_leave_types t ON t.id=r.leave_type_id WHERE r.employee_id=? AND t.unit='day' AND (r.status IN ('approved','extended','partially_cancelled') OR r.completed_at IS NOT NULL OR r.actual_return_at IS NOT NULL)",
  )
    .bind(employeeId)
    .all<{
    requestId: string;
    startAt: string;
    originalEndAt: string;
    endAt: string;
    effectiveEndAt: string | null;
    actualReturnAt: string | null;
  }>();

  const days = new Set<string>();
  const requestIdsByDay = new Map<string, Set<string>>();
  const addRange = (
    startValue: string,
    endValue: string,
    requestId: string,
  ) => {
    if (!isDateKey(startValue) || !isDateKey(endValue)) return;
    let cursor = startValue;
    let guard = 0;
    while (cursor <= endValue && guard < 370) {
      if (cursor >= fromDay && cursor <= toDay) {
        days.add(cursor);
        const ids = requestIdsByDay.get(cursor) || new Set<string>();
        ids.add(requestId);
        requestIdsByDay.set(cursor, ids);
      }
      cursor = addDays(cursor, 1);
      guard += 1;
    }
  };

  for (const row of legacyRows.results || []) {
    const start = String(row.startDate || row.createdAt || "").slice(0, 10);
    const end = String(
      row.endDate || row.startDate || row.createdAt || "",
    ).slice(0, 10);
    addRange(start, end, String(row.requestId));
  }
  for (const row of hrRows.results || []) {
    // Older web/mobile clients encoded inclusive calendar dates as UTC
    // 00:00:00Z..23:59:59Z. Interpret those exact sentinels as date-only
    // boundaries; newer clients send organization-local midnight/end-of-day
    // instants and are converted through the configured IANA timezone.
    const start = row.startAt.endsWith("T00:00:00.000Z")
      ? row.startAt.slice(0, 10)
      : dayKey(row.startAt, timezone);
    const hasAdjustedEnd =
      row.actualReturnAt !== null ||
      (row.effectiveEndAt !== null && row.effectiveEndAt !== row.originalEndAt);
    const end =
      !hasAdjustedEnd && row.endAt.endsWith("T23:59:59.000Z")
        ? row.endAt.slice(0, 10)
        : dayKey(row.endAt, timezone);
    addRange(start, end, String(row.requestId));
  }
  return {
    days,
    intervals: [...requestIdsByDay.entries()].flatMap(([date, requestIds]) =>
      [...requestIds].map((requestId) => ({ date, requestId })),
    ),
  };
}

export type ApprovedLeaveInterval = {
  requestId: string;
  startAt: string;
  endAt: string;
  kind: "permission" | "hourly-leave" | "full-day-leave";
};

type EvaluationLeaveData = {
  days: Set<string>;
  dayIntervals: Array<{ date: string; requestId: string }>;
  hourlyIntervals: ApprovedLeaveInterval[];
};


/**
 * Preload approved leave records for one bounded scheduler batch. Daily leave
 * history is grouped by employee; hourly intervals are fetched over a safe
 * superset and then narrowed to each employee's exact local-date window.
 */
export async function preloadEvaluationLeaveData(
  env: EngineEnv,
  employeeIds: string[],
  fromDay: string,
  toDay: string,
  timezone: string,
  readCache: EvaluationReadCache,
): Promise<void> {
  if (readCache.leaveDataByEmployee) return;

  const uniqueIds = [
    ...new Set(employeeIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  const maxOffsetByEmployee = new Map<string, number>();
  let maxDayOffset = readCache.scheduleAssignmentsByEmployee ? 0 : 31;
  for (const employeeId of uniqueIds) {
    const assignments =
      readCache.scheduleAssignmentsByEmployee?.get(employeeId) || [];
    let employeeOffset = 0;
    for (const assignment of assignments) {
      for (const segment of assignment.schedule.segments || []) {
        const offset = Number(segment.dayOffset || 0);
        if (Number.isFinite(offset)) {
          employeeOffset = Math.max(
            employeeOffset,
            Math.min(31, Math.max(0, Math.floor(offset))),
          );
        }
      }
    }
    maxOffsetByEmployee.set(employeeId, employeeOffset);
    maxDayOffset = Math.max(maxDayOffset, employeeOffset);
  }

  const broadFromDay = addDays(fromDay, -7);
  const broadToDay = addDays(toDay, maxDayOffset + 1);
  const broadFrom = localDateTimeToInstant(
    broadFromDay,
    "00:00",
    timezone,
  ).instant.toISOString();
  const broadTo = localDateTimeToInstant(
    addDays(broadToDay, 1),
    "00:00",
    timezone,
  ).instant.toISOString();

  type LegacyDayRow = {
    employeeId: string;
    requestId: string;
    startDate: string | null;
    endDate: string | null;
    createdAt: string;
  };
  type HrDayRow = {
    employeeId: string;
    requestId: string;
    startAt: string;
    originalEndAt: string;
    endAt: string;
    effectiveEndAt: string | null;
    actualReturnAt: string | null;
  };
  type HourlyRow = ApprovedLeaveInterval & { employeeId: string };

  const legacyDayRows: LegacyDayRow[] = [];
  const hrDayRows: HrDayRow[] = [];
  const legacyHourlyRows: HourlyRow[] = [];
  const hrHourlyRows: HourlyRow[] = [];

  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const batch = uniqueIds.slice(offset, offset + 80);
    if (!batch.length) continue;
    const placeholders = batch.map(() => "?").join(",");
    const [legacyDays, hrDays, legacyHours, hrHours] = await Promise.all([
      env.DB.prepare(
        `SELECT r.employee_id AS employeeId,r.id AS requestId,
                r.start_date AS startDate,r.end_date AS endDate,
                r.created_at AS createdAt
           FROM requests r
          WHERE r.employee_id IN (${placeholders})
            AND r.status IN ('approved','confirmed')
            AND (r.type='leave' OR (
              r.type='permission'
              AND NOT EXISTS (
                SELECT 1 FROM request_time_intervals interval
                 WHERE interval.request_id=r.id
              )
            ))
            AND (r.start_date IS NOT NULL OR r.created_at IS NOT NULL)`,
      ).bind(...batch).all<LegacyDayRow>(),
      env.DB.prepare(
        `SELECT r.employee_id AS employeeId,r.id AS requestId,
                r.start_at AS startAt,r.end_at AS originalEndAt,
                COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) AS endAt,
                r.effective_end_at AS effectiveEndAt,
                r.actual_return_at AS actualReturnAt
           FROM hr_leave_requests r
           INNER JOIN hr_leave_types t ON t.id=r.leave_type_id
          WHERE r.employee_id IN (${placeholders})
            AND t.unit='day'
            AND (r.status IN ('approved','extended','partially_cancelled')
                 OR r.completed_at IS NOT NULL OR r.actual_return_at IS NOT NULL)`,
      ).bind(...batch).all<HrDayRow>(),
      env.DB.prepare(
        `SELECT request.employee_id AS employeeId,
                interval.request_id AS requestId,
                interval.start_at AS startAt,interval.end_at AS endAt,
                'permission' AS kind
           FROM request_time_intervals interval
           INNER JOIN requests request ON request.id=interval.request_id
          WHERE request.employee_id IN (${placeholders})
            AND request.type='permission'
            AND request.status IN ('approved','confirmed')
            AND interval.start_at < ? AND interval.end_at > ?
          ORDER BY interval.start_at,interval.request_id`,
      ).bind(...batch, broadTo, broadFrom).all<HourlyRow>(),
      env.DB.prepare(
        `SELECT r.employee_id AS employeeId,r.id AS requestId,
                r.start_at AS startAt,
                COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) AS endAt,
                'hourly-leave' AS kind
           FROM hr_leave_requests r
           INNER JOIN hr_leave_types t ON t.id=r.leave_type_id
          WHERE r.employee_id IN (${placeholders})
            AND t.unit='hour'
            AND (r.status IN ('approved','extended','partially_cancelled')
                 OR r.completed_at IS NOT NULL OR r.actual_return_at IS NOT NULL)
            AND r.start_at < ?
            AND COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) > ?
          ORDER BY r.start_at,r.id`,
      ).bind(...batch, broadTo, broadFrom).all<HourlyRow>(),
    ]);
    legacyDayRows.push(...(legacyDays.results || []));
    hrDayRows.push(...(hrDays.results || []));
    legacyHourlyRows.push(...(legacyHours.results || []));
    hrHourlyRows.push(...(hrHours.results || []));
  }

  const dataByEmployee = new Map<string, EvaluationLeaveData>();
  for (const employeeId of uniqueIds) {
    dataByEmployee.set(employeeId, {
      days: new Set<string>(),
      dayIntervals: [],
      hourlyIntervals: [],
    });
  }

  const requestIdsByEmployeeAndDay = new Map<string, Map<string, Set<string>>>();
  const addRange = (
    employeeId: string,
    startValue: string,
    endValue: string,
    requestId: string,
  ) => {
    if (!isDateKey(startValue) || !isDateKey(endValue)) return;
    const exactFrom = broadFromDay;
    const exactTo = addDays(
      toDay,
      (maxOffsetByEmployee.get(employeeId) || 0) + 1,
    );
    let cursor = startValue;
    let guard = 0;
    while (cursor <= endValue && guard < 370) {
      if (cursor >= exactFrom && cursor <= exactTo) {
        const employeeData = dataByEmployee.get(employeeId);
        if (employeeData) employeeData.days.add(cursor);
        const byDay =
          requestIdsByEmployeeAndDay.get(employeeId) || new Map();
        const ids = byDay.get(cursor) || new Set<string>();
        ids.add(requestId);
        byDay.set(cursor, ids);
        requestIdsByEmployeeAndDay.set(employeeId, byDay);
      }
      cursor = addDays(cursor, 1);
      guard += 1;
    }
  };

  for (const row of legacyDayRows) {
    const start = String(row.startDate || row.createdAt || "").slice(0, 10);
    const end = String(
      row.endDate || row.startDate || row.createdAt || "",
    ).slice(0, 10);
    addRange(row.employeeId, start, end, String(row.requestId));
  }
  for (const row of hrDayRows) {
    const start = row.startAt.endsWith("T00:00:00.000Z")
      ? row.startAt.slice(0, 10)
      : dayKey(row.startAt, timezone);
    const hasAdjustedEnd =
      row.actualReturnAt !== null ||
      (row.effectiveEndAt !== null && row.effectiveEndAt !== row.originalEndAt);
    const end =
      !hasAdjustedEnd && row.endAt.endsWith("T23:59:59.000Z")
        ? row.endAt.slice(0, 10)
        : dayKey(row.endAt, timezone);
    addRange(row.employeeId, start, end, String(row.requestId));
  }

  for (const [employeeId, byDay] of requestIdsByEmployeeAndDay) {
    const employeeData = dataByEmployee.get(employeeId);
    if (!employeeData) continue;
    employeeData.dayIntervals = [...byDay.entries()].flatMap(
      ([date, requestIds]) =>
        [...requestIds].map((requestId) => ({ date, requestId })),
    );
  }

  for (const row of [...legacyHourlyRows, ...hrHourlyRows]) {
    const employeeData = dataByEmployee.get(row.employeeId);
    if (!employeeData) continue;
    const exactFrom = localDateTimeToInstant(
      broadFromDay,
      "00:00",
      timezone,
    ).instant.getTime();
    const exactTo = localDateTimeToInstant(
      addDays(toDay, (maxOffsetByEmployee.get(row.employeeId) || 0) + 2),
      "00:00",
      timezone,
    ).instant.getTime();
    const start = Date.parse(row.startAt);
    const end = Date.parse(row.endAt);
    if (
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      end > start &&
      start < exactTo &&
      end > exactFrom
    ) {
      employeeData.hourlyIntervals.push(
        Object.assign(
          Object.create(null) as ApprovedLeaveInterval,
          {
            requestId: row.requestId,
            startAt: row.startAt,
            endAt: row.endAt,
            kind: row.kind,
          },
        ),
      );
    }
  }

  readCache.leaveDataByEmployee = dataByEmployee;
}

async function leaveIntervalsFor(
  env: EngineEnv,
  employeeId: string,
  fromDay: string,
  toDay: string,
  timezone: string,
): Promise<ApprovedLeaveInterval[]> {
  const from = localDateTimeToInstant(fromDay, "00:00", timezone).instant.toISOString();
  const to = localDateTimeToInstant(addDays(toDay, 1), "00:00", timezone).instant.toISOString();
  const [legacyRows, hrRows] = await Promise.all([
    env.DB.prepare(
      `SELECT interval.request_id AS requestId,
              interval.start_at AS startAt,
              interval.end_at AS endAt,
              'permission' AS kind
         FROM request_time_intervals interval
         INNER JOIN requests request ON request.id=interval.request_id
        WHERE request.employee_id=?
          AND request.type='permission'
          AND request.status IN ('approved','confirmed')
          AND interval.start_at < ?
          AND interval.end_at > ?
        ORDER BY interval.start_at,interval.request_id`,
    )
      .bind(employeeId, to, from)
      .all<ApprovedLeaveInterval>(),
    env.DB.prepare(
      "SELECT r.id AS requestId,r.start_at AS startAt,COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) AS endAt,'hourly-leave' AS kind FROM hr_leave_requests r INNER JOIN hr_leave_types t ON t.id=r.leave_type_id WHERE r.employee_id=? AND t.unit='hour' AND (r.status IN ('approved','extended','partially_cancelled') OR r.completed_at IS NOT NULL OR r.actual_return_at IS NOT NULL) AND r.start_at < ? AND COALESCE(r.effective_end_at,r.actual_return_at,r.end_at) > ? ORDER BY r.start_at,r.id",
    )
      .bind(employeeId, to, from)
      .all<ApprovedLeaveInterval>(),
  ]);
  return [...(legacyRows.results || []), ...(hrRows.results || [])].filter((row) => {
    const start = Date.parse(row.startAt);
    const end = Date.parse(row.endAt);
    return Number.isFinite(start) && Number.isFinite(end) && end > start;
  });
}

export type EmployeeEvaluation = {
  employee: EmployeeRecord;
  shifts: ShiftRecord[];
  occurrences: ShiftOccurrence[];
  evaluations: Array<{ attendanceDay: string; evaluation: ShiftEvaluation }>;
  events: EffectiveTimeEvent[];
  pairing: PairingResult;
  saved: EvaluationRecord[];
  timezone: string;
  approvedLeaveIntervals: ApprovedLeaveInterval[];
};

export async function evaluateEmployee(
  env: EngineEnv,
  employeeId: string,
  fromDay: string,
  toDay: string,
  options: {
    policy?: AttendancePolicy;
    asOf?: Date;
    persist?: boolean;
    reason?: string;
    timezone?: string;
    readCache?: EvaluationReadCache;
  } = {},
  preloadedEmployee?: EmployeeRow,
): Promise<EmployeeEvaluation | null> {
  let operationalStart: string;
  if (options.readCache) {
    options.readCache.resetFromDay ??= env.DB
      .prepare(
        "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
      )
      .first<{ value: string }>()
      .then((row) => String(row?.value || "").slice(0, 10));
    operationalStart = await options.readCache.resetFromDay;
  } else {
    const resetCutoff = await env.DB.prepare(
      "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
    ).first<{ value: string }>();
    operationalStart = String(resetCutoff?.value || "").slice(0, 10);
  }
  if (operationalStart && toDay < operationalStart) return null;
  if (operationalStart && fromDay < operationalStart) fromDay = operationalStart;

  const employee =
    preloadedEmployee ??
    (options.readCache?.employeeRowsById
      ? options.readCache.employeeRowsById.get(employeeId) || null
      : await employeeRow(env, employeeId));
  if (!employee) return null;
  const asOf = options.asOf || new Date();
  const timezone = options.timezone || (await systemTimeZone(env));
  let resolver: Awaited<ReturnType<typeof timeZoneResolver>>;
  if (options.readCache) {
    let resolverPromise = options.readCache.timeZoneResolvers.get(timezone);
    if (!resolverPromise) {
      resolverPromise = timeZoneResolver(env, timezone);
      options.readCache.timeZoneResolvers.set(timezone, resolverPromise);
    }
    resolver = await resolverPromise;
  } else {
    resolver = await timeZoneResolver(env, timezone);
  }
  const assignments = options.readCache?.scheduleAssignmentsByEmployee
    ? options.readCache.scheduleAssignmentsByEmployee.get(employeeId) || []
    : await listScheduleAssignments(env.DB, employeeId);
  const effectiveAssignments = assignments.length
    ? assignments
    : [legacyAssignment(employee)];
  const maxDayOffset = effectiveAssignments.reduce(
    (maximum, assignment) =>
      Math.max(
        maximum,
        ...(assignment.schedule.segments || []).map((segment) => {
          const offset = Number(segment.dayOffset || 0);
          return Number.isFinite(offset)
            ? Math.min(31, Math.max(0, Math.floor(offset)))
            : 0;
        }),
      ),
    0,
  );
  const leaveAndPolicyToDay = addDays(toDay, maxDayOffset);
  const leaveQueryFromDay = addDays(fromDay, -7);
  const leaveQueryToDay = addDays(leaveAndPolicyToDay, 1);
  const windowFrom = localDateTimeToInstant(
    addDays(fromDay, -10),
    "00:00",
    timezone,
  ).instant.toISOString();
  const windowTo = localDateTimeToInstant(
    addDays(leaveAndPolicyToDay, 3),
    "00:00",
    timezone,
  ).instant.toISOString();
  let raw: RawTimeEvent[];
  let corrections: EventCorrection[];
  if (
    options.readCache?.timeEventsByEmployee &&
    options.readCache.correctionsByEmployee
  ) {
    const batchRaw =
      options.readCache.timeEventsByEmployee.get(employeeId) || [];
    const batchCorrections =
      options.readCache.correctionsByEmployee.get(employeeId) || [];
    const correctionsByEvent = new Map<string, EventCorrection[]>();
    for (const correction of batchCorrections) {
      const history = correctionsByEvent.get(correction.eventId) || [];
      history.push(correction);
      correctionsByEvent.set(correction.eventId, history);
    }

    const isInEvaluationWindow = (value: string | null | undefined) =>
      Boolean(value && value >= windowFrom && value < windowTo);
    raw = batchRaw.filter((event) => {
      if (isInEvaluationWindow(event.occurredAt)) return true;
      return (correctionsByEvent.get(event.eventId) || []).some(
        (correction) =>
          correction.action === "AMEND" &&
          isInEvaluationWindow(correction.replacement?.occurredAt),
      );
    });
    const includedEventIds = new Set(raw.map((event) => event.eventId));
    corrections = batchCorrections.filter((correction) =>
      includedEventIds.has(correction.eventId),
    );
  } else {
    raw = await listTimeEvents(env.DB, {
      employeeId,
      from: windowFrom,
      to: windowTo,
    });
    corrections = await listCorrections(env.DB, {
      employeeId,
      from: windowFrom,
      to: windowTo,
    });
  }
  const events = applyCorrections(raw, corrections);
  const occurrences = expandScheduleOccurrences(
    effectiveAssignments,
    fromDay,
    toDay,
    timezone,
  );
  const policyDates = [
    ...new Set([
      fromDay,
      ...occurrences.map((occurrence) =>
        dayKey(occurrence.start, occurrence.timezone),
      ),
    ]),
  ];
  let policyByDate: Map<string, AttendancePolicy>;
  if (options.policy) {
    policyByDate = new Map(
      policyDates.map((date) => [date, options.policy!] as const),
    );
  } else if (options.readCache) {
    // Employees with the same organization/branch/department share identical
    // policy history. Reuse one in-flight read per exact scope and date set.
    const scopeKey = JSON.stringify([
      employee.organizationId,
      employee.branchId,
      employee.departmentId,
      [...policyDates].sort(),
    ]);
    let policyPromise = options.readCache.policiesByScope.get(scopeKey);
    if (!policyPromise) {
      policyPromise = resolveEffectiveAttendancePolicies(
        env.DB,
        employee,
        policyDates,
      );
      options.readCache.policiesByScope.set(scopeKey, policyPromise);
    }
    policyByDate = await policyPromise;
  } else {
    policyByDate = await resolveEffectiveAttendancePolicies(
      env.DB,
      employee,
      policyDates,
    );
  }
  const fallbackPolicy = policyByDate.get(fromDay) || DEFAULT_POLICY;
  const policiesForPairing = [...policyByDate.values()];
  const pairingPolicy: AttendancePolicy = {
    ...fallbackPolicy,
    maxShiftMinutes: Math.max(...policiesForPairing.map((policy) => policy.maxShiftMinutes)),
    overtimeGraceMinutes: Math.max(...policiesForPairing.map((policy) => policy.overtimeGraceMinutes)),
    absenceAfterMinutes: Math.min(...policiesForPairing.map((policy) => policy.absenceAfterMinutes)),
  };
  const pairing = pairEvents(occurrences, activeEvents(events), asOf, pairingPolicy);
  const holidayCacheKey = `${leaveQueryFromDay}:${leaveQueryToDay}`;
  let holidays: Set<string>;
  if (options.readCache) {
    let holidaysPromise = options.readCache.holidayDates.get(holidayCacheKey);
    if (!holidaysPromise) {
      holidaysPromise = holidayDatesFor(env, leaveQueryFromDay, leaveQueryToDay);
      options.readCache.holidayDates.set(holidayCacheKey, holidaysPromise);
    }
    holidays = await holidaysPromise;
  } else {
    holidays = await holidayDatesFor(env, leaveQueryFromDay, leaveQueryToDay);
  }
  let leaveDayData: {
    days: Set<string>;
    intervals: Array<{ date: string; requestId: string }>;
  };
  let intervalLeaveRequests: ApprovedLeaveInterval[];
  const preloadedLeave = options.readCache?.leaveDataByEmployee?.get(employeeId);
  if (preloadedLeave) {
    leaveDayData = {
      days: preloadedLeave.days,
      intervals: preloadedLeave.dayIntervals,
    };
    intervalLeaveRequests = preloadedLeave.hourlyIntervals;
  } else {
    [leaveDayData, intervalLeaveRequests] = await Promise.all([
      leaveDaysFor(env, employeeId, leaveQueryFromDay, leaveQueryToDay, timezone),
      leaveIntervalsFor(env, employeeId, leaveQueryFromDay, leaveQueryToDay, timezone),
    ]);
  }
  const leaves = leaveDayData.days;
  const fullDayLeaveIntervals: ApprovedLeaveInterval[] =
    leaveDayData.intervals.map(({ date, requestId }) => ({
      requestId,
      startAt: localDateTimeToInstant(date, "00:00", timezone).instant.toISOString(),
      endAt: localDateTimeToInstant(addDays(date, 1), "00:00", timezone).instant.toISOString(),
      kind: "full-day-leave",
    }));
  const approvedLeaveIntervals = [
    ...intervalLeaveRequests,
    ...fullDayLeaveIntervals,
  ];
  const occurrenceById = new Map(
    occurrences.map((occurrence) => [occurrence.occurrenceId, occurrence]),
  );
  const evaluations: Array<{
    attendanceDay: string;
    evaluation: ShiftEvaluation;
  }> = [];
  const saved: EvaluationRecord[] = [];
  const lifecycleEvents = options.readCache?.lifecycleEventsByEmployee
    ? options.readCache.lifecycleEventsByEmployee.get(employeeId) || []
    : await listEmployeeLifecycleEvents(env.DB, employeeId);
  const eventsById = new Map(events.map((event) => [event.eventId, event]));

  for (const shift of pairing.shifts) {
    const baseId = shift.shiftId.split("#")[0];
    const occurrence = occurrenceById.get(baseId);
    if (!occurrence) continue;
    const shiftLocalDay = dayKey(occurrence.start, occurrence.timezone);
    const context: EvaluationContext = {
      policy: policyByDate.get(shiftLocalDay) || fallbackPolicy,
      asOf,
      timezone: occurrence.timezone,
      holidayDates: holidays,
      // Full-day leave is represented as intervals above so multi-day shifts
      // receive only the leave minutes that actually overlap each segment.
      leaveDays: new Set<string>(),
      approvedLeaveIntervals,
      employeeStatus: employeeStatusFromLifecycle(
        lifecycleEvents,
        shiftLocalDay,
        employee.status,
      ),
      timezoneChangeId: resolver(shift.scheduledStart).changeId,
    };
    const evaluation = evaluateShift(shift, occurrence, context);
    const sourceEvents = shift.eventIds
      .map((eventId) => eventsById.get(eventId))
      .filter((event): event is EffectiveTimeEvent => Boolean(event));
    const correctionIds = [
      ...new Set(
        sourceEvents.flatMap((event) =>
          event.corrections.map((correction) => correction.correctionId),
        ),
      ),
    ].sort();
    evaluation.provenance.correctionIds = correctionIds;
    evaluation.provenance.inputsHash = inputsHash([
      evaluation.provenance.inputsHash,
      ...sourceEvents.flatMap((event) => [
        event.eventId,
        event.effectiveType,
        event.effectiveOccurredAt,
        event.source,
        event.timezone,
        String(event.sequence),
        event.scheduleAssignmentId || "",
        event.voided ? "VOIDED" : "ACTIVE",
        event.amended ? "AMENDED" : "ORIGINAL",
        ...event.corrections
          .map((correction) =>
            [
              correction.correctionId,
              correction.action,
              correction.createdAt,
              correction.reason,
              JSON.stringify(correction.replacement || null),
            ].join(":"),
          )
          .sort(),
      ]),
    ]);
    evaluations.push({ attendanceDay: occurrence.date, evaluation });
    if (options.persist) {
      saved.push(
        await saveEvaluation(
          env.DB,
          evaluation,
          occurrence.date,
          options.reason || "إعادة حساب من واجهة المحرك",
        ),
      );
    }
  }

  // Keep the timezone resolver available to callers building activity reports.
  void resolver;

  return {
    employee,
    shifts: pairing.shifts,
    occurrences,
    evaluations,
    events,
    pairing,
    saved,
    timezone,
    approvedLeaveIntervals,
  };
}

export async function evaluateEmployees(
  env: EngineEnv,
  employeeIds: string[],
  fromDay: string,
  toDay: string,
  options: {
    policy?: AttendancePolicy;
    asOf?: Date;
    persist?: boolean;
    reason?: string;
    timezone?: string;
  } = {},
  preloadedEmployees?: ReadonlyMap<string, EmployeeRow>,
): Promise<EmployeeEvaluation[]> {
  // Keep persisted recalculations sequential: a failure must not leave a
  // larger set of concurrently-written employee evaluations behind.
  if (options.persist) {
    const results: EmployeeEvaluation[] = [];
    for (const employeeId of employeeIds) {
      const result = await evaluateEmployee(
        env,
        employeeId,
        fromDay,
        toDay,
        options,
        preloadedEmployees?.get(employeeId),
      );
      if (result) results.push(result);
    }
    return results;
  }

  // Read-only evaluations can overlap, but cap D1 pressure and retain the
  // caller's employee order in the returned array.
  const concurrency = 4;
  const results: Array<EmployeeEvaluation | null> = new Array(employeeIds.length).fill(null);
  let cursor = 0;
  let failed = false;
  let failure: unknown;

  const worker = async (): Promise<void> => {
    while (!failed) {
      const index = cursor++;
      if (index >= employeeIds.length) return;
      try {
        results[index] = await evaluateEmployee(
          env,
          employeeIds[index],
          fromDay,
          toDay,
          options,
          preloadedEmployees?.get(employeeIds[index]),
        );
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
        return;
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, employeeIds.length) },
      () => worker(),
    ),
  );
  if (failed) throw failure;
  return results.filter(
    (result): result is EmployeeEvaluation => result !== null,
  );
}

export async function buildDayStatus(
  env: EngineEnv,
  day: string,
  options: { employeeIds?: string[]; asOf?: Date } = {},
): Promise<DayStatusRow[]> {
  const preloadedEmployees =
    options.employeeIds === undefined
      ? await listEmployeeRows(env)
      : undefined;
  const employeeIds =
    options.employeeIds ?? preloadedEmployees!.map((employee) => employee.id);
  const preloadedById = preloadedEmployees
    ? new Map(preloadedEmployees.map((employee) => [employee.id, employee]))
    : undefined;
  // A shift can begin before the requested calendar day and remain
  // active during it. Evaluate the maximum supported shift lookback, then
  // retain only occurrences that actually overlap this day's local bounds.
  const evaluations = await evaluateEmployees(
    env,
    employeeIds,
    addDays(day, -7),
    day,
    { asOf: options.asOf },
    preloadedById,
  );
  const rows: DayStatusRow[] = [];
  for (const result of evaluations) {
    const employee = result.employee;
    const dayStart = startOfLocalDay(day, result.timezone);
    const dayEnd = endOfLocalDay(day, result.timezone);
    const relevant = result.evaluations.filter(({ evaluation }) => {
      const start = new Date(evaluation.scheduledStart).getTime();
      const end = new Date(evaluation.scheduledEnd).getTime();
      return start < dayEnd.getTime() && end > dayStart.getTime();
    });
    if (!relevant.length) {
      rows.push({
        employeeId: employee.id,
        employeeName: employee.name,
        jobNumber: employee.jobNumber,
        attendanceDay: day,
        status: "REST",
        scheduled: false,
        actualStart: null,
        actualEnd: null,
        scheduledStart: null,
        scheduledEnd: null,
        minutes: {
          scheduled: 0,
          actual: 0,
          expected: 0,
          estimated: 0,
          approved: 0,
          payable: 0,
          late: 0,
          earlyLeave: 0,
          overtime: 0,
          night: 0,
          holiday: 0,
        },
        exceptions: [],
        shiftIds: [],
      });
      continue;
    }
    rows.push(
      combineEvaluations(
        employee,
        day,
        relevant.map((item) => item.evaluation),
      ),
    );
  }
  return rows.sort((a, b) =>
    a.employeeName.localeCompare(b.employeeName, "ar"),
  );
}

export async function buildActivityReport(
  env: EngineEnv,
  day: string,
  employeeId?: string,
  employeeIds?: string[],
): Promise<ReturnType<typeof buildDailyActivity>> {
  const timezone = await systemTimeZone(env);
  const resetCutoff = await env.DB.prepare(
    "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
  ).first<{ value: string }>();
  if (resetCutoff?.value && day < String(resetCutoff.value).slice(0, 10)) {
    const resolver = await timeZoneResolver(env, timezone);
    return buildDailyActivity([], day, (instant) => resolver(instant).timezone);
  }
  const resolver = await timeZoneResolver(env, timezone);
  const from = localDateTimeToInstant(
    addDays(day, -1),
    "00:00",
    timezone,
  ).instant.toISOString();
  const to = localDateTimeToInstant(
    addDays(day, 2),
    "00:00",
    timezone,
  ).instant.toISOString();
  const raw = await listTimeEvents(env.DB, {
    employeeId,
    employeeIds,
    from,
    to,
  });
  const corrections = await listCorrections(env.DB, {
    employeeId,
    employeeIds,
    from,
    to,
  });
  return buildDailyActivity(
    applyCorrections(raw, corrections),
    day,
    (instant) => resolver(instant).timezone,
  );
}

export async function buildShiftReport(
  env: EngineEnv,
  employeeId: string,
  fromDay: string,
  toDay: string,
  asOf?: Date,
) {
  // Include prior starts so a multi-day shift overlapping the requested
  // calendar range is not hidden merely because it began before fromDay.
  const result = await evaluateEmployee(env, employeeId, addDays(fromDay, -7), toDay, {
    asOf,
  });
  if (!result) return [];
  const rangeStart = startOfLocalDay(fromDay, result.timezone).getTime();
  const rangeEnd = endOfLocalDay(toDay, result.timezone).getTime();
  const overlapping = result.shifts.filter((shift) => {
    const start = new Date(shift.scheduledStart).getTime();
    const end = new Date(shift.scheduledEnd).getTime();
    return start < rangeEnd && end > rangeStart;
  });
  return buildShiftReportRows(overlapping);
}

export async function buildHoursReportForRange(
  env: EngineEnv,
  fromDay: string,
  toDay: string,
  employeeIds?: string[],
) {
  const resetCutoff = await env.DB.prepare(
    "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
  ).first<{ value: string }>();
  const operationalStart = String(resetCutoff?.value || "").slice(0, 10);
  if (operationalStart && toDay < operationalStart) return buildHoursReport([]);
  if (operationalStart && fromDay < operationalStart) fromDay = operationalStart;
  const evaluations = await listEvaluations(env.DB, {
    fromDay,
    toDay,
    employeeIds,
  });
  return buildHoursReport(
    evaluations.map((record) => ({
      attendanceDay: record.attendanceDay,
      evaluation: record.result,
    })),
  );
}

export async function evaluateRange(
  env: EngineEnv,
  fromDay: string,
  toDay: string,
  options: {
    employeeIds?: string[];
    asOf?: Date;
    persist?: boolean;
    reason?: string;
  } = {},
) {
  const employees = options.employeeIds
    ? options.employeeIds
    : (await listEmployees(env.DB)).map((employee) => employee.id);
  const results = await evaluateEmployees(
    env,
    employees,
    fromDay,
    toDay,
    options,
  );
  return results;
}

export {
  listTimeEvents,
  listCorrections,
  listScheduleAssignments,
  listEvaluations,
  listTimeZoneHistory,
  resolveScheduleAssignment,
  dayKey,
};
