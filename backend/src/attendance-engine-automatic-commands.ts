import {
  dateKey,
  getAttendanceShift,
  getAttendanceShiftForDay,
} from "./attendance-period";
import { submitAttendanceThroughCentralEngine } from "./attendance-engine-central";
import {
  calculatePermissionShiftAdjustment,
  type ApprovedPermissionInterval,
} from "./permission-intervals";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";

type Env = {
  DB: D1Database;
  APP_TIMEZONE?: string;
};

const MAX_BINDINGS_PER_QUERY = 90;

function buildHrLeaveCompletionPredicate(
  columnNames: Set<string>,
  alias: string,
) {
  const returnedConditions: string[] = [];
  if (columnNames.has("completed_at")) {
    returnedConditions.push(`${alias}.completed_at IS NOT NULL`);
  }
  if (columnNames.has("actual_return_at")) {
    returnedConditions.push(`${alias}.actual_return_at IS NOT NULL`);
  }
  const returnedPredicate = returnedConditions.length
    ? ` OR (${alias}.status = 'returned' AND (${returnedConditions.join(" OR ")}))`
    : "";
  return `(${alias}.status IN ('approved', 'extended', 'partially_cancelled')${returnedPredicate})`;
}

type HrLeaveSchema = {
  available: boolean;
  columnNames: Set<string>;
};

async function loadHrLeaveSchema(env: Env): Promise<HrLeaveSchema> {
  const tableRows = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('hr_leave_requests','hr_leave_types')",
  ).all<{ name: string }>();
  const tables = new Set((tableRows.results || []).map((row) => row.name));
  if (!tables.has("hr_leave_requests") || !tables.has("hr_leave_types")) {
    return { available: false, columnNames: new Set<string>() };
  }

  const columns = await env.DB.prepare(
    "PRAGMA table_info(hr_leave_requests)",
  ).all<{ name: string }>();
  return {
    available: true,
    columnNames: new Set((columns.results || []).map((column) => column.name)),
  };
}

