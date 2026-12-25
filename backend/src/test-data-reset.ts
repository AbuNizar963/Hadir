import { safeErrorSummary } from "./diagnostics";
import { getConfiguredSystemTimeZone } from "./system-timezone";
type ResetMode = "operational" | "full";

type ResetEnv = {
  DB: D1Database;
  PROFILE_IMAGES?: R2Bucket;
  LEAVE_ATTACHMENTS?: R2Bucket;
  REPORT_ARCHIVES?: R2Bucket;
  APP_TIMEZONE?: string;
};

type ResetResult = {
  ok: boolean;
  mode: ResetMode;
  deleted: Record<string, number>;
  r2Deleted: Record<string, number>;
  preserved: string[];
  warnings: string[];
  message: string;
};


/** Move a rotation anchor forward by whole cycles without changing its phase. */
export function rollForwardRotationStartDate(
  startDay: string,
  onDays: number,
  offDays: number,
  minimumDay: string,
): string | null {
  const valid = (day: string) => {
    const time = Date.parse(day + "T00:00:00.000Z");
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
  };
  if (!valid(startDay) || !valid(minimumDay) || !Number.isInteger(onDays) || !Number.isInteger(offDays) || onDays < 1 || offDays < 0 || onDays + offDays < 1) return null;
  const dayMs = 86_400_000;
  const start = Date.parse(startDay + "T00:00:00.000Z");
  const minimum = Date.parse(minimumDay + "T00:00:00.000Z");
  const cycleMs = (onDays + offDays) * dayMs;
  const cycles = Math.max(0, Math.ceil((minimum - start) / cycleMs));
  return new Date(start + cycles * cycleMs).toISOString().slice(0, 10);
}

export type ResetPhaseMetric = {
  phase: string;
  operation: string;
  service: "worker" | "d1" | "r2";
  durationMs: number;
  outcome: "success" | "failed";
  errorName?: string;
  errorMessage?: string;
};

async function measureResetPhase<T>(
  onPhase: ((metric: ResetPhaseMetric) => void) | undefined,
  phase: string,
  operation: string,
  service: ResetPhaseMetric["service"],
  work: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  const emit = (outcome: "success" | "failed", error?: unknown) => {
    try {
      onPhase?.({
        phase, operation, service, durationMs: Date.now() - startedAt, outcome,
        errorName: error instanceof Error ? error.name : error ? "UnknownError" : undefined,
        errorMessage: error ? safeErrorSummary(error) : undefined,
      });
    } catch { /* Diagnostics must never alter reset behavior. */ }
  };
  try {
    const result = await work();
    emit("success");
    return result;
  } catch (error) {
    emit("failed", error);
    throw error;
  }
}

type OwnerScope = {
  organization_id: string | null;
  branch_id: string | null;
  department_id: string | null;
};

type DeleteOperation = {
  table: string;
  sql: string;
  bindings: unknown[];
};

const INTERNAL_TABLES = new Set(["d1_migrations"]);
// These tables are immutable historical evidence. Reset operations must never
// attempt to DELETE from them, even when clearing all ordinary business data.
const IMMUTABLE_HISTORY_TABLES = new Set([
  "raw_time_events",
  "attendance_evaluations",
  "employee_lifecycle_events",
  "hr_leave_ledger",
  "hr_leave_request_events",
  "request_time_intervals",
  "settings_audit_log",
  "request_review_audit",
  "request_review_audit_context",
  "enterprise_audit_log",
  "audit",
  "employee_device_events",
  "event_corrections",
  "escape_events",
  "timezone_history",
]);
const REFERENCE_TABLES = new Set(["holiday_countries", "official_holidays"]);
const OPERATIONAL_PROTECTED_TABLES = new Set([
  "_cf_KV",
  "admin_accounts",
  "employees",
  "employee_passkeys",
  "employee_webauthn_credentials",
  "employee_checkout_policies",
  "locations",
  "organizations",
  "branches",
  "departments",
  "enterprise_policies",
  "schedule_assignments",
  "daily_roster_assignments",
  "daily_roster_templates",
  "hr_leave_types",
  "hr_leave_balances",
  "hr_leave_approval_delegations",
  "hr_leave_approval_escalations",
  "holiday_countries",
  "official_holidays",
  "d1_migrations",
]);

