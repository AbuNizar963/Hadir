/**
 * D1 persistence for the enterprise attendance engine.
 *
 * Tables are additive: legacy `attendance` rows remain untouched and are not
 * deleted. `raw_time_events` is append-only; corrections live in their own
 * table; evaluations are versioned, never overwritten.
 */
import {
  DEFAULT_POLICY_VERSION,
  ENGINE_VERSION,
  EVENT_SOURCES,
  EVENT_TYPES,
  type EvaluationDiff,
  type EvaluationMinutes,
  type EvaluationRecord,
  type IngestEventInput,
  type RawTimeEvent,
  type ScheduleAssignment,
  type ShiftEvaluation,
  type TimeZoneChange,
  type EventCorrection,
} from "./types";
import { dayKey, isDateKey, isValidTimeZone } from "./time";
import { normalizeScheduleForAssignment, resolveScheduleAssignment, validateSchedule, validateScheduleAssignment } from "./schedules";

export type ValidationFailure = { ok: false; code: string; error: string };
export type ValidationSuccess<T> = { ok: true; value: T };
export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

function fail(code: string, error: string): ValidationFailure {
  return { ok: false, code, error };
}

export function validateEventInput(
  input: IngestEventInput,
  now = new Date(),
): ValidationResult<RawTimeEvent> {
  if (!String(input.employeeId || "").trim())
    return fail("EMPLOYEE_REQUIRED", "معرف الموظف مطلوب");
  if (!EVENT_TYPES.includes(input.type))
    return fail("EVENT_TYPE_INVALID", "نوع الحدث غير صالح");
  if (!EVENT_SOURCES.includes(input.source))
    return fail("EVENT_SOURCE_INVALID", "مصدر الحدث غير صالح");
  const occurredText = String(input.occurredAt || "").trim();
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(occurredText))
    return fail("OCCURRED_AT_OFFSET_REQUIRED", "يجب إرسال وقت الحدث كتوقيت مطلق مع Z أو فرق زمني صريح");
  const occurred = new Date(occurredText);
  if (!Number.isFinite(occurred.getTime()))
    return fail("OCCURRED_AT_INVALID", "وقت وقوع الحدث غير صالح");
  const received = new Date(
    String(input.serverReceivedAt || now.toISOString()),
  );
  if (!Number.isFinite(received.getTime()))
    return fail("RECEIVED_AT_INVALID", "وقت استلام الحدث غير صالح");
  if (
    occurred.getTime() > now.getTime() + 5 * 60_000 &&
    input.source !== "ADMIN" &&
    input.source !== "IMPORT"
  ) {
    return fail("EVENT_IN_FUTURE", "لا يمكن تسجيل حدث في المستقبل");
  }
  if (occurred.getTime() < Date.UTC(2000, 0, 1))
    return fail("EVENT_TOO_OLD", "وقت الحدث قديم جدًا");
  const key = String(input.idempotencyKey || "").trim();
  if (key.length < 8 || key.length > 200)
    return fail(
      "IDEMPOTENCY_KEY_INVALID",
      "مفتاح منع التكرار مطلوب (8-200 حرف)",
    );
  const timezone = input.timezone || "UTC";
  if (!isValidTimeZone(timezone))
    return fail("TIMEZONE_INVALID", "المنطقة الزمنية غير صالحة");
  const sequence = Number(input.sequence || 0);
  if (!Number.isInteger(sequence) || sequence < 0)
    return fail("SEQUENCE_INVALID", "تسلسل الحدث غير صالح");
  const event: RawTimeEvent = {
    eventId: input.eventId || crypto.randomUUID(),
    employeeId: String(input.employeeId).trim(),
    type: input.type,
    occurredAt: occurred.toISOString(),
    serverReceivedAt: received.toISOString(),
    timezone,
    source: input.source,
    provenance: input.provenance || {},
    idempotencyKey: key,
    scheduleAssignmentId: input.scheduleAssignmentId ?? null,
    policyVersion: input.policyVersion || DEFAULT_POLICY_VERSION,
    engineVersion: ENGINE_VERSION,
    sequence,
    createdAt: input.createdAt || now.toISOString(),
  };
  return { ok: true, value: event };
}

export type EventRow = {
  event_id: string;
  employee_id: string;
  event_type: RawTimeEvent["type"];
  occurred_at: string;
  server_received_at: string;
  timezone: string;
  source: RawTimeEvent["source"];
  provenance_json: string;
  idempotency_key: string;
  schedule_assignment_id: string | null;
  policy_version: string;
  engine_version: string;
  sequence: number;
  created_at: string;
};

