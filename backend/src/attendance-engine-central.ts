import {
  handleEmployeeAttendance as executeCanonicalAttendance,
  refreshCanonicalStatus,
} from "./attendance-engine-commands";
import { refreshProfessionalAttendanceFact } from "./professional-attendance-fact-builder";
import { appendCorrection, ingestTimeEvent } from "./enterprise/repository";
import {
  buildActivityReport,
  buildDayStatus,
  buildHoursReportForRange,
  buildShiftReport,
  evaluateRange,
  type EmployeeEvaluation,
} from "./enterprise/service";
import { dayKey } from "./enterprise/time";
import type { IngestEventInput, RawTimeEvent } from "./enterprise/types";

type Env = { DB: D1Database };

export type CentralEventResult = {
  inserted: boolean;
  event: RawTimeEvent;
};

export type CentralCalculationRequest = {
  from: string;
  to: string;
  employeeIds?: string[];
  persist?: boolean;
  reason?: string;
  asOf?: Date;
};

export async function listCentralAttendanceForEmployee(
  env: Env,
  employeeId: string,
  limit = 1000,
) {
  const rows = await env.DB
    .prepare(
      "SELECT type,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC LIMIT ?",
    )
    .bind(employeeId, limit)
    .all();
  return rows.results || [];
}

export async function listCentralAttendanceForManagement(
  env: Env,
  limit = 5000,
) {
  const rows = await env.DB
    .prepare(
      "SELECT employee_id AS employeeId,job_number AS jobNumber,employee_name AS employeeName,type,timestamp FROM attendance ORDER BY timestamp DESC LIMIT ?",
    )
    .bind(limit)
    .all();
  return rows.results || [];
}

/**
 * Read-only projection used by analytics consumers. The legacy attendance
 * ledger remains available for compatibility, while derived metrics come from
 * the same persisted facts used by professional reports.
 */
export async function listCentralAttendanceFactsForEmployee(
  env: Env,
  employeeId: string,
  fromDay?: string,
  toDay?: string,
  limit = 5000,
) {
  try {
    const rows = await env.DB.prepare(
      `SELECT attendance_day AS attendanceDay,employee_id AS employeeId,status,
        check_in_at AS checkInAt,check_out_at AS checkOutAt,
        expected_minutes AS expectedMinutes,worked_minutes AS workedMinutes,
        late_minutes AS lateMinutes,early_leave_minutes AS earlyLeaveMinutes,
        overtime_minutes AS overtimeMinutes,timezone,exception_code AS exceptionCode
       FROM attendance_reporting_facts
       WHERE employee_id=? AND attendance_day>=COALESCE(?,attendance_day)
         AND attendance_day<=COALESCE(?,attendance_day)
       ORDER BY attendance_day DESC LIMIT ?`,
    )
      .bind(employeeId, fromDay || null, toDay || null, limit)
      .all();
    return rows.results || [];
  } catch (error) {
    console.error("central attendance facts unavailable", { employeeId, error });
    return [];
  }
}

export async function listCentralAttendanceFactsForManagement(
  env: Env,
  fromDay?: string,
  toDay?: string,
  limit = 20000,
) {
  try {
    const rows = await env.DB.prepare(
      `SELECT attendance_day AS attendanceDay,employee_id AS employeeId,
        employee_name AS employeeName,job_number AS jobNumber,status,
        check_in_at AS checkInAt,check_out_at AS checkOutAt,
        expected_minutes AS expectedMinutes,worked_minutes AS workedMinutes,
        late_minutes AS lateMinutes,early_leave_minutes AS earlyLeaveMinutes,
        overtime_minutes AS overtimeMinutes,timezone,exception_code AS exceptionCode
       FROM attendance_reporting_facts
       WHERE attendance_day>=COALESCE(?,attendance_day)
         AND attendance_day<=COALESCE(?,attendance_day)
       ORDER BY attendance_day DESC,employee_name ASC LIMIT ?`,
    )
      .bind(fromDay || null, toDay || null, limit)
      .all();
    return rows.results || [];
  } catch (error) {
    console.error("central management attendance facts unavailable", { error });
    return [];
  }
}

/**
 * Single application-level gateway for attendance mutations.
 *
 * HTTP employee attendance, VIP/automatic attendance and administrative
 * attendance all enter this module. Only the canonical attendance engine is
 * allowed to persist the attendance row.
 */
function executeCentralAttendance(
  req: Request,
  env: Env,
  actor: any,
  origin: string,
  trustedTimestamp?: string,
  internal = false,
) {
  return executeCanonicalAttendance(
    req,
    env,
    actor,
    origin,
    trustedTimestamp,
    internal,
  );
}

export async function handleAttendanceThroughCentralEngine(
  req: Request,
  env: Env,
  actor: any,
  origin: string,
) {
  // Public HTTP attendance never receives a trusted timestamp. Trusted event
  // times are available only to internal application flows below.
  return executeCentralAttendance(req, env, actor, origin, undefined, false);
}

/**
 * Internal write helper used by automatic/VIP and administrative flows.
 * The internal trust boundary is private to this module; callers cannot
 * supply the internal flag through an HTTP request or client-controlled data.
 */
