import {
  handleEmployeeAttendance as executeCanonicalAttendance,
  refreshCanonicalStatus,
} from "./attendance-engine-commands";
import {
  materializeDay,
} from "./professional-attendance-fact-builder";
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
import { resolveEmployeeAttendanceLocation } from "./attendance-location";
import { safeErrorSummary } from "./diagnostics";
import type {
  EventProvenance,
  IngestEventInput,
  RawTimeEvent,
} from "./enterprise/types";

type Env = { DB: D1Database };

export type CentralEventResult = {
  inserted: boolean;
  event: RawTimeEvent;
};

const ATTENDANCE_REBUILD_MAX_ATTEMPTS = 8;
const ATTENDANCE_REBUILD_LEASE_MS = 10 * 60 * 1000;
const ATTENDANCE_REBUILD_MAX_BACKOFF_MS = 60 * 60 * 1000;

type RebuildActor = { id: string; name: string; role: string };

export type RawTimeEventRow = {
  event_id: string;
  employee_id: string;
  event_type: RawTimeEvent["type"];
  occurred_at: string;
  server_received_at: string;
  timezone: string;
  source: RawTimeEvent["source"];
  idempotency_key: string;
  schedule_assignment_id: string | null;
  policy_version: string;
  engine_version: string;
  sequence: number;
  created_at: string;
};

export const RAW_TIME_EVENT_SELECT = `
  SELECT event_id,employee_id,event_type,occurred_at,server_received_at,
         timezone,source,idempotency_key,schedule_assignment_id,
         policy_version,engine_version,sequence,created_at
  FROM raw_time_events
  WHERE event_id=?
  LIMIT 1
`;

export function rawTimeEventFromRow(
  row: RawTimeEventRow,
  provenance: EventProvenance = {},
): RawTimeEvent {
  return {
    eventId: row.event_id,
    employeeId: row.employee_id,
    type: row.event_type,
    occurredAt: row.occurred_at,
    serverReceivedAt: row.server_received_at,
    timezone: row.timezone,
    source: row.source,
    provenance,
    idempotencyKey: row.idempotency_key,
    scheduleAssignmentId: row.schedule_assignment_id,
    policyVersion: row.policy_version,
    engineVersion: row.engine_version,
    sequence: Number(row.sequence || 0),
    createdAt: row.created_at,
  };
}

type RebuildRow = {
  id: string;
  event_id: string;
  employee_id: string;
  attendance_day: string;
  reason: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  provenance_json: string;
  attempts: number;
  status: string;
  claimed_at: string | null;
};

function actorFromProvenance(
  employeeId: string,
  provenance: EventProvenance | undefined,
): RebuildActor {
  return {
    id: String(provenance?.actorId || employeeId),
    name: String(provenance?.actorName || provenance?.actorId || employeeId),
    role: String(provenance?.actorRole || "staff"),
  };
}