export function rowToEvent(row: EventRow): RawTimeEvent {
  let provenance: RawTimeEvent["provenance"];
  try {
    provenance = JSON.parse(row.provenance_json || "{}");
  } catch {
    provenance = {};
  }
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

export async function ingestTimeEvent(
  db: D1Database,
  input: IngestEventInput,
  options: { scheduleAssignmentResolved?: boolean } = {},
): Promise<{ inserted: boolean; event: RawTimeEvent } | ValidationFailure> {
  const validated = validateEventInput(input);
  if (validated.ok === false) return validated;
  const event = validated.value;
  if (!options.scheduleAssignmentResolved && !event.scheduleAssignmentId) {
    const eventDay = dayKey(event.occurredAt, event.timezone);
    const assignments = await listScheduleAssignments(db, event.employeeId);
    event.scheduleAssignmentId =
      resolveScheduleAssignment(assignments, eventDay).assignment?.id || null;
  }
  const result = await db
    .prepare(
      "INSERT OR IGNORE INTO raw_time_events(event_id,employee_id,event_type,occurred_at,server_received_at,timezone,source,provenance_json,idempotency_key,schedule_assignment_id,policy_version,engine_version,sequence,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      event.eventId,
      event.employeeId,
      event.type,
      event.occurredAt,
      event.serverReceivedAt,
      event.timezone,
      event.source,
      JSON.stringify(event.provenance),
      event.idempotencyKey,
      event.scheduleAssignmentId,
      event.policyVersion,
      event.engineVersion,
      event.sequence,
      event.createdAt,
    )
    .run();
  if (Number(result.meta?.changes || 0) > 0) return { inserted: true, event };
  const existing = await db
    .prepare(
      "SELECT * FROM raw_time_events WHERE employee_id=? AND idempotency_key=? LIMIT 1",
    )
    .bind(event.employeeId, event.idempotencyKey)
    .first<EventRow>();
  if (!existing) return fail("EVENT_INSERT_FAILED", "تعذر حفظ الحدث");
  return { inserted: false, event: rowToEvent(existing) };
}

// Cloudflare D1 permits at most 100 bound parameters in one query.
const MAX_D1_BOUND_PARAMETERS = 100;
// listTimeEvents and listCorrections each reserve four parameters for date bounds.
const DEFAULT_EMPLOYEE_ID_CHUNK_SIZE = MAX_D1_BOUND_PARAMETERS - 4;

function employeeIdGroups(
  employeeIds?: string[],
  chunkSize = DEFAULT_EMPLOYEE_ID_CHUNK_SIZE,
): (string[] | undefined)[] {
  if (employeeIds === undefined) return [undefined];
  if (employeeIds.length === 0) return [];
  const groups: string[][] = [];
  for (let index = 0; index < employeeIds.length; index += chunkSize) {
    groups.push(employeeIds.slice(index, index + chunkSize));
  }
  return groups;
}

// Keep batched D1 reads bounded so large employee scopes do not fan out
// hundreds of simultaneous queries against the same database binding.
const MAX_CONCURRENT_D1_READS = 4;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let failed = false;
  let firstError: unknown;
  const workerCount = Math.min(
    items.length,
    Math.max(1, Math.floor(concurrency)),
  );

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!failed) {
        const index = nextIndex++;
        if (index >= items.length) return;

        try {
          results[index] = await mapper(items[index], index);
        } catch (error) {
          if (!failed) {
            failed = true;
            firstError = error;
          }
          return;
        }
      }
    }),
  );

  if (failed) throw firstError;
  return results;
}

export async function listTimeEvents(
  db: D1Database,
  options: {
    employeeId?: string;
    employeeIds?: string[];
    from: string;
    to: string;
  },
): Promise<RawTimeEvent[]> {
  const groups = options.employeeId
    ? [[options.employeeId]]
    : employeeIdGroups(options.employeeIds);
  const results = await mapWithConcurrency(
    groups,
    MAX_CONCURRENT_D1_READS,
    async (employeeIds) => {
      const params: unknown[] = [
        options.from,
        options.to,
        options.from,
        options.to,
      ];
      let sql =
        "SELECT e.* FROM raw_time_events e WHERE ((e.occurred_at>=? AND e.occurred_at<?) OR EXISTS (SELECT 1 FROM event_corrections c WHERE c.event_id=e.event_id AND c.action='AMEND' AND json_extract(c.replacement_json,'$.occurredAt')>=? AND json_extract(c.replacement_json,'$.occurredAt')<?))";
      if (options.employeeId) {
        sql += " AND employee_id=?";
        params.push(options.employeeId);
      } else if (employeeIds) {
        sql += ` AND employee_id IN (${employeeIds.map(() => "?").join(",")})`;
        params.push(...employeeIds);
      }
      sql += " ORDER BY occurred_at ASC, sequence ASC, event_id ASC";
      const rows = await db
        .prepare(sql)
        .bind(...params)
        .all<EventRow>();
      return (rows.results || []).map(rowToEvent);
    });
  return results
    .flat()
    .sort(
      (a, b) =>
        a.occurredAt.localeCompare(b.occurredAt) ||
        a.sequence - b.sequence ||
        a.eventId.localeCompare(b.eventId),
    );
}

type CorrectionRow = {
  correction_id: string;
  event_id: string;
  action: EventCorrection["action"];
  reason: string;
  actor_id: string;
  actor_name: string;
  created_at: string;
  replacement_json: string | null;
};