export async function submitAttendanceThroughCentralEngine(
  env: Env,
  employeeId: string,
  type: "check-in" | "check-out",
  deviceId: string,
  reason = "",
  timestamp?: string,
) {
  const employee = await env.DB.prepare(
    "SELECT id,location_id AS locationId FROM employees WHERE id=? AND status='active' LIMIT 1",
  )
    .bind(employeeId)
    .first<any>();
  if (!employee) return { response: null, error: "الموظف غير موجود أو موقوف" };

  const location =
    (await env.DB.prepare("SELECT id,lat,lng FROM locations WHERE id=? LIMIT 1")
      .bind(employee.locationId || "main")
      .first<any>()) ||
    (await env.DB.prepare(
      "SELECT id,lat,lng FROM locations ORDER BY name LIMIT 1",
    ).first<any>());
  if (!location) return { response: null, error: "لا يوجد موقع عمل محفوظ" };

  const request = new Request("https://hadir.local/api/attendance", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-id": deviceId,
      "x-attendance-source": reason || "central-engine",
    },
    body: JSON.stringify({
      type,
      lat: Number(location.lat),
      lng: Number(location.lng),
      qrCode: "CENTRAL_ENGINE",
      deviceId,
      ...(timestamp ? { timestamp } : {}),
    }),
  });

  const response = await executeCentralAttendance(
    request,
    env,
    { id: employeeId, role: "staff", name: "المحرك المركزي" },
    "*",
    timestamp,
    true,
  );
  return { response, error: null };
}

/**
 * Canonical ingress for every enterprise event type.
 * Legacy check-in/check-out requests keep their compatibility path above;
 * Enterprise events use this boundary for validation, idempotency, provenance
 * and derived-state refresh without forcing break/adjustment events into the
 * legacy attendance-row schema.
 */
export async function ingestAttendanceEventThroughCentralEngine(
  env: Env,
  input: IngestEventInput,
): Promise<CentralEventResult | { error: string; code?: string }> {
  const result = await ingestTimeEvent(env.DB, input);
  if ("ok" in result && result.ok === false)
    return { error: result.error, code: result.code };

  const event = result.event;
  const actor = {
    id: event.employeeId,
    role: "staff",
    name: "المحرك المركزي",
  };

  try {
    await refreshCanonicalStatus(env, actor, new Date(event.occurredAt));
    await refreshProfessionalAttendanceFact(
      env,
      dayKey(event.occurredAt, event.timezone),
      actor,
      event.employeeId,
    );
  } catch (error) {
    // Event persistence remains successful; derived projections are rebuilt by
    // the calculation/recompute path when a projection schema is unavailable.
    console.error("central attendance derived-state refresh failed", error);
  }

  return { inserted: result.inserted, event };
}

/** All Enterprise recalculation requests enter through this central facade. */
export function calculateAttendanceThroughCentralEngine(
  env: Env,
  request: CentralCalculationRequest,
): Promise<EmployeeEvaluation[]> {
  return evaluateRange(env, request.from, request.to, {
    employeeIds: request.employeeIds,
    persist: request.persist,
    reason: request.reason,
    asOf: request.asOf,
  });
}

export function buildCentralDayStatus(
  env: Env,
  day: string,
  options: { employeeIds?: string[]; asOf?: Date } = {},
) {
  return buildDayStatus(env, day, options);
}

export function buildCentralActivityReport(
  env: Env,
  day: string,
  employeeId?: string,
  employeeIds?: string[],
) {
  return buildActivityReport(env, day, employeeId, employeeIds);
}

export function buildCentralShiftReport(
  env: Env,
  employeeId: string,
  fromDay: string,
  toDay: string,
) {
  return buildShiftReport(env, employeeId, fromDay, toDay);
}

export function buildCentralHoursReport(
  env: Env,
  fromDay: string,
  toDay: string,
  employeeIds?: string[],
) {
  return buildHoursReportForRange(env, fromDay, toDay, employeeIds);
}

/** Corrections are append-only and refresh the same derived-state contract. */
export async function correctAttendanceThroughCentralEngine(
  env: Env,
  input: Parameters<typeof appendCorrection>[1],
) {
  const result = await appendCorrection(env.DB, input);
  if ("ok" in result && result.ok === false) return result;
  try {
    const event = await env.DB
      .prepare(
        "SELECT employee_id,occurred_at,timezone FROM raw_time_events WHERE event_id=? LIMIT 1",
      )
      .bind(input.eventId)
      .first<{ employee_id: string; occurred_at: string; timezone: string }>();
    if (event) {
      const actor = {
        id: event.employee_id,
        role: "staff",
        name: "المحرك المركزي",
      };
      await refreshCanonicalStatus(env, actor, new Date(event.occurred_at));
      await refreshProfessionalAttendanceFact(
        env,
        dayKey(event.occurred_at, event.timezone),
        actor,
        event.employee_id,
      );
    }
  } catch (error) {
    console.error("central attendance correction refresh failed", error);
  }
  return result;
}