async function enqueueDerivativeRebuild(
  env: Env,
  input: {
    eventId: string;
    employeeId: string;
    attendanceDay: string;
    reason: string;
    actor?: RebuildActor;
    provenance?: EventProvenance;
    error?: unknown;
  },
) {
  const now = new Date().toISOString();
  const errorText = input.error ? safeErrorSummary(input.error) : null;
  try {
    await env.DB.prepare(
      `INSERT INTO attendance_derivative_rebuild_queue
       (id,dedupe_key,event_id,employee_id,attendance_day,reason,actor_id,actor_name,actor_role,provenance_json,status,attempts,available_at,last_error,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,'PENDING',0,?,?,?,?)
       ON CONFLICT(dedupe_key) DO UPDATE SET
         status=CASE
           WHEN attendance_derivative_rebuild_queue.status IN ('SUCCEEDED','RUNNING') THEN attendance_derivative_rebuild_queue.status
           WHEN attendance_derivative_rebuild_queue.status='FAILED'
             AND (attendance_derivative_rebuild_queue.attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS}
               OR attendance_derivative_rebuild_queue.available_at>excluded.available_at) THEN 'FAILED'
           ELSE 'PENDING'
         END,
         available_at=CASE
           WHEN attendance_derivative_rebuild_queue.status IN ('SUCCEEDED','RUNNING')
             OR (attendance_derivative_rebuild_queue.status='FAILED'
               AND (attendance_derivative_rebuild_queue.attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS}
                 OR attendance_derivative_rebuild_queue.available_at>excluded.available_at))
           THEN attendance_derivative_rebuild_queue.available_at
           ELSE excluded.available_at
         END,
         last_error=CASE
           WHEN attendance_derivative_rebuild_queue.status IN ('SUCCEEDED','RUNNING')
             OR (attendance_derivative_rebuild_queue.status='FAILED'
               AND (attendance_derivative_rebuild_queue.attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS}
                 OR attendance_derivative_rebuild_queue.available_at>excluded.available_at))
           THEN attendance_derivative_rebuild_queue.last_error
           ELSE excluded.last_error
         END,
         updated_at=excluded.updated_at`,
    )
      .bind(
        crypto.randomUUID(),
        `event:${input.eventId}:${input.attendanceDay}`,
        input.eventId,
        input.employeeId,
        input.attendanceDay,
        input.reason,
        input.actor?.id || null,
        input.actor?.name || null,
        input.actor?.role || null,
        JSON.stringify(input.provenance || {}),
        now,
        errorText,
        now,
        now,
      )
      .run();
  } catch (queueError) {
    console.error("attendance derivative rebuild enqueue failed", {
      eventId: input.eventId,
      employeeId: input.employeeId,
      attendanceDay: input.attendanceDay,
      error: queueError,
    });
  }
}

async function refreshCentralDerivatives(
  env: Env,
  event: RawTimeEvent,
  actor: RebuildActor,
) {
  await refreshCanonicalStatus(env, actor, new Date(event.occurredAt));
  await materializeDay(
    env,
    dayKey(event.occurredAt, event.timezone),
    actor,
    event.employeeId,
  );
}

export async function enqueueMissingAttendanceFactRebuilds(
  env: Env,
  limit = 50,
) {
  const requestedLimit = Number.isFinite(limit) ? Math.floor(limit) : 50;
  const boundedLimit = Math.max(1, Math.min(200, requestedLimit));
  const missing = await env.DB.prepare(
    `SELECT d.attendance_day AS attendanceDay,d.employee_id AS employeeId
     FROM daily_attendance_status d
     INNER JOIN employees e ON e.id=d.employee_id
     LEFT JOIN attendance_reporting_facts f
       ON f.attendance_day=d.attendance_day AND f.employee_id=d.employee_id
     WHERE f.employee_id IS NULL
       AND d.attendance_day >= COALESCE((SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1),'0000-01-01')
       AND d.status NOT IN ('REST','OFF')
     ORDER BY d.attendance_day ASC,d.employee_id ASC
     LIMIT ?`,
  )
    .bind(boundedLimit)
    .all<{ attendanceDay: string; employeeId: string }>();
  const rows = missing.results || [];
  if (!rows.length) return { scanned: 0, queued: 0 };

  const now = new Date().toISOString();
  const statements = rows.flatMap((row) => {
    const attendanceDay = String(row.attendanceDay || "");
    const employeeId = String(row.employeeId || "");
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(attendanceDay) || !employeeId)
      return [];
    const key = `missing-fact:${employeeId}:${attendanceDay}`;
    return [
      env.DB.prepare(
        `INSERT INTO attendance_derivative_rebuild_queue
         (id,dedupe_key,event_id,employee_id,attendance_day,reason,actor_id,actor_name,actor_role,provenance_json,status,attempts,available_at,claimed_at,completed_at,last_error,created_at,updated_at)
         VALUES(?,?,?,?,?,'missing-reporting-fact',NULL,NULL,NULL,'{}','PENDING',0,?,NULL,NULL,NULL,?,?)
         ON CONFLICT(dedupe_key) DO UPDATE SET
           status=CASE
             WHEN attendance_derivative_rebuild_queue.status='RUNNING' THEN 'RUNNING'
             WHEN attendance_derivative_rebuild_queue.status='FAILED'
               AND (attendance_derivative_rebuild_queue.attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS}
                 OR attendance_derivative_rebuild_queue.available_at>excluded.available_at) THEN 'FAILED'
             ELSE 'PENDING'
           END,
           available_at=CASE
             WHEN attendance_derivative_rebuild_queue.status='RUNNING'
               OR (attendance_derivative_rebuild_queue.status='FAILED'
                 AND (attendance_derivative_rebuild_queue.attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS}
                   OR attendance_derivative_rebuild_queue.available_at>excluded.available_at))
             THEN attendance_derivative_rebuild_queue.available_at
             ELSE excluded.available_at
           END,
           updated_at=excluded.updated_at`,
      ).bind(
        crypto.randomUUID(),
        key,
        `fact:${employeeId}:${attendanceDay}`,
        employeeId,
        attendanceDay,
        now,
        now,
        now,
      ),
    ];
  });
  if (!statements.length) return { scanned: rows.length, queued: 0 };

  let queued = 0;
  // Keep each D1 batch comfortably below provider statement-count limits.
  for (let offset = 0; offset < statements.length; offset += 50) {
    const results = await env.DB.batch(statements.slice(offset, offset + 50));
    queued += results.reduce(
      (total, result) => total + Number(result.meta?.changes || 0),
      0,
    );
  }
  return { scanned: rows.length, queued };
}

