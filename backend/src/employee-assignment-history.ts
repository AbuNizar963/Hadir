import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";

export type LifecycleTransferChanges = Record<
  string,
  { from: unknown; to: unknown }
>;

export type LifecycleWriteMetadata = {
  effectiveDate: string;
  createdAt: string;
};

type LifecycleActor = {
  id: string;
  name?: string | null;
  username?: string | null;
};

const uid = () => crypto.randomUUID();

export function normalizeEmployeeSpecialties(values: unknown[]): string[] {
  const seen = new Set<string>();

  return values
    .map((value) => String(value ?? "").normalize("NFC").trim())
    .filter((value) => {
      const key = value.replace(/\\s+/g, " ").toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export async function getLifecycleWriteMetadata(
  db: D1Database,
  fallbackTimezone = DEFAULT_SYSTEM_TIME_ZONE,
): Promise<LifecycleWriteMetadata> {
  const lifecycleTable = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
    )
    .first<{ name: string }>();
  const triggers = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
    )
    .all<{ name: string }>();
  const triggerNames = new Set((triggers.results || []).map((row) => row.name));

  if (
    !lifecycleTable ||
    !triggerNames.has("employee_lifecycle_immutable_update") ||
    !triggerNames.has("employee_lifecycle_immutable_delete")
  ) {
    throw new Error("Employee lifecycle history is not ready for writes.");
  }

  const now = new Date();
  const timezone = await getConfiguredSystemTimeZone(db, fallbackTimezone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value || "00";

  return {
    effectiveDate: `${part("year")}-${part("month")}-${part("day")}`,
    createdAt: now.toISOString(),
  };
}

export function buildEmployeeTransferHistoryStatements(
  db: D1Database,
  actor: LifecycleActor,
  employeeId: string,
  transferChanges: LifecycleTransferChanges,
  reason: string,
  metadata: LifecycleWriteMetadata,
  source: string,
  extraData: Record<string, unknown> = {},
): D1PreparedStatement[] {
  const eventData = {
    transferChanges,
    source,
    ...extraData,
  };
  const auditDetail = {
    effectiveDate: metadata.effectiveDate,
    reason,
    transferChanges,
    source,
    ...extraData,
  };

  return [
    db
      .prepare(
        "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .bind(
        uid(),
        employeeId,
        "TRANSFER",
        metadata.effectiveDate,
        JSON.stringify(eventData),
        reason,
        actor.id,
        metadata.createdAt,
      ),
    db
      .prepare(
        "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        uid(),
        actor.id,
        actor.name || actor.username || "مدير النظام",
        "employee:lifecycle:transfer",
        employeeId,
        JSON.stringify(auditDetail),
        metadata.createdAt,
      ),
  ];
}