function safeTableName(value: unknown): string | null {
  const name = String(value || "").trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : null;
}

function quoteIdentifier(name: string): string {
  const safe = safeTableName(name);
  if (!safe) throw new Error("RESET_INVALID_TABLE_NAME");
  return `"${safe}"`;
}

/**
 * Produces an explicit, inspectable delete plan. Owner-scoped records and
 * schema/reference tables are never treated as ordinary operational rows.
 */
export function buildResetPlan(
  tableNames: string[],
  mode: ResetMode,
  ownerId: string,
  ownerScope: OwnerScope,
  foreignKeys: Array<{ child: string; parent: string }> = [],
): DeleteOperation[] {
  if (mode !== "operational" && mode !== "full")
    throw new Error("RESET_MODE_INVALID");
  if (!ownerId.trim()) throw new Error("RESET_OWNER_REQUIRED");

  const tables = [...new Set(tableNames.map(safeTableName).filter((x): x is string => Boolean(x)))];
  const operations: DeleteOperation[] = [];

  for (const table of tables.sort()) {
    if (
      table.startsWith("_cf_") ||
      INTERNAL_TABLES.has(table) ||
      IMMUTABLE_HISTORY_TABLES.has(table)
    ) continue;

    if (mode === "operational" && OPERATIONAL_PROTECTED_TABLES.has(table))
      continue;

    if (mode === "full" && REFERENCE_TABLES.has(table)) continue;

    let sql = `DELETE FROM ${quoteIdentifier(table)}`;
    let bindings: unknown[] = [];

    if (table === "locations" && mode === "full") {
      // The canonical main location is protected by a database trigger.
      // Keep it as a required system reference during a full reset.
      sql += " WHERE id <> 'main'";
    } else if (table === "settings" && mode === "operational") {
      sql += " WHERE key LIKE 'report.%'";
    } else if (table === "admin_accounts" && mode === "full") {
      sql += " WHERE id <> ?";
      bindings = [ownerId];
    } else if (table === "auth_sessions") {
      sql += " WHERE NOT (user_type = 'admin' AND user_id = ?)";
      bindings = [ownerId];
    } else if (table === "push_subscriptions") {
      sql += " WHERE user_id <> ?";
      bindings = [ownerId];
    } else if (table === "organizations" && mode === "full") {
      sql += " WHERE id <> ?";
      bindings = [ownerScope.organization_id || ""];
    } else if (table === "branches" && mode === "full") {
      sql += " WHERE id <> ?";
      bindings = [ownerScope.branch_id || ""];
    } else if (table === "departments" && mode === "full") {
      sql += " WHERE id <> ?";
      bindings = [ownerScope.department_id || ""];
    }

    operations.push({ table, sql, bindings });
  }

  // The D1 batch defers FK checks until commit. This ordering still removes
  // ordinary child tables before parents and makes the intended dependency
  // direction deterministic. Cyclic dependencies are handled by deferred FK
  // enforcement within the same atomic batch.
  const byTable = new Map(operations.map((operation) => [operation.table, operation]));
  const indegree = new Map(operations.map((operation) => [operation.table, 0]));
  const children = new Map<string, Set<string>>();
  for (const edge of foreignKeys) {
    if (!byTable.has(edge.child) || !byTable.has(edge.parent) || edge.child === edge.parent)
      continue;
    const parents = children.get(edge.child) || new Set<string>();
    if (!parents.has(edge.parent)) {
      parents.add(edge.parent);
      children.set(edge.child, parents);
      indegree.set(edge.parent, (indegree.get(edge.parent) || 0) + 1);
    }
  }

  const ready = [...indegree.entries()]
    .filter(([, count]) => count === 0)
    .map(([table]) => table)
    .sort();
  const ordered: DeleteOperation[] = [];
  while (ready.length) {
    const table = ready.shift()!;
    const operation = byTable.get(table);
    if (operation) ordered.push(operation);
    for (const parent of [...(children.get(table) || [])].sort()) {
      const next = (indegree.get(parent) || 0) - 1;
      indegree.set(parent, next);
      if (next === 0) {
        ready.push(parent);
        ready.sort();
      }
    }
  }

  // Any remaining nodes form a cycle. They are still safe to delete together
  // because resetSystemData enables deferred FK enforcement in one D1 batch.
  const orderedNames = new Set(ordered.map((operation) => operation.table));
  for (const table of [...byTable.keys()].sort()) {
    if (!orderedNames.has(table)) ordered.push(byTable.get(table)!);
  }
  return ordered;
}