export function rowToCorrection(row: CorrectionRow): EventCorrection {
  let replacement: EventCorrection["replacement"];
  try {
    replacement = row.replacement_json
      ? JSON.parse(row.replacement_json)
      : null;
  } catch {
    replacement = null;
  }
  return {
    correctionId: row.correction_id,
    eventId: row.event_id,
    action: row.action,
    reason: row.reason,
    actorId: row.actor_id,
    actorName: row.actor_name,
    createdAt: row.created_at,
    replacement,
  };
}

export async function listCorrections(
  db: D1Database,
  options: {
    employeeId?: string;
    employeeIds?: string[];
    from: string;
    to: string;
  },
): Promise<EventCorrection[]> {
  const groups = options.employeeId
    ? [[options.employeeId]]
    : employeeIdGroups(options.employeeIds);
  const results = await mapWithConcurrency(
    groups,
    MAX_CONCURRENT_D1_READS,
    async (employeeIds) => {
      const params: unknown[] = [
        options.from,
        options.to,
        options.from,
        options.to,
      ];
      let sql =
        "SELECT c.* FROM event_corrections c JOIN raw_time_events e ON e.event_id=c.event_id WHERE ((e.occurred_at>=? AND e.occurred_at<?) OR EXISTS (SELECT 1 FROM event_corrections candidate WHERE candidate.event_id=e.event_id AND candidate.action='AMEND' AND json_extract(candidate.replacement_json,'$.occurredAt')>=? AND json_extract(candidate.replacement_json,'$.occurredAt')<?))";
      if (options.employeeId) {
        sql += " AND e.employee_id=?";
        params.push(options.employeeId);
      } else if (employeeIds) {
        sql += ` AND e.employee_id IN (${employeeIds.map(() => "?").join(",")})`;
        params.push(...employeeIds);
      }
      sql += " ORDER BY c.created_at ASC";
      const rows = await db
        .prepare(sql)
        .bind(...params)
        .all<CorrectionRow>();
      return (rows.results || []).map(rowToCorrection);
    });
  return results.flat().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function appendCorrection(
  db: D1Database,
  input: {
    correctionId?: string;
    eventId: string;
    action: EventCorrection["action"];
    reason: string;
    actorId: string;
    actorName: string;
    actorRole?: string;
    replacement?: EventCorrection["replacement"];
    createdAt?: string;
  },
): Promise<{ correction: EventCorrection } | ValidationFailure> {
  const reason = String(input.reason || "").trim();
  if (reason.length < 3)
    return fail("CORRECTION_REASON_REQUIRED", "سبب التصحيح مطلوب");
  if (!["VOID", "AMEND"].includes(input.action))
    return fail("CORRECTION_ACTION_INVALID", "نوع التصحيح غير صالح");
  const event = await db
    .prepare("SELECT event_id FROM raw_time_events WHERE event_id=? LIMIT 1")
    .bind(input.eventId)
    .first<{ event_id: string }>();
  if (!event) return fail("EVENT_NOT_FOUND", "الحدث غير موجود");
  if (input.action === "AMEND" && input.replacement?.occurredAt) {
    const parsed = new Date(input.replacement.occurredAt);
    if (!Number.isFinite(parsed.getTime()))
      return fail("REPLACEMENT_INVALID", "وقت التصحيح غير صالح");
    input.replacement = {
      ...input.replacement,
      occurredAt: parsed.toISOString(),
    };
  }
  const correction: EventCorrection = {
    correctionId: input.correctionId || crypto.randomUUID(),
    eventId: input.eventId,
    action: input.action,
    reason,
    actorId: input.actorId,
    actorName: input.actorName,
    createdAt: input.createdAt || new Date().toISOString(),
    replacement: input.replacement || null,
  };
  await db
    .prepare(
      "INSERT INTO event_corrections(correction_id,event_id,action,reason,actor_id,actor_name,created_at,replacement_json) VALUES(?,?,?,?,?,?,?,?)",
    )
    .bind(
      correction.correctionId,
      correction.eventId,
      correction.action,
      correction.reason,
      correction.actorId,
      correction.actorName,
      correction.createdAt,
      correction.replacement ? JSON.stringify(correction.replacement) : null,
    )
    .run();
  return { correction };
}

type ScheduleRow = {
  id: string;
  employee_id: string;
  effective_from: string;
  effective_to: string | null;
  schedule_json: string;
  policy_version: string;
  created_at: string;
  created_by: string;
  reason: string;
  supersedes_id: string | null;
};

export function rowToSchedule(row: ScheduleRow): ScheduleAssignment {
  return {
    id: row.id,
    employeeId: row.employee_id,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    schedule: JSON.parse(row.schedule_json),
    policyVersion: row.policy_version,
    createdAt: row.created_at,
    createdBy: row.created_by,
    reason: row.reason,
    supersedesId: row.supersedes_id,
  };
}

export async function listScheduleAssignments(
  db: D1Database,
  employeeId: string,
): Promise<ScheduleAssignment[]> {
  const rows = await db
    .prepare(
      "SELECT * FROM schedule_assignments WHERE employee_id=? ORDER BY effective_from ASC",
    )
    .bind(employeeId)
    .all<ScheduleRow>();
  return (rows.results || []).map(rowToSchedule);
}

export async function listScheduleAssignmentsForEmployees(
  db: D1Database,
  employeeIds: string[],
): Promise<Record<string, ScheduleAssignment[]>> {
  const grouped: Record<string, ScheduleAssignment[]> = {};
  const uniqueIds = [
    ...new Set(employeeIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];

  for (
    let offset = 0;
    offset < uniqueIds.length;
    offset += MAX_D1_BOUND_PARAMETERS
  ) {
    const batch = uniqueIds.slice(
      offset,
      offset + MAX_D1_BOUND_PARAMETERS,
    );
    if (!batch.length) continue;

    const placeholders = batch.map(() => "?").join(",");
    const rows = await db
      .prepare(
        `SELECT * FROM schedule_assignments
          WHERE employee_id IN (${placeholders})
          ORDER BY employee_id ASC,effective_from ASC`,
      )
      .bind(...batch)
      .all<ScheduleRow>();

    for (const row of rows.results || []) {
      (grouped[row.employee_id] ||= []).push(rowToSchedule(row));
    }
  }

  return grouped;
}

type EnterpriseAuditInput = {
  actorId: string;
  actorName: string;
  action: string;
  subject: string;
  detail: string;
  timestamp?: string;
};

export async function createScheduleAssignment(
  db: D1Database,
  input: Omit<ScheduleAssignment, "createdAt"> & {
    createdAt?: string;
    audit?: EnterpriseAuditInput;
  },
): Promise<{ assignment: ScheduleAssignment } | ValidationFailure> {
  const { audit, ...scheduleInput } = input;
  const existing = await listScheduleAssignments(db, scheduleInput.employeeId);
  const assignment: ScheduleAssignment = {
    ...scheduleInput,
    schedule: normalizeScheduleForAssignment(scheduleInput.schedule),
    effectiveTo: input.effectiveTo || null,
    createdAt: input.createdAt || new Date().toISOString(),
    reason: String(input.reason || "").trim(),
  };
  const issues = validateScheduleAssignment(assignment, existing);
  const blocking = issues.filter((issue) => issue.severity === "ERROR");
  if (blocking.length) return fail(blocking[0].code, blocking[0].message);
  if (!assignment.reason)
    return fail("SCHEDULE_REASON_REQUIRED", "سبب إسناد الجدول مطلوب");
  try {
    const statements = [
      db
        .prepare(
          "INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          assignment.id,
          assignment.employeeId,
          assignment.effectiveFrom,
          assignment.effectiveTo,
          JSON.stringify(assignment.schedule),
          assignment.policyVersion,
          assignment.createdAt,
          assignment.createdBy,
          assignment.reason,
          assignment.supersedesId || null,
        ),
    ];
    if (audit) statements.push(enterpriseAuditStatement(db, audit));
    await db.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/SCHEDULE_OVERLAP/.test(message)) {
      return fail("SCHEDULE_OVERLAP", "يتعارض الإسناد مع جدول ساري آخر");
    }
    return fail("SCHEDULE_INSERT_FAILED", "تعذر حفظ إسناد الجدول");
  }
  return { assignment };
}

type TimeZoneRow = {
  id: string;
  timezone: string;
  effective_from: string;
  effective_to: string | null;
  reason: string;
  changed_by: string;
  created_at: string;
};

export async function listTimeZoneHistory(
  db: D1Database,
): Promise<TimeZoneChange[]> {
  const rows = await db
    .prepare("SELECT * FROM timezone_history ORDER BY effective_from ASC")
    .all<TimeZoneRow>();
  return (rows.results || []).map((row) => ({
    id: row.id,
    timezone: row.timezone,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    reason: row.reason,
    changedBy: row.changed_by,
    createdAt: row.created_at,
  }));
}

export async function resolveTimeZoneAt(
  db: D1Database,
  instant: string,
  fallback: string,
): Promise<{ timezone: string; changeId: string | null }> {
  const row = await db
    .prepare(
      "SELECT id,timezone FROM timezone_history WHERE effective_from<=? AND (effective_to IS NULL OR effective_to>?) ORDER BY effective_from DESC LIMIT 1",
    )
    .bind(instant, instant)
    .first<{ id: string; timezone: string }>();
  return row
    ? { timezone: row.timezone, changeId: row.id }
    : { timezone: fallback, changeId: null };
}

export async function appendTimeZoneChange(
  db: D1Database,
  input: Omit<TimeZoneChange, "createdAt" | "id"> & {
    id?: string;
    createdAt?: string;
    audit?: EnterpriseAuditInput;
  },
): Promise<{ change: TimeZoneChange } | ValidationFailure> {
  const { audit, ...changeInput } = input;
  if (!isValidTimeZone(changeInput.timezone))
    return fail("TIMEZONE_INVALID", "المنطقة الزمنية غير صالحة");
  const effectiveFrom = new Date(changeInput.effectiveFrom);
  if (!Number.isFinite(effectiveFrom.getTime()))
    return fail("TIMEZONE_EFFECTIVE_INVALID", "تاريخ سريان المنطقة غير صالح");
  if (!String(changeInput.reason || "").trim())
    return fail("TIMEZONE_REASON_REQUIRED", "سبب تغيير المنطقة الزمنية مطلوب");
  const change: TimeZoneChange = {
    id: changeInput.id || crypto.randomUUID(),
    timezone: changeInput.timezone,
    effectiveFrom: effectiveFrom.toISOString(),
    effectiveTo: changeInput.effectiveTo || null,
    reason: String(changeInput.reason).trim(),
    changedBy: changeInput.changedBy,
    createdAt: changeInput.createdAt || new Date().toISOString(),
  };
  const previousSetting = await db
    .prepare("SELECT value FROM settings WHERE key='timezone' LIMIT 1")
    .first<{ value: string }>();
  let previousTimezone = "Asia/Damascus";
  if (previousSetting?.value) {
    let candidate: unknown = previousSetting.value;
    try {
      candidate = JSON.parse(previousSetting.value);
    } catch {
      // Older settings may store the IANA timezone as an unquoted string.
    }
    if (isValidTimeZone(candidate)) previousTimezone = candidate;
    else if (isValidTimeZone(previousSetting.value))
      previousTimezone = previousSetting.value;
  }
  const serializedTimezone = JSON.stringify(change.timezone);
  const previousHistory = await db
    .prepare(
      "SELECT id,timezone,effective_from AS effectiveFrom,effective_to AS effectiveTo FROM timezone_history WHERE effective_from<=? AND (effective_to IS NULL OR effective_to>?) ORDER BY effective_from DESC LIMIT 1",
    )
    .bind(change.effectiveFrom, change.effectiveFrom)
    .first<{ id: string; timezone: string; effectiveFrom: string; effectiveTo: string | null }>();
  const statements: D1PreparedStatement[] = [];
  if (!previousHistory && change.effectiveFrom > "2000-01-01T00:00:00.000Z") {
    // Preserve the prior configured zone for events before the first
    // effective-dated change instead of falling back to the new current value.
    statements.push(
      db
        .prepare(
          "INSERT INTO timezone_history(id,timezone,effective_from,effective_to,reason,changed_by,created_at) VALUES(?,?,?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          previousTimezone,
          "2000-01-01T00:00:00.000Z",
          change.effectiveFrom,
          "تهيئة سجل المنطقة الزمنية من الإعداد السابق",
          change.changedBy,
          change.createdAt,
        ),
    );
  }
  statements.push(
    db
      .prepare(
        "INSERT INTO timezone_history(id,timezone,effective_from,effective_to,reason,changed_by,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        change.id,
        change.timezone,
        change.effectiveFrom,
        change.effectiveTo,
        change.reason,
        change.changedBy,
        change.createdAt,
      ),
  );
  if (audit) {
    if (
      change.effectiveFrom <= change.createdAt &&
      previousSetting?.value !== serializedTimezone
    ) {
      statements.push(
        db
          .prepare(
            "INSERT INTO settings_audit_log(id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at) VALUES(?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            "timezone",
            previousSetting?.value ?? null,
            serializedTimezone,
            audit.actorId,
            "owner",
            change.reason,
            0,
            change.createdAt,
          ),
        db
          .prepare(
            "INSERT INTO settings(key,value) VALUES('timezone',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          )
          .bind(serializedTimezone),
      );
    }
    statements.push(enterpriseAuditStatement(db, audit));
  }
  try {
    await db.batch(statements);
  } catch {
    return fail("TIMEZONE_INSERT_FAILED", "تعذر حفظ سجل المنطقة الزمنية");
  }
  return { change };
}

function minutesDelta(
  before: ShiftEvaluation | null,
  after: ShiftEvaluation,
): Partial<Record<keyof EvaluationMinutes, number>> {
  if (!before) return {};
  const delta: Partial<Record<keyof EvaluationMinutes, number>> = {};
  for (const key of Object.keys(after.minutes) as (keyof EvaluationMinutes)[]) {
    const value = after.minutes[key] - before.minutes[key];
    if (value !== 0) delta[key] = value;
  }
  return delta;
}

export async function saveEvaluation(
  db: D1Database,
  evaluation: ShiftEvaluation,
  attendanceDay: string,
  reason: string,
): Promise<EvaluationRecord> {
  const previous = await db
    .prepare(
      "SELECT * FROM attendance_evaluations WHERE shift_id=? ORDER BY version DESC LIMIT 1",
    )
    .bind(evaluation.shiftId)
    .first<any>();
  const previousResult: ShiftEvaluation | null = previous
    ? JSON.parse(previous.result_json)
    : null;
  const version = previous ? Number(previous.version) + 1 : 1;
  const diff: EvaluationDiff | null = previousResult
    ? {
        previousEvaluationId: previous.id,
        changed: Object.keys(minutesDelta(previousResult, evaluation)),
        minutesDelta: minutesDelta(previousResult, evaluation),
        statusBefore: previousResult.status,
        statusAfter: evaluation.status,
      }
    : null;
  const record: EvaluationRecord = {
    id: crypto.randomUUID(),
    employeeId: evaluation.employeeId,
    shiftId: evaluation.shiftId,
    attendanceDay,
    version,
    supersedesId: previous?.id || null,
    reason: reason || (previous ? "إعادة حساب" : "إنشاء تقييم"),
    result: evaluation,
    computedAt: new Date().toISOString(),
    asOf: evaluation.evaluatedAsOf,
    engineVersion: evaluation.engineVersion,
    policyVersion: evaluation.policyVersion,
    timezone: evaluation.timezone,
    inputsHash: evaluation.provenance.inputsHash,
    diff,
  };
  await db
    .prepare(
      "INSERT INTO attendance_evaluations(id,employee_id,shift_id,attendance_day,version,supersedes_id,reason,result_json,computed_at,as_of,engine_version,policy_version,timezone,inputs_hash,diff_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      record.id,
      record.employeeId,
      record.shiftId,
      record.attendanceDay,
      record.version,
      record.supersedesId,
      record.reason,
      JSON.stringify(record.result),
      record.computedAt,
      record.asOf,
      record.engineVersion,
      record.policyVersion,
      record.timezone,
      record.inputsHash,
      record.diff ? JSON.stringify(record.diff) : null,
    )
    .run();
  return record;
}

export async function listEvaluations(
  db: D1Database,
  options: {
    employeeId?: string;
    employeeIds?: string[];
    fromDay: string;
    toDay: string;
  },
): Promise<EvaluationRecord[]> {
  const groups = options.employeeId
    ? [[options.employeeId]]
    : employeeIdGroups(options.employeeIds);
  const resultGroups = await mapWithConcurrency(
    groups,
    MAX_CONCURRENT_D1_READS,
    async (employeeIds) => {
      const params: unknown[] = [options.fromDay, options.toDay];
      let sql =
        "SELECT * FROM attendance_evaluations WHERE attendance_day>=? AND attendance_day<=?";
      if (options.employeeId) {
        sql += " AND employee_id=?";
        params.push(options.employeeId);
      } else if (employeeIds) {
        sql += ` AND employee_id IN (${employeeIds.map(() => "?").join(",")})`;
        params.push(...employeeIds);
      }
      sql += " ORDER BY attendance_day ASC, shift_id ASC, version DESC";
      const rows = await db
        .prepare(sql)
        .bind(...params)
        .all<any>();
      return rows.results || [];
    });
  const allRows = resultGroups
    .flat()
    .sort(
      (a, b) =>
        String(a.attendance_day).localeCompare(String(b.attendance_day)) ||
        String(a.shift_id).localeCompare(String(b.shift_id)) ||
        Number(b.version) - Number(a.version),
    );
  const latest = new Map<string, EvaluationRecord>();
  for (const row of allRows) {
    if (latest.has(row.shift_id)) continue;
    latest.set(row.shift_id, {
      id: row.id,
      employeeId: row.employee_id,
      shiftId: row.shift_id,
      attendanceDay: row.attendance_day,
      version: Number(row.version),
      supersedesId: row.supersedes_id,
      reason: row.reason,
      result: JSON.parse(row.result_json),
      computedAt: row.computed_at,
      asOf: row.as_of,
      engineVersion: row.engine_version,
      policyVersion: row.policy_version,
      timezone: row.timezone,
      inputsHash: row.inputs_hash,
      diff: row.diff_json ? JSON.parse(row.diff_json) : null,
    });
  }
  return [...latest.values()].sort(
    (a, b) =>
      a.attendanceDay.localeCompare(b.attendanceDay) ||
      a.shiftId.localeCompare(b.shiftId),
  );
}

export async function logEnterpriseAudit(
  db: D1Database,
  input: EnterpriseAuditInput,
): Promise<void> {
  await enterpriseAuditStatement(db, input).run();
}

function enterpriseAuditStatement(
  db: D1Database,
  input: EnterpriseAuditInput,
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
    )
    .bind(
      crypto.randomUUID(),
      input.actorId,
      input.actorName,
      input.action,
      input.subject,
      input.detail,
      input.timestamp || new Date().toISOString(),
    );
}

export const EMPLOYEE_LIFECYCLE_EVENT_TYPES = [
  "HIRE",
  "START",
  "SUSPEND",
  "RESUME",
  "LEAVE",
  "RETURN",
  "TRANSFER",
  "TERMINATE",
  "REHIRE",
] as const;

export type EmployeeLifecycleEventType = (typeof EMPLOYEE_LIFECYCLE_EVENT_TYPES)[number];

export type EmployeeLifecycleEvent = {
  id: string;
  employeeId: string;
  eventType: EmployeeLifecycleEventType;
  effectiveDate: string;
  data: Record<string, unknown>;
  reason: string;
  createdBy: string;
  createdAt: string;
};

export async function appendEmployeeLifecycleEvent(
  db: D1Database,
  input: {
    employeeId: string;
    eventType: EmployeeLifecycleEventType;
    effectiveDate: string;
    data?: Record<string, unknown>;
    reason: string;
    createdBy: string;
    createdAt?: string;
    syncStatusAsOf?: string;
    fallbackStatus?: EmployeeRecord["status"];
    audit?: {
      actorId: string;
      actorName: string;
      action: string;
      subject: string;
      detail: string;
      timestamp?: string;
    };
  },
): Promise<ValidationResult<EmployeeLifecycleEvent>> {
  if (!String(input.employeeId || "").trim())
    return fail("EMPLOYEE_REQUIRED", "معرف الموظف مطلوب");
  if (!EMPLOYEE_LIFECYCLE_EVENT_TYPES.includes(input.eventType))
    return fail("LIFECYCLE_EVENT_INVALID", "نوع حدث دورة الموظف غير صالح");
  if (!isDateKey(input.effectiveDate))
    return fail("EFFECTIVE_DATE_INVALID", "تاريخ سريان الحدث غير صالح");
  const reason = String(input.reason || "").trim();
  if (!reason || reason.length > 1000)
    return fail("LIFECYCLE_REASON_REQUIRED", "سبب الحدث مطلوب وبحد أقصى 1000 حرف");
  if (!String(input.createdBy || "").trim())
    return fail("ACTOR_REQUIRED", "منفذ الحدث مطلوب");
  const data = input.data && typeof input.data === "object" && !Array.isArray(input.data)
    ? input.data
    : {};
  let dataJson: string;
  try {
    dataJson = JSON.stringify(data);
  } catch {
    return fail("LIFECYCLE_DATA_INVALID", "بيانات الحدث غير قابلة للتخزين");
  }
  const event: EmployeeLifecycleEvent = {
    id: crypto.randomUUID(),
    employeeId: input.employeeId,
    eventType: input.eventType,
    effectiveDate: input.effectiveDate,
    data,
    reason,
    createdBy: input.createdBy,
    createdAt: input.createdAt || new Date().toISOString(),
  };
  const statements: D1PreparedStatement[] = [
    db.prepare(
      "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
    ).bind(
      event.id,
      event.employeeId,
      event.eventType,
      event.effectiveDate,
      dataJson,
      event.reason,
      event.createdBy,
      event.createdAt,
    ),
  ];
  if (input.syncStatusAsOf) {
    const existingEvents = await listEmployeeLifecycleEvents(db, event.employeeId);
    const status = employeeStatusFromLifecycle(
      [...existingEvents, event],
      input.syncStatusAsOf,
      input.fallbackStatus || "active",
    );
    statements.push(
      db.prepare("UPDATE employees SET status=? WHERE id=?").bind(
        status === "terminated" ? "inactive" : status,
        event.employeeId,
      ),
    );
  }
  if (input.audit) statements.push(enterpriseAuditStatement(db, input.audit));
  await db.batch(statements);
  return { ok: true, value: event };
}

export async function listEmployeeLifecycleEvents(
  db: D1Database,
  employeeId: string,
  fromDate?: string,
  toDate?: string,
): Promise<EmployeeLifecycleEvent[]> {
  let sql = "SELECT id,employee_id AS employeeId,event_type AS eventType,effective_date AS effectiveDate,data_json AS dataJson,reason,created_by AS createdBy,created_at AS createdAt FROM employee_lifecycle_events WHERE employee_id=?";
  const params: unknown[] = [employeeId];
  if (fromDate) {
    sql += " AND effective_date>=?";
    params.push(fromDate);
  }
  if (toDate) {
    sql += " AND effective_date<=?";
    params.push(toDate);
  }
  sql += " ORDER BY effective_date ASC,created_at ASC,id ASC";
  const rows = await db.prepare(sql).bind(...params).all<{
    id: string;
    employeeId: string;
    eventType: EmployeeLifecycleEventType;
    effectiveDate: string;
    dataJson: string;
    reason: string;
    createdBy: string;
    createdAt: string;
  }>();
  return (rows.results || []).map((row) => {
    let data: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.dataJson || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
    } catch {
      // Corrupt historical payloads remain visible with an empty data object.
    }
    return { ...row, data };
  });
}