export function dateKeyLocal(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function operationalShifts(employee: any, current: Date, tz: string) {
  const day = dateKeyLocal(current, tz);
  const previousDay = new Date(
    Date.parse(`${day}T00:00:00.000Z`) - 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const previousShift = getAttendanceShiftForDay(employee, previousDay, tz);
  const currentShift = getAttendanceShift(employee, current, tz);
  const checkoutGraceMs = 15 * 60_000;

  // A rotation work block ends on the first REST day, while overnight and
  // 24-hour administrative shifts can end as a new shift is becoming active.
  // Keep both candidates in the latter case: the previous shift needs its
  // checkout, and the current shift may independently need its check-in.
  if (
    previousShift.isWorkDay &&
    current.getTime() >= previousShift.end.getTime() &&
    current.getTime() <= previousShift.end.getTime() + checkoutGraceMs
  ) {
    return currentShift.isWorkDay
      ? [previousShift, currentShift]
      : [previousShift];
  }

  return [currentShift];
}

export function operationalShift(employee: any, current: Date, tz: string) {
  const shifts = operationalShifts(employee, current, tz);
  return (
    shifts.find(
      (shift) =>
        current.getTime() >= shift.start.getTime() &&
        current.getTime() <= shift.end.getTime(),
    ) || shifts[0]
  );
}

export function attendanceRowsForShift(
  rows: any[],
  shift: { start: Date; end: Date },
) {
  const start = shift.start.getTime();
  const end = shift.end.getTime();
  return rows.filter((row) => {
    const timestamp = Date.parse(String(row.timestamp));
    if (!Number.isFinite(timestamp)) return false;

    // A checkout exactly at this shift's start belongs to the preceding shift;
    // a check-in exactly at this shift's end belongs to the following shift.
    const belongsAfterStart =
      timestamp > start || (timestamp === start && row.type !== "check-out");
    const belongsBeforeEnd =
      timestamp < end ||
      (row.type === "check-out" && timestamp < end + 60_000);
    return belongsAfterStart && belongsBeforeEnd;
  });
}

/**
 * Compatibility name kept for existing callers.
 * All automatic/VIP attendance writes go through the canonical attendance
 * engine so duplicate attendance rows cannot be created by this helper.
 */
export async function insertAutomaticAttendance(
  env: Env,
  employee: any,
  type: "check-in" | "check-out",
  timestamp: string,
  _actorName: string,
  reason: string,
) {
  const deviceId = `CENTRAL_AUTO:${employee.id}`;
  const result = await submitAttendanceThroughCentralEngine(
    env,
    String(employee.id),
    type,
    deviceId,
    reason,
    timestamp,
  );

  if (result.error || !result.response) return null;

  const payload = (await result.response.json().catch(() => ({}))) as any;
  if (!result.response.ok || !payload?.ok) return null;

  return payload.record || null;
}

async function loadActiveAutomaticEmployees(env: Env) {
  return env.DB.prepare(
    "SELECT id,job_number AS jobNumber,name,status,location_id AS locationId,schedule_type AS scheduleType,rotation_start_date AS rotationStartDate,rotation_days_on AS rotationDaysOn,rotation_days_off AS rotationDaysOff,work_start_time AS workStartTime,work_end_time AS workEndTime,work_days_json AS workDaysJson,is_vip AS isVip,auto_check_in AS autoCheckIn,auto_check_out AS autoCheckOut FROM employees WHERE status='active' AND (is_vip=1 OR auto_check_in=1 OR auto_check_out=1) ORDER BY name",
  ).all<any>();
}

async function loadActiveRequests(
  env: Env,
  day: string,
  from: string,
  to: string,
  hrLeaveSchemaPromise: Promise<HrLeaveSchema>,
) {
  const result = await env.DB.prepare(
    `
      SELECT
        request.employee_id AS employeeId,
        request.type,
        request.start_date AS startDate,
        request.end_date AS endDate,
        request.created_at AS createdAt
      FROM requests AS request
      WHERE request.status IN ('approved', 'confirmed')
        AND request.type IN ('leave', 'permission')
        AND COALESCE(request.start_date, substr(request.created_at, 1, 10)) <= ?
        AND COALESCE(
          request.end_date,
          COALESCE(request.start_date, substr(request.created_at, 1, 10))
        ) >= ?
        AND NOT (
          request.type = 'permission'
          AND EXISTS (
            SELECT 1
            FROM request_time_intervals AS interval
            WHERE interval.request_id = request.id
          )
        )
    `,
  )
    .bind(day, day)
    .all<{ employeeId: string }>();

  const ids = new Set<string>();
  for (const row of result.results || []) {
    const id = String(row.employeeId || "").trim();
    if (id) ids.add(id);
  }

  const hrLeaveSchema = await hrLeaveSchemaPromise;
  if (hrLeaveSchema.available) {
    const completionPredicate = buildHrLeaveCompletionPredicate(
      hrLeaveSchema.columnNames,
      "request",
    );
    const hrRows = await env.DB.prepare(
      `
        SELECT request.employee_id AS employeeId
        FROM hr_leave_requests AS request
        INNER JOIN hr_leave_types AS leaveType
          ON leaveType.id = request.leave_type_id
        WHERE ${completionPredicate}
          AND leaveType.unit = 'day'
          AND request.start_at < ?
          AND COALESCE(request.effective_end_at, request.end_at) > ?
      `,
    )
      .bind(to, from)
      .all<{ employeeId: string }>();
    for (const row of hrRows.results || []) {
      const id = String(row.employeeId || "").trim();
      if (id) ids.add(id);
    }
  }

  return ids;
}

async function loadActivePermissionIntervals(
  env: Env,
  from: string,
  to: string,
): Promise<Map<string, ApprovedPermissionInterval[]>> {
  const result = await env.DB.prepare(
    `
      SELECT
        interval.employee_id AS employeeId,
        interval.start_at AS startAt,
        interval.end_at AS endAt
      FROM request_time_intervals AS interval
      INNER JOIN requests AS request ON request.id = interval.request_id
      WHERE request.type = 'permission'
        AND request.status IN ('approved', 'confirmed')
        AND interval.start_at < ?
        AND interval.end_at > ?
    `,
  )
    .bind(to, from)
    .all<{
      employeeId: string;
      startAt: string;
      endAt: string;
    }>();

  const intervalsByEmployee = new Map<
    string,
    ApprovedPermissionInterval[]
  >();
  for (const row of result.results || []) {
    const employeeId = String(row.employeeId || "");
    if (!employeeId) continue;
    const intervals = intervalsByEmployee.get(employeeId) || [];
    intervals.push({
      startAt: String(row.startAt),
      endAt: String(row.endAt),
    });
    intervalsByEmployee.set(employeeId, intervals);
  }
  return intervalsByEmployee;
}

async function loadActiveHourlyLeaveIntervals(
  env: Env,
  from: string,
  to: string,
  hrLeaveSchemaPromise: Promise<HrLeaveSchema>,
): Promise<Map<string, ApprovedPermissionInterval[]>> {
  const hrLeaveSchema = await hrLeaveSchemaPromise;
  if (!hrLeaveSchema.available) return new Map();

  const completionPredicate = buildHrLeaveCompletionPredicate(
    hrLeaveSchema.columnNames,
    "request",
  );

  const result = await env.DB.prepare(
    `
      SELECT
        request.employee_id AS employeeId,
        request.start_at AS startAt,
        COALESCE(request.effective_end_at, request.end_at) AS endAt
      FROM hr_leave_requests AS request
      INNER JOIN hr_leave_types AS leaveType
        ON leaveType.id = request.leave_type_id
      WHERE ${completionPredicate}
        AND leaveType.unit = 'hour'
        AND request.start_at < ?
        AND COALESCE(request.effective_end_at, request.end_at) > ?
    `,
  )
    .bind(to, from)
    .all<{
      employeeId: string;
      startAt: string;
      endAt: string;
    }>();

  const intervalsByEmployee = new Map<
    string,
    ApprovedPermissionInterval[]
  >();
  for (const row of result.results || []) {
    const employeeId = String(row.employeeId || "");
    if (!employeeId) continue;
    const intervals = intervalsByEmployee.get(employeeId) || [];
    intervals.push({
      startAt: String(row.startAt),
      endAt: String(row.endAt),
    });
    intervalsByEmployee.set(employeeId, intervals);
  }
  return intervalsByEmployee;
}

async function loadAttendanceForEmployees(
  env: Env,
  employeeIds: string[],
  from: string,
  to: string,
) {
  const byEmployee = new Map<string, any[]>();

  for (
    let offset = 0;
    offset < employeeIds.length;
    offset += MAX_BINDINGS_PER_QUERY
  ) {
    const ids = employeeIds.slice(offset, offset + MAX_BINDINGS_PER_QUERY);
    const placeholders = ids.map(() => "?").join(",");
    const result = await env.DB.prepare(
      `SELECT employee_id AS employeeId,type,timestamp FROM attendance WHERE employee_id IN (${placeholders}) AND timestamp>=? AND timestamp<? ORDER BY employee_id,timestamp ASC`,
    )
      .bind(...ids, from, to)
      .all<any>();

    for (const row of result.results || []) {
      const id = String(row.employeeId || "");
      if (!id) continue;

      const rows = byEmployee.get(id) || [];
      rows.push(row);
      byEmployee.set(id, rows);
    }
  }

  return byEmployee;
}

function maxRotationDaysOn(employees: any[]) {
  return Math.max(
    1,
    ...employees.map((employee) =>
      String(employee.scheduleType || "").toUpperCase() === "ROTATION"
        ? Math.max(1, Math.floor(Number(employee.rotationDaysOn ?? 4)))
        : 1,
    ),
  );
}

export async function runAutomaticAttendance(
  env: Env,
  now: Date = new Date(),
  writeAttendance: typeof insertAutomaticAttendance = insertAutomaticAttendance,
) {
  const tz = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );

  const current = now;
  const currentDay = dateKeyLocal(current, tz);
  const employeesResult = await loadActiveAutomaticEmployees(env);
  const employees = (employeesResult.results || []) as any[];

  if (!employees.length) {
    return { ok: true, timezone: tz, processed: 0, created: [] };
  }

  const employeeIds = employees.map((employee) => String(employee.id));
  const rotationDaysOn = maxRotationDaysOn(employees);
  const fromDay = new Date(
    Date.parse(`${currentDay}T00:00:00Z`) - rotationDaysOn * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const toDay = new Date(Date.parse(`${currentDay}T00:00:00Z`) + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const from = new Date(`${fromDay}T00:00:00Z`).toISOString();
  const to = new Date(`${toDay}T00:00:00Z`).toISOString();
  const hrLeaveSchemaPromise = loadHrLeaveSchema(env);
  const activeRequestIds = await loadActiveRequests(
    env,
    currentDay,
    from,
    to,
    hrLeaveSchemaPromise,
  );
  const [
    attendanceByEmployee,
    permissionIntervalsByEmployee,
    hourlyLeaveIntervalsByEmployee,
  ] = await Promise.all([
    loadAttendanceForEmployees(env, employeeIds, from, to),
    loadActivePermissionIntervals(env, from, to),
    loadActiveHourlyLeaveIntervals(env, from, to, hrLeaveSchemaPromise),
  ]);

  const results: any[] = [];

  for (const employee of employees) {
    if (activeRequestIds.has(String(employee.id))) continue;

    const shifts = operationalShifts(employee, current, tz);
    const rows = attendanceByEmployee.get(String(employee.id)) || [];

    for (let shiftIndex = 0; shiftIndex < shifts.length; shiftIndex += 1) {
      const shift = shifts[shiftIndex];
      if (!shift.isWorkDay) continue;

      const permissionAdjustment = calculatePermissionShiftAdjustment(
        shift.start,
        shift.end,
        [
          ...(permissionIntervalsByEmployee.get(String(employee.id)) || []),
          ...(hourlyLeaveIntervalsByEmployee.get(String(employee.id)) || []),
        ],
      );
      if (permissionAdjustment.fullyCovered) continue;
      const effectiveShiftStart =
        permissionAdjustment.effectiveStart || shift.start;
      const effectiveShiftEnd =
        permissionAdjustment.effectiveEnd || shift.end;
      // A rotation is one continuous scheduled block across its active days.
      // A permission interval may shorten a daily view of that block, but it
      // must not make VIP automatic checkout close the rotation early.
      const isRotationSchedule =
        String(employee.scheduleType || "").trim().toUpperCase() === "ROTATION";
      const automaticCheckoutEnd = isRotationSchedule
        ? shift.end
        : effectiveShiftEnd;

      const shiftRows = attendanceRowsForShift(rows, shift);

      let hasShiftIn = shiftRows.some((row: any) => row.type === "check-in");
      const hasShiftOut = shiftRows.some((row: any) => row.type === "check-out");

      if (
        (employee.autoCheckIn || employee.isVip) &&
        current >= effectiveShiftStart &&
        !hasShiftIn
      ) {
        const record = await writeAttendance(
          env,
          employee,
          "check-in",
          effectiveShiftStart.toISOString(),
          "التلقائي",
          "تحضير تلقائي حسب بداية المناوبة للموظف VIP/التلقائي",
        );

        if (record) {
          shiftRows.push({ type: record.type, timestamp: record.timestamp });
          results.push(record);
        }
      }

      const latestShiftIn = [...shiftRows]
        .filter(
          (row) =>
            row.type === "check-in" &&
            Date.parse(String(row.timestamp)) <= shift.end.getTime(),
        )
        .sort(
          (a, b) =>
            Date.parse(String(b.timestamp)) - Date.parse(String(a.timestamp)),
        )[0];

      if (
        (employee.autoCheckOut || employee.isVip) &&
        !hasShiftOut &&
        latestShiftIn &&
        current >= automaticCheckoutEnd
      ) {
        const record = await writeAttendance(
          env,
          employee,
          "check-out",
          automaticCheckoutEnd.toISOString(),
          "التلقائي",
          "انصراف تلقائي حسب نهاية المناوبة للموظف VIP/التلقائي",
        );

        if (record) {
          results.push(record);
        } else if (shiftIndex < shifts.length - 1) {
          // Do not open the next shift while its predecessor still lacks the
          // boundary checkout. The next scheduler tick can retry this write.
          break;
        }
      }
    }
  }

  return {
    ok: true,
    timezone: tz,
    processed: employees.length,
    created: results,
  };
}