async function deleteBucketObjects(
  bucket: R2Bucket | undefined,
  prefix?: string,
): Promise<number> {
  if (!bucket) throw new Error("R2_BUCKET_BINDING_MISSING");
  let deleted = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({
      limit: 1000,
      ...(prefix ? { prefix } : {}),
      ...(cursor ? { cursor } : {}),
    });
    const keys = page.objects.map((object) => object.key);
    if (keys.length) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return deleted;
}

async function verifyDatabase(db: D1Database): Promise<void> {
  let quickCheck: Record<string, unknown> | null;
  try {
    quickCheck = await db.prepare("PRAGMA quick_check").first<Record<string, unknown>>();
  } catch (error) {
    throw new Error(`RESET_DATABASE_QUICK_CHECK_ERROR:${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const quickValue = quickCheck ? Object.values(quickCheck)[0] : null;
  if (String(quickValue || "").toLowerCase() !== "ok")
    throw new Error(`RESET_DATABASE_QUICK_CHECK_FAILED:${String(quickValue || "no result")}`);

  let foreignKeys: { results?: Record<string, unknown>[] };
  try {
    foreignKeys = await db.prepare("PRAGMA foreign_key_check").all<Record<string, unknown>>();
  } catch (error) {
    throw new Error(`RESET_DATABASE_FOREIGN_KEY_CHECK_ERROR:${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if ((foreignKeys.results || []).length)
    throw new Error(`RESET_FOREIGN_KEY_CHECK_FAILED:${JSON.stringify(foreignKeys.results.slice(0, 10))}`);
}

export async function resetSystemData(
  env: ResetEnv,
  mode: ResetMode,
  ownerId: string,
  onPhase?: (metric: ResetPhaseMetric) => void,
): Promise<ResetResult> {
  const owner = await measureResetPhase(onPhase, "owner.verify", "select_active_owner", "d1", () => env.DB.prepare(
    "SELECT id,role,active,organization_id,branch_id,department_id FROM admin_accounts WHERE id=? LIMIT 1",
  )
    .bind(ownerId)
    .first<{ id: string; role: string; active: number; organization_id?: string | null; branch_id?: string | null; department_id?: string | null }>());

  if (!owner || owner.role !== "owner" || Number(owner.active) !== 1)
    throw new Error("RESET_OWNER_ACCOUNT_NOT_FOUND_OR_INACTIVE");

  await measureResetPhase(onPhase, "d1.preflight", "verify_database_before_batch", "d1", () => verifyDatabase(env.DB));

  let tableResult: { results?: { name: string }[] };
  try {
    tableResult = await measureResetPhase(onPhase, "d1.schema", "read_sqlite_master", "d1", () => env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).all<{ name: string }>());
  } catch (error) {
    throw new Error(`RESET_SCHEMA_READ_FAILED:${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  // Cloudflare D1 exposes internal _cf_* tables in sqlite_master on some
  // deployments, but access to their PRAGMA metadata is intentionally denied.
  // Exclude platform-owned tables before FK introspection, not only at delete-plan time.
  const tableNames = (tableResult.results || [])
    .map((row) => safeTableName(row.name))
    .filter((name): name is string => name !== null && !name.startsWith("_cf_"));

  const ownerScope: OwnerScope = {
    organization_id: owner.organization_id || null,
    branch_id: owner.branch_id || null,
    department_id: owner.department_id || null,
  };

  // Older owner records may have only a department or branch scope populated.
  // Resolve its parent references before retaining organizational rows.
  if (ownerScope.department_id && (!ownerScope.branch_id || !ownerScope.organization_id)) {
    const department = await measureResetPhase(onPhase, "d1.owner_scope", "resolve_department_scope", "d1", () => env.DB.prepare(
      "SELECT organization_id,branch_id FROM departments WHERE id=? LIMIT 1",
    )
      .bind(ownerScope.department_id!)
      .first<{ organization_id?: string | null; branch_id?: string | null }>());
    ownerScope.branch_id ||= department?.branch_id || null;
    ownerScope.organization_id ||= department?.organization_id || null;
  }
  if (ownerScope.branch_id && !ownerScope.organization_id) {
    const branch = await measureResetPhase(onPhase, "d1.owner_scope", "resolve_branch_scope", "d1", () => env.DB.prepare(
      "SELECT organization_id FROM branches WHERE id=? LIMIT 1",
    )
      .bind(ownerScope.branch_id!)
      .first<{ organization_id?: string | null }>());
    ownerScope.organization_id = branch?.organization_id || null;
  }

  const foreignKeys: Array<{ child: string; parent: string }> = [];
  for (const child of tableNames) {
    let rows: { results?: { table: string }[] };
    try {
      rows = await measureResetPhase(onPhase, "d1.foreign_keys", "read_foreign_key_list", "d1", () => env.DB.prepare(
        `PRAGMA foreign_key_list(${quoteIdentifier(child)})`,
      ).all<{ table: string }>());
    } catch (error) {
      throw new Error(`RESET_FOREIGN_KEY_SCHEMA_READ_FAILED:${child}:${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    for (const row of rows.results || []) {
      const parent = safeTableName(row.table);
      if (parent) foreignKeys.push({ child, parent });
    }
  }

  const operations = buildResetPlan(
    tableNames,
    mode,
    ownerId,
    ownerScope,
    foreignKeys,
  );

  const bucketJobs: Array<{ name: string; bucket?: R2Bucket; prefix?: string }> =
    mode === "full"
      ? [
          { name: "profileImages", bucket: env.PROFILE_IMAGES },
          { name: "leaveAttachments", bucket: env.LEAVE_ATTACHMENTS },
          { name: "reportArchives", bucket: env.REPORT_ARCHIVES },
        ]
      : [
          { name: "reportFiles", bucket: env.PROFILE_IMAGES, prefix: "reports/" },
          { name: "leaveAttachments", bucket: env.LEAVE_ATTACHMENTS },
          { name: "reportArchives", bucket: env.REPORT_ARCHIVES },
        ];

  // Validate required R2 bindings and read access before committing D1 deletions.
  // Cross-service deletion is not transactional, but this prevents known
  // configuration/access failures from creating a partial reset.
  for (const job of bucketJobs) {
    if (!job.bucket) throw new Error("RESET_R2_BUCKET_BINDING_MISSING:" + job.name);
    try {
      await measureResetPhase(onPhase, "r2.preflight", "list_" + job.name, "r2", () => job.bucket!.list({ limit: 1, ...(job.prefix ? { prefix: job.prefix } : {}) }));
    } catch (error) {
      throw new Error(
        "RESET_R2_PREFLIGHT_FAILED:" + job.name + ":" +
          (error instanceof Error ? error.message : String(error)),
        { cause: error },
      );
    }
  }

  const resetAt = new Date().toISOString();
  const rotationAnchorUpdates: Array<{ id: string; nextStart: string }> = [];
  let resetFromDay: string | null = null;
  let invalidRotationConfigs = 0;
  const scheduleAssignmentVersions: Array<{ id: string; employeeId: string; effectiveFrom: string; effectiveTo: string | null; scheduleJson: string; policyVersion: string; createdAt: string; oldId: string }> = [];
  const scheduleAssignmentDirectUpdates: Array<{ id: string; scheduleJson: string }> = [];
  if (mode === "operational") {
    const timezone = await getConfiguredSystemTimeZone(env.DB, env.APP_TIMEZONE || "Asia/Damascus");
    const localParts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(resetAt));
    const part = (type: string) => Number(localParts.find((item) => item.type === type)?.value || 0);
    const todayParts = [part("year"), part("month"), part("day")];
    const resetStart = new Date(Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2] + 1)).toISOString().slice(0, 10);
    resetFromDay = resetStart;
    const rotations = await env.DB.prepare(
      "SELECT id,rotation_start_date AS startDay,rotation_days_on AS onDays,rotation_days_off AS offDays FROM employees WHERE UPPER(schedule_type)='ROTATION' AND rotation_start_date IS NOT NULL",
    ).all<{ id: string; startDay: string; onDays: number; offDays: number }>();
    for (const employee of rotations.results || []) {
      const nextStart = rollForwardRotationStartDate(
        String(employee.startDay || ""), Number(employee.onDays), Number(employee.offDays), resetStart,
      );
      if (!nextStart) invalidRotationConfigs += 1;
      else if (nextStart !== employee.startDay) rotationAnchorUpdates.push({ id: employee.id, nextStart });
    }

    // Effective-dated assignments are authoritative when present. Close the
    // previous version on the day before the new reporting window and append
    // a new version with the same schedule phase; never rewrite its history.
    const activeAssignments = await env.DB.prepare(
      "SELECT id,employee_id AS employeeId,effective_from AS effectiveFrom,effective_to AS effectiveTo,schedule_json AS scheduleJson,policy_version AS policyVersion FROM schedule_assignments WHERE effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",
    ).bind(resetStart, resetStart).all<any>();
    for (const assignment of activeAssignments.results || []) {
      let schedule: any;
      try { schedule = JSON.parse(String(assignment.scheduleJson || "{}")); }
      catch { invalidRotationConfigs += 1; continue; }
      if (String(schedule?.kind || "").toUpperCase() !== "ROTATION" || !schedule.rotation) continue;
      const rotation = schedule.rotation;
      const nextAnchor = rollForwardRotationStartDate(
        String(rotation.anchorDate || ""), Number(rotation.onDays), Number(rotation.offDays), resetStart,
      );
      if (!nextAnchor) { invalidRotationConfigs += 1; continue; }
      if (nextAnchor === rotation.anchorDate) continue;
      schedule.rotation.anchorDate = nextAnchor;
      if (String(assignment.effectiveFrom) === resetStart) {
        scheduleAssignmentDirectUpdates.push({ id: String(assignment.id), scheduleJson: JSON.stringify(schedule) });
        continue;
      }
      scheduleAssignmentVersions.push({
        id: crypto.randomUUID(), employeeId: String(assignment.employeeId),
        effectiveFrom: resetStart, effectiveTo: assignment.effectiveTo || null,
        scheduleJson: JSON.stringify(schedule), policyVersion: String(assignment.policyVersion || "legacy"),
        createdAt: resetAt, oldId: String(assignment.id),
      });
    }
  }

  const resetMetadata = mode === "operational" && resetFromDay
    ? [
        env.DB.prepare("INSERT INTO settings(key,value) VALUES('operational.reset_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(resetAt),
        env.DB.prepare("INSERT INTO settings(key,value) VALUES('operational.reset_from_day',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(resetFromDay),
        ...rotationAnchorUpdates.map((item) => env.DB.prepare("UPDATE employees SET rotation_start_date=? WHERE id=? AND UPPER(schedule_type)='ROTATION'").bind(item.nextStart, item.id)),
        ...scheduleAssignmentDirectUpdates.map((item) => env.DB.prepare("UPDATE schedule_assignments SET schedule_json=? WHERE id=?").bind(item.scheduleJson,item.id)),
        ...scheduleAssignmentVersions.flatMap((item) => [
          env.DB.prepare("UPDATE schedule_assignments SET effective_to=? WHERE id=?").bind(new Date(Date.parse(resetFromDay! + "T00:00:00.000Z") - 86_400_000).toISOString().slice(0, 10), item.oldId),
          env.DB.prepare("INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(item.id,item.employeeId,item.effectiveFrom,item.effectiveTo,item.scheduleJson,item.policyVersion,item.createdAt,"system-reset","Operational reset: preserve rotation cycle phase",item.oldId),
        ]),
      ]
    : [];

  const statements = [
    env.DB.prepare("PRAGMA defer_foreign_keys = ON"),
    ...resetMetadata,
    ...operations.map((operation) =>
      env.DB.prepare(operation.sql).bind(...operation.bindings),
    ),
  ];

  // D1 batch is transactional. Do not turn deferred constraints off before
  // commit: doing so can re-trigger the FK failure this reset is designed to
  // avoid. A failed statement rolls back the complete D1 batch.
  let results: D1Result<unknown>[];
  try {
    results = await measureResetPhase(onPhase, "d1.batch", "execute_delete_batch", "d1", () => env.DB.batch(statements));
  } catch (error) {
    throw new Error(`RESET_D1_BATCH_FAILED:${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const deleted: Record<string, number> = {};
  operations.forEach((operation, index) => {
    const changes = Number((results[index + 1 + resetMetadata.length] as any)?.meta?.changes || 0);
    deleted[operation.table] = Number.isFinite(changes) ? changes : 0;
  });

  await measureResetPhase(onPhase, "d1.postflight", "verify_database_after_batch", "d1", () => verifyDatabase(env.DB));

  const r2Deleted: Record<string, number> = {};
  const warnings: string[] = [];
  for (const job of bucketJobs) {
    try {
      r2Deleted[job.name] = await measureResetPhase(onPhase, "r2.delete", "delete_" + job.name, "r2", () => deleteBucketObjects(job.bucket, job.prefix));
    } catch (error) {
      warnings.push(
        `تعذر تنظيف ${job.name}: ${error instanceof Error ? error.message : String(error)}. توقفت بقية عمليات R2 لتجنب توسيع العملية الجزئية.`,
      );
      break;
    }
  }

  const preserved =
    mode === "operational"
      ? [...OPERATIONAL_PROTECTED_TABLES, ...IMMUTABLE_HISTORY_TABLES, "حساب المالك وجلساته واشتراكاته", ...(resetFromDay ? [`بداية التقارير التشغيلية بعد إعادة الضبط: ${resetFromDay}`, `ترحيل نقاط بداية المناوبات التناوبية: ${rotationAnchorUpdates.length + scheduleAssignmentVersions.length}`, `إعدادات تناوبية غير صالحة تُركت دون تعديل: ${invalidRotationConfigs}`] : [])]
      : [
          "_cf_KV",
          "d1_migrations",
          "holiday_countries",
          "official_holidays",
          "locations:main",
          ...IMMUTABLE_HISTORY_TABLES,
          `admin_accounts:${ownerId}`,
          "جلسات واشتراكات حساب المالك",
          ...Object.entries(ownerScope)
            .filter(([, value]) => Boolean(value))
            .map(([key, value]) => `${key}:${value}`),
        ];

  const totalRows = Object.values(deleted).reduce((sum, count) => sum + count, 0);
  const totalObjects = Object.values(r2Deleted).reduce((sum, count) => sum + count, 0);
  const message =
    `اكتملت إعادة ضبط ${mode === "full" ? "النظام بالكامل" : "البيانات التشغيلية فقط"}: حذف ${totalRows} سجلًا من D1 و${totalObjects} ملفًا من R2.` +
    (mode === "operational" && resetFromDay
      ? ` تبدأ التقارير التشغيلية من ${resetFromDay}، وتم ترحيل ${rotationAnchorUpdates.length + scheduleAssignmentVersions.length + scheduleAssignmentDirectUpdates.length} إعدادًا تناوبيًا مع حفظ تاريخ الجداول. ${invalidRotationConfigs ? `هناك ${invalidRotationConfigs} إعدادات تناوبية غير صالحة تُركت دون تغيير.` : ""}`
      : "") +
    (warnings.length ? ` توجد عناصر لم تُنظف: ${warnings.join(" ")}` : " اجتازت قاعدة البيانات فحوص السلامة والعلاقات.");

  return {
    ok: !warnings.some((warning) => warning.startsWith("تعذر") || warning.startsWith("فشل")),
    mode,
    deleted,
    r2Deleted,
    preserved,
    warnings,
    message,
  };
}

// Backward-compatible export for the automation worker's legacy operational
// reset route. New callers must select an explicit reset mode.
export async function resetTestData(env: ResetEnv): Promise<ResetResult> {
  const owner = await env.DB.prepare(
    "SELECT id FROM admin_accounts WHERE role='owner' AND active=1 ORDER BY created_at LIMIT 1",
  ).first<{ id: string }>();
  if (!owner?.id) throw new Error("RESET_OWNER_ACCOUNT_NOT_FOUND_OR_INACTIVE");
  return resetSystemData(env, "operational", owner.id);
}
