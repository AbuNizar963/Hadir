import { mirrorLegacyAttendanceEvent } from "./enterprise/mirror";
import {
  listScheduleAssignmentsForEmployees,
  listTimeZoneHistory,
} from "./enterprise/repository";
import { resolveScheduleAssignment } from "./enterprise/schedules";
import { dayKey } from "./enterprise/time";
import { systemTimeZone } from "./enterprise/service";

type Env = { DB: D1Database; APP_TIMEZONE?: string };

type LegacyAttendanceRow = {
  id: string;
  employeeId: string;
  type: "check-in" | "check-out";
  timestamp: string;
  deviceId: string | null;
  ip: string | null;
  qrCode: string | null;
};

function resolveTimeZoneFromHistory(
  history: Awaited<ReturnType<typeof listTimeZoneHistory>>,
  instant: string,
  fallback: string,
) {
  let match: (typeof history)[number] | undefined;
  for (const change of history) {
    if (
      change.effectiveFrom <= instant &&
      (!change.effectiveTo || change.effectiveTo > instant) &&
      (!match || change.effectiveFrom > match.effectiveFrom)
    ) {
      match = change;
    }
  }
  return match?.timezone || fallback;
}

/**
 * Repairs write-through mirror gaps without rewriting legacy attendance.
 * The raw-event idempotency key makes repeated scheduled runs safe.
 */
export async function reconcileLegacyAttendanceEvents(
  env: Env,
  options: { now?: Date; limit?: number } = {},
): Promise<{ scanned: number; mirrored: number; failed: number; unavailable?: boolean }> {
  const now = options.now || new Date();
  const limit = Math.max(1, Math.min(500, Math.floor(options.limit || 250)));
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60_000).toISOString();

  let rows: LegacyAttendanceRow[];
  try {
    const result = await env.DB.prepare(
      `SELECT a.id,a.employee_id AS employeeId,a.type,a.timestamp,
              a.device_id AS deviceId,a.ip,a.qr_code AS qrCode
       FROM attendance a
       WHERE a.timestamp>=?
         AND a.type IN ('check-in','check-out')
         AND NOT EXISTS (
           SELECT 1 FROM raw_time_events e WHERE e.event_id='legacy:' || a.id
         )
       ORDER BY a.timestamp ASC,a.id ASC
       LIMIT ?`,
    ).bind(cutoff, limit).all<LegacyAttendanceRow>();
    rows = result.results || [];
  } catch (error) {
    console.warn(
      "[attendance-mirror-reconciliation] unavailable",
      error instanceof Error ? error.message : String(error),
    );
    return { scanned: 0, mirrored: 0, failed: 0, unavailable: true };
  }

  if (!rows.length) return { scanned: 0, mirrored: 0, failed: 0 };

  const fallbackTimezone = await systemTimeZone(env);
  let timezoneHistory: Awaited<ReturnType<typeof listTimeZoneHistory>>;
  try {
    // Load effective-dated timezone history once per batch instead of issuing
    // one D1 lookup for every legacy attendance row.
    timezoneHistory = await listTimeZoneHistory(env.DB);
  } catch (error) {
    console.warn(
      "[attendance-mirror-reconciliation] timezone history unavailable",
      error instanceof Error ? error.message : String(error),
    );
    return { scanned: rows.length, mirrored: 0, failed: rows.length, unavailable: true };
  }

  let scheduleAssignments: Awaited<ReturnType<typeof listScheduleAssignmentsForEmployees>>;
  try {
    // Resolve each employee's effective schedule from one bounded batch read,
    // rather than repeating the same assignment query for every attendance row.
    scheduleAssignments = await listScheduleAssignmentsForEmployees(
      env.DB,
      [...new Set(rows.map((row) => row.employeeId))],
    );
  } catch (error) {
    console.warn(
      "[attendance-mirror-reconciliation] schedule assignments unavailable",
      error instanceof Error ? error.message : String(error),
    );
    return { scanned: rows.length, mirrored: 0, failed: rows.length, unavailable: true };
  }

  let mirrored = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const timezone = resolveTimeZoneFromHistory(
        timezoneHistory,
        row.timestamp,
        fallbackTimezone,
      );
      const scheduleAssignmentId =
        resolveScheduleAssignment(
          scheduleAssignments[row.employeeId] || [],
          dayKey(row.timestamp, timezone),
        ).assignment?.id || null;
      const deviceId = String(row.deviceId || "unknown");
      const qrCode = String(row.qrCode || "");
      const sourceHint = `${deviceId} ${qrCode}`;
      const internal = /AUTO_VIP|AUTO_DIRECT|ADMIN_DIRECT|CENTRAL_ENGINE/i.test(sourceHint);
      const ok = await mirrorLegacyAttendanceEvent(env.DB, {
        id: row.id,
        employeeId: row.employeeId,
        type: row.type,
        timestamp: row.timestamp,
        timezone,
        sourceHint,
        internal,
        deviceId,
        ip: String(row.ip || "unknown"),
        qrCode,
        reconciliation: true,
        scheduleAssignmentId,
        scheduleAssignmentResolved: true,
      });
      if (ok) mirrored += 1;
      else failed += 1;
    } catch (error) {
      failed += 1;
      console.error(
        "[attendance-mirror-reconciliation] event failed",
        row.id,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return { scanned: rows.length, mirrored, failed };
}