/**
 * Resolve employment eligibility for the historical date of a shift.
 * HIRE marks a not-yet-started employee; START/RESUME/RETURN/REHIRE make
 * the employee active; SUSPEND/LEAVE and TERMINATE stop attendance eligibility.
 */
export function employeeStatusFromLifecycle(
  events: EmployeeLifecycleEvent[],
  effectiveDate: string,
  fallback: EmployeeRecord["status"],
): EmployeeRecord["status"] {
  const ordered = [...events].sort((a, b) =>
    b.effectiveDate.localeCompare(a.effectiveDate) ||
    b.createdAt.localeCompare(a.createdAt) ||
    b.id.localeCompare(a.id),
  );
  const statusFor = (type: EmployeeLifecycleEventType): EmployeeRecord["status"] | null => {
    if (type === "START" || type === "RESUME" || type === "RETURN" || type === "REHIRE") return "active";
    if (type === "HIRE" || type === "SUSPEND" || type === "LEAVE") return "suspended";
    if (type === "TERMINATE") return "terminated";
    return null;
  };
  for (const event of ordered) {
    if (event.effectiveDate > effectiveDate) continue;
    const status = statusFor(event.eventType);
    if (status) return status;
  }
  const first = [...events].sort((a, b) =>
    a.effectiveDate.localeCompare(b.effectiveDate) ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id),
  )[0];
  if (first?.eventType === "HIRE" || first?.eventType === "START" || first?.eventType === "RESUME" || first?.eventType === "RETURN") return "suspended";
  if (first?.eventType === "REHIRE") return "terminated";
  if (first?.eventType === "TERMINATE") return fallback === "suspended" ? "suspended" : "active";
  if (first?.eventType === "SUSPEND" || first?.eventType === "LEAVE") return fallback === "terminated" ? "terminated" : "active";
  return fallback;
}

