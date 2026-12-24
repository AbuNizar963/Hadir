/**
 * Write-through mirror from the legacy attendance command to the append-only
 * raw event ledger.
 *
 * The mirror is deliberately best-effort: production databases that have not
 * received migration 0029 yet must keep accepting attendance. When the table is
 * missing, the failure is logged and the legacy insert still succeeds. This is
 * the bridge that lets the enterprise engine replay the same history later.
 */
import { ingestTimeEvent } from "./repository";
import type { EventSource } from "./types";

export function mapLegacySource(hint: string, internal: boolean): EventSource {
  const value = String(hint || "").toLowerCase();
  if (value.includes("vip")) return "VIP";
  if (value.includes("auto") || value.includes("scheduled")) return "AUTO";
  if (value.includes("manager") || value.includes("admin") || value.includes("central")) return "ADMIN";
  if (value.includes("mobile") || value.includes("flutter") || value.includes("android")) return "MOBILE";
  return internal ? "ADMIN" : "WEB";
}

export async function mirrorLegacyAttendanceEvent(
  db: D1Database,
  input: {
    id: string;
    employeeId: string;
    type: "check-in" | "check-out";
    timestamp: string;
    timezone: string;
    sourceHint: string;
    internal: boolean;
    deviceId: string;
    ip: string;
    qrCode: string;
    reconciliation?: boolean;
    scheduleAssignmentId?: string | null;
    scheduleAssignmentResolved?: boolean;
  },
): Promise<boolean> {
  try {
    const result = await ingestTimeEvent(db, {
      eventId: `legacy:${input.id}`,
      employeeId: input.employeeId,
      type: input.type === "check-in" ? "CHECK_IN" : "CHECK_OUT",
      occurredAt: input.timestamp,
      serverReceivedAt: new Date().toISOString(),
      timezone: input.timezone,
      source: mapLegacySource(input.sourceHint, input.internal),
      provenance: {
        deviceId: input.deviceId,
        ip: input.ip,
        requestId: input.id,
        ruleId: input.reconciliation
          ? "legacy-attendance-reconciliation"
          : "legacy-attendance-write-through",
        ruleVersion: "1.0.0",
        note: input.reconciliation
          ? `reconciled from legacy attendance; original receipt time unavailable; ${input.qrCode}`
          : input.qrCode,
      },
      idempotencyKey: `legacy-attendance:${input.id}`,
      scheduleAssignmentId: input.scheduleAssignmentId,
    }, {
      scheduleAssignmentResolved: input.scheduleAssignmentResolved,
    });
    return !("ok" in result && result.ok === false);
  } catch (error) {
    console.warn(
      "enterprise attendance mirror skipped",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
