import { mirrorLegacyAttendanceEvent } from "./enterprise/mirror";
import { resolveTimeZoneAt } from "./enterprise/repository";
import { systemTimeZone } from "./enterprise/service";

type Env = { DB: D1Database; APP_TIMEZONE?: string };

type LegacyAttendanceRow = {
  id: string;
  employeeId: string;
  type: "check-in" | "check-out";
  timestamp: string;
  deviceId: string | null;
  ip: string | null;
  auditReason: string | null;
};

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
              a.device_id AS deviceId,a.ip,
              (SELECT au.reason FROM audit au
               WHERE au.employee_id=a.employee_id
                 AND au.action=a.type
                 AND au.timestamp=a.timestamp
                 AND au.device_id=a.device_id
                 AND au.result='success'
               ORDER BY au.timestamp DESC LIMIT 1) AS auditReason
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
  let mirrored = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const timezone = await resolveTimeZoneAt(
        env.DB,
        row.timestamp,
        fallbackTimezone,
      );
      const deviceId = String(row.deviceId || "unknown");
      const sourceHint = String(row.auditReason || deviceId);
      const internal = Boolean(row.auditReason);
      const ok = await mirrorLegacyAttendanceEvent(env.DB, {
        id: row.id,
        employeeId: row.employeeId,
        type: row.type,
        timestamp: row.timestamp,
        timezone: timezone.timezone,
        sourceHint,
        internal,
        deviceId,
        ip: String(row.ip || "unknown"),
        reconciliation: true,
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