export async function listEmployeeLifecycleEventsForEmployees(
  db: D1Database,
  employeeIds: string[],
): Promise<Record<string, EmployeeLifecycleEvent[]>> {
  const grouped: Record<string, EmployeeLifecycleEvent[]> = {};
  const uniqueIds = [
    ...new Set(
      employeeIds
        .map((id) => String(id || "").trim())
        .filter(Boolean),
    ),
  ];

  for (
    let offset = 0;
    offset < uniqueIds.length;
    offset += MAX_D1_BOUND_PARAMETERS
  ) {
    const batch = uniqueIds.slice(
      offset,
      offset + MAX_D1_BOUND_PARAMETERS,
    );
    if (!batch.length) continue;

    const placeholders = batch.map(() => "?").join(",");
    const rows = await db
      .prepare(
        `SELECT
          id,
          employee_id AS employeeId,
          event_type AS eventType,
          effective_date AS effectiveDate,
          data_json AS dataJson,
          reason,
          created_by AS createdBy,
          created_at AS createdAt
        FROM employee_lifecycle_events
        WHERE employee_id IN (${placeholders})
        ORDER BY employee_id ASC, effective_date ASC, created_at ASC, id ASC`,
      )
      .bind(...batch)
      .all<{
        id: string;
        employeeId: string;
        eventType: EmployeeLifecycleEventType;
        effectiveDate: string;
        dataJson: string;
        reason: string;
        createdBy: string;
        createdAt: string;
      }>();

    for (const row of rows.results || []) {
      let data: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(row.dataJson || "{}");
        if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed)
        ) {
          data = parsed;
        }
      } catch {
        // Preserve the event and its audit metadata if a legacy payload is corrupt.
      }

      (grouped[row.employeeId] ||= []).push({ ...row, data });
    }
  }

  return grouped;
}