export async function processAttendanceDerivativeRebuildQueue(
  env: Env,
  limit = 10,
) {
  const requestedLimit = Number.isFinite(limit) ? Math.floor(limit) : 10;
  const boundedLimit = Math.max(1, Math.min(requestedLimit, 50));
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let deadLettered = 0;
  let reclaimed = 0;

  for (let index = 0; index < boundedLimit; index += 1) {
    const now = new Date();
    const nowIso = now.toISOString();
    const staleBefore = new Date(now.getTime() - ATTENDANCE_REBUILD_LEASE_MS).toISOString();
    const eligible = "id=? AND ((status IN ('PENDING','FAILED') AND attempts<? AND available_at<=?) OR (status='RUNNING' AND (claimed_at IS NULL OR claimed_at<=?)))";
    const row = await env.DB.prepare(
      `SELECT id,event_id,employee_id,attendance_day,reason,actor_id,actor_name,actor_role,
              provenance_json,attempts,status,claimed_at
       FROM attendance_derivative_rebuild_queue
       WHERE (status IN ('PENDING','FAILED') AND attempts<? AND available_at<=?)
         OR (status='RUNNING' AND (claimed_at IS NULL OR claimed_at<=?))
       ORDER BY created_at ASC LIMIT 1`,
    )
      .bind(ATTENDANCE_REBUILD_MAX_ATTEMPTS, nowIso, staleBefore)
      .first<RebuildRow>();
    if (!row) break;

    if (Number(row.attempts || 0) >= ATTENDANCE_REBUILD_MAX_ATTEMPTS) {
      const exhausted = await env.DB.prepare(
        `UPDATE attendance_derivative_rebuild_queue
         SET status='FAILED', claimed_at=NULL, available_at=?,
             last_error=CASE WHEN last_error IS NULL OR last_error='' THEN 'ATTENDANCE_REBUILD_ATTEMPTS_EXHAUSTED' ELSE last_error END,
             updated_at=?
         WHERE ${eligible}`,
      )
        .bind(nowIso, nowIso, row.id, ATTENDANCE_REBUILD_MAX_ATTEMPTS, nowIso, staleBefore)
        .run();
      if (Number(exhausted.meta?.changes || 0) === 1) deadLettered += 1;
      continue;
    }

    const claimedAt = new Date().toISOString();
    const claim = await env.DB.prepare(
      `UPDATE attendance_derivative_rebuild_queue
       SET status='RUNNING', attempts=attempts+1, claimed_at=?, updated_at=?
       WHERE ${eligible}`,
    )
      .bind(claimedAt, claimedAt, row.id, ATTENDANCE_REBUILD_MAX_ATTEMPTS, nowIso, staleBefore)
      .run();
    if (Number(claim.meta?.changes || 0) !== 1) continue;
    if (row.status === 'RUNNING') reclaimed += 1;
    processed += 1;
    const attempts = Number(row.attempts || 0) + 1;

    try {
      if (row.reason === "missing-reporting-fact") {
        const actor: RebuildActor = {
          id: row.employee_id,
          name: "attendance-fact-recovery",
          role: "staff",
        };
        await materializeDay(env, row.attendance_day, actor, row.employee_id);
        const fact = await env.DB.prepare(
          "SELECT 1 AS present FROM attendance_reporting_facts WHERE attendance_day=? AND employee_id=? LIMIT 1",
        )
          .bind(row.attendance_day, row.employee_id)
          .first<{ present: number }>();
        if (!fact) throw new Error("ATTENDANCE_FACT_NOT_MATERIALIZED");
      } else {
        const eventRow = await env.DB.prepare(RAW_TIME_EVENT_SELECT)
          .bind(row.event_id)
          .first<RawTimeEventRow>();
        if (!eventRow) throw new Error("RAW_EVENT_NOT_FOUND");
        const provenance = JSON.parse(row.provenance_json || "{}") as EventProvenance;
        const actor: RebuildActor = {
          id: row.actor_id || eventRow.employee_id,
          name: row.actor_name || row.actor_id || eventRow.employee_id,
          role: row.actor_role || "staff",
        };
        await refreshCentralDerivatives(
          env,
          rawTimeEventFromRow(eventRow, provenance),
          actor,
        );
      }
      const completedAt = new Date().toISOString();
      const completion = await env.DB.prepare(
        `UPDATE attendance_derivative_rebuild_queue
         SET status='SUCCEEDED',completed_at=?,last_error=NULL,claimed_at=NULL,updated_at=?
         WHERE id=? AND status='RUNNING' AND claimed_at=?`,
      )
        .bind(completedAt, completedAt, row.id, claimedAt)
        .run();
      if (Number(completion.meta?.changes || 0) === 1) succeeded += 1;
    } catch (error) {
      const terminal = attempts >= ATTENDANCE_REBUILD_MAX_ATTEMPTS;
      const baseDelayMs = Math.min(
        ATTENDANCE_REBUILD_MAX_BACKOFF_MS,
        60_000 * 2 ** Math.max(0, attempts - 1),
      );
      const jitterLimitMs = Math.min(60_000, Math.floor(baseDelayMs * 0.2));
      const jitterMs = Math.floor(Math.random() * (jitterLimitMs + 1));
      const failedAt = new Date().toISOString();
      const availableAt = terminal
        ? failedAt
        : new Date(Date.now() + baseDelayMs + jitterMs).toISOString();
      const errorSummary = safeErrorSummary(error);
      const lastError = terminal
        ? `ATTENDANCE_REBUILD_ATTEMPTS_EXHAUSTED: ${errorSummary}`
        : errorSummary;
      const failure = await env.DB.prepare(
        `UPDATE attendance_derivative_rebuild_queue
         SET status='FAILED',attempts=?,available_at=?,last_error=?,claimed_at=NULL,updated_at=?
         WHERE id=? AND status='RUNNING' AND claimed_at=?`,
      )
        .bind(attempts, availableAt, lastError, failedAt, row.id, claimedAt)
        .run();
      if (Number(failure.meta?.changes || 0) === 1) {
        if (terminal) deadLettered += 1;
        else failed += 1;
      }
    }
  }
  return { processed, succeeded, failed, deadLettered, reclaimed };
}

export async function getAttendanceDerivativeRebuildStatus(
  env: Env,
  now = new Date(),
) {
  try {
    const staleBefore = new Date(now.getTime() - ATTENDANCE_REBUILD_LEASE_MS).toISOString();
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='RUNNING' OR (status IN ('PENDING','FAILED') AND attempts<${ATTENDANCE_REBUILD_MAX_ATTEMPTS}) THEN 1 ELSE 0 END) AS outstanding,
        SUM(CASE WHEN status='FAILED' AND attempts<${ATTENDANCE_REBUILD_MAX_ATTEMPTS} THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status='RUNNING' THEN 1 ELSE 0 END) AS running,
        SUM(CASE WHEN status='RUNNING' AND (claimed_at IS NULL OR claimed_at<=?) THEN 1 ELSE 0 END) AS staleRunning,
        SUM(CASE WHEN status IN ('PENDING','FAILED') AND attempts>=${ATTENDANCE_REBUILD_MAX_ATTEMPTS} THEN 1 ELSE 0 END) AS deadLettered,
        MIN(CASE WHEN status='RUNNING' OR (status IN ('PENDING','FAILED') AND attempts<${ATTENDANCE_REBUILD_MAX_ATTEMPTS})
          THEN created_at END) AS oldestOutstandingAt,
        MIN(CASE WHEN status='RUNNING' THEN claimed_at END) AS oldestRunningAt,
        MAX(updated_at) AS lastUpdated
       FROM attendance_derivative_rebuild_queue`,
    )
      .bind(staleBefore)
      .first<any>();
    const oldestOutstandingAt = row?.oldestOutstandingAt || null;
    const oldestTime = oldestOutstandingAt ? Date.parse(String(oldestOutstandingAt)) : NaN;
    return {
      available: true,
      total: Number(row?.total || 0),
      outstanding: Number(row?.outstanding || 0),
      failed: Number(row?.failed || 0),
      running: Number(row?.running || 0),
      staleRunning: Number(row?.staleRunning || 0),
      deadLettered: Number(row?.deadLettered || 0),
      oldestOutstandingAt,
      oldestOutstandingAgeMs: Number.isFinite(oldestTime)
        ? Math.max(0, now.getTime() - oldestTime)
        : 0,
      oldestRunningAt: row?.oldestRunningAt || null,
      lastUpdated: row?.lastUpdated || null,
    };
  } catch {
    return {
      available: false,
      total: 0,
      outstanding: 0,
      failed: 0,
      running: 0,
      staleRunning: 0,
      deadLettered: 0,
      oldestOutstandingAt: null,
      oldestOutstandingAgeMs: 0,
      oldestRunningAt: null,
      lastUpdated: null,
    };
  }
}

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

  const availableLocations = await env.DB.prepare(
    "SELECT id,lat,lng FROM locations ORDER BY name",
  ).all<any>();
  const location = resolveEmployeeAttendanceLocation(
    employee.locationId,
    availableLocations.results || [],
  );
  if (!location)
    return {
      response: null,
      error:
        "لم يتم تعيين موقع عمل صالح لهذا الموظف؛ يرجى تحديد موقعه من إعدادات الموظفين",
    };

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
  if ("error" in result)
    return { error: result.error, code: result.code };

  const event = result.event;
  const actor = actorFromProvenance(event.employeeId, event.provenance);

  try {
    await refreshCentralDerivatives(env, event, actor);
  } catch (error) {
    await enqueueDerivativeRebuild(env, {
      eventId: event.eventId,
      employeeId: event.employeeId,
      attendanceDay: dayKey(event.occurredAt, event.timezone),
      reason: "event-ingest-derived-refresh",
      actor,
      provenance: event.provenance,
      error,
    });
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
  let rawEvent: RawTimeEventRow | null = null;
  try {
    rawEvent = await env.DB.prepare(RAW_TIME_EVENT_SELECT)
      .bind(input.eventId)
      .first<RawTimeEventRow>();
    if (rawEvent) {
      const actor: RebuildActor = {
        id: input.actorId,
        role: input.actorRole || "staff",
        name: input.actorName,
      };
      await refreshCentralDerivatives(
        env,
        rawTimeEventFromRow(rawEvent),
        actor,
      );
    }
  } catch (error) {
    const event = rawEvent ?? await env.DB.prepare(
      "SELECT employee_id,occurred_at,timezone FROM raw_time_events WHERE event_id=? LIMIT 1",
    )
      .bind(input.eventId)
      .first<{ employee_id: string; occurred_at: string; timezone: string }>();
    if (event) {
      await enqueueDerivativeRebuild(env, {
        eventId: input.eventId,
        employeeId: event.employee_id,
        attendanceDay: dayKey(event.occurred_at, event.timezone),
        reason: "correction-derived-refresh",
        actor: {
          id: input.actorId,
          name: input.actorName,
          role: input.actorRole || "staff",
        },
        error,
      });
    }
    console.error("central attendance correction refresh failed", error);
  }
  return result;
}