export async function resolveEmployeeStatusAt(
  db: D1Database,
  employeeId: string,
  effectiveDate: string,
  fallback: EmployeeRecord["status"],
): Promise<EmployeeRecord["status"]> {
  const events = await listEmployeeLifecycleEvents(db, employeeId);
  return employeeStatusFromLifecycle(events, effectiveDate, fallback);
}

export type EmployeeRecord = {
  id: string;
  name: string;
  jobNumber: string;
  status: "active" | "suspended" | "terminated";
  locationId: string | null;
  scheduleType?: string;
  rotationDailyAttendanceEnabled?: number;
  rotationDailyAttendanceTime?: string | null;
  rotationDailyAttendanceGraceMinutes?: number;
};

export async function listEmployees(
  db: D1Database,
  employeeIds?: string[],
): Promise<EmployeeRecord[]> {
  const groups = employeeIdGroups(employeeIds);
  const results = await Promise.all(
    groups.map(async (ids) => {
      const params: unknown[] = [];
      let sql =
        "SELECT id,name,job_number AS jobNumber,CASE WHEN status='active' THEN 'active' WHEN status='suspended' THEN 'suspended' ELSE 'terminated' END AS status,location_id AS locationId FROM employees";
      if (ids) {
        sql += ` WHERE id IN (${ids.map(() => "?").join(",")})`;
        params.push(...ids);
      }
      sql += " ORDER BY name";
      const rows = await db
        .prepare(sql)
        .bind(...params)
        .all<EmployeeRecord>();
      return rows.results || [];
    }),
  );
  return results.flat().sort((a, b) => a.name.localeCompare(b.name));
}

export async function getEmployee(
  db: D1Database,
  employeeId: string,
): Promise<EmployeeRecord | null> {
  const row = await db
    .prepare(
      "SELECT id,name,job_number AS jobNumber,CASE WHEN status='inactive' THEN 'terminated' WHEN status='suspended' THEN 'suspended' WHEN status='terminated' THEN 'terminated' ELSE 'active' END AS status,location_id AS locationId,schedule_type AS scheduleType,rotation_daily_attendance_enabled AS rotationDailyAttendanceEnabled,rotation_daily_attendance_time AS rotationDailyAttendanceTime,rotation_daily_attendance_grace_minutes AS rotationDailyAttendanceGraceMinutes FROM employees WHERE id=? LIMIT 1",
    )
    .bind(employeeId)
    .first<EmployeeRecord>();
  return row || null;
}

export function isValidDateRange(from: string, to: string): boolean {
  return isDateKey(from) && isDateKey(to) && from <= to;
}

export { validateSchedule };
