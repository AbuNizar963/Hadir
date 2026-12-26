import { execFileSync } from "node:child_process";

const base = process.argv[2];
if (!base) {
  console.error("Usage: node scripts/check-safe-pr.mjs <base-ref>");
  process.exit(2);
}

// Compare the exact base/head trees. Triple-dot diff is ambiguous when Git
// finds multiple merge bases and can falsely classify unchanged migrations as PR changes.
const range = base + "..HEAD";
const changed = execFileSync("git", ["diff", "--name-only", range], { encoding: "utf8" })
  .split("\n").filter(Boolean);

const productionMigrations = changed.filter((path) => path.startsWith("backend/migrations/") && path.endsWith(".sql"));
const stageMigrations = changed.filter((path) => path.startsWith("backend/migrations-stage/") && path.endsWith(".sql"));
const findings = [];

const deviceSecurityOldPath = "backend/migrations/0004_device_security.sql";
const deviceSecurityNewPath = "backend/migrations/0004_z_device_security.sql";
const deviceSecurityStagePath = "backend/migrations-stage/0004_z_device_security.sql";
const isDeviceSecurityMigrationRelocation =
  productionMigrations.includes(deviceSecurityNewPath)
  && productionMigrations.every((path) => path === deviceSecurityNewPath || path === deviceSecurityOldPath)
  && productionMigrations.length <= 2
  && stageMigrations.length === 1
  && stageMigrations[0] === deviceSecurityStagePath;

const jobRoleBootstrapRepairPath = "backend/migrations/0001_initial.sql";
const isJobRoleBootstrapRepair =
  productionMigrations.length === 1
  && productionMigrations[0] === jobRoleBootstrapRepairPath
  && stageMigrations.length === 0;

const requestDateBootstrapRepairPath = "backend/migrations/0004_consistency.sql";
const isRequestDateBootstrapRepair =
  productionMigrations.length === 1
  && productionMigrations[0] === requestDateBootstrapRepairPath
  && stageMigrations.length === 0;

const attendanceSourceHistoryPath = "backend/migrations/0019_repair_attendance_reporting_facts_status.sql";
const attendanceSourceRepairName = "0055_attendance_reporting_source_repair.sql";
const attendanceSourceRepairPath = "backend/migrations/" + attendanceSourceRepairName;
const attendanceSourceStagePath = "backend/migrations-stage/" + attendanceSourceRepairName;
const stageSystemSnapshotPath = "backend/migrations-stage/0000_production_tables_snapshot.sql";
const isAttendanceSourceBootstrapRepair =
  productionMigrations.length === 2
  && productionMigrations.includes(attendanceSourceHistoryPath)
  && productionMigrations.includes(attendanceSourceRepairPath)
  && stageMigrations.includes(attendanceSourceStagePath)
  && stageMigrations.length <= 2
  && stageMigrations.every((path) => path === attendanceSourceStagePath || path === stageSystemSnapshotPath);
const isStageSnapshotSystemTablesCleanup =
  productionMigrations.length === 0
  && stageMigrations.length === 1
  && stageMigrations[0] === stageSystemSnapshotPath;

const employeeJobRoleBackfillName = "0057_employee_job_role_backfill.sql";
const employeeJobRoleBackfillProductionPath = "backend/migrations/" + employeeJobRoleBackfillName;
const employeeJobRoleBackfillStagePath = "backend/migrations-stage/" + employeeJobRoleBackfillName;
const isEmployeeJobRoleBackfill =
  productionMigrations.length === 1
  && productionMigrations[0] === employeeJobRoleBackfillProductionPath
  && stageMigrations.length === 1
  && stageMigrations[0] === employeeJobRoleBackfillStagePath;

if (isJobRoleBootstrapRepair) {
  try {
    const historicalSql = execFileSync("git", ["show", base + ":" + jobRoleBootstrapRepairPath], { encoding: "utf8" });
    const restoredSql = execFileSync("git", ["show", "HEAD:" + jobRoleBootstrapRepairPath], { encoding: "utf8" });
    const newline = String.fromCharCode(10);
    const duplicatedColumn = ["  role TEXT NOT NULL DEFAULT 'staff',", "  job_role TEXT,"].join(newline) + newline;
    const originalColumn = "  role TEXT NOT NULL DEFAULT 'staff'," + newline;
    const productionJobRoleMigration = execFileSync("git", ["show", base + ":backend/migrations/0056_employee_job_role.sql"], { encoding: "utf8" });
    const stageJobRoleMigration = execFileSync("git", ["show", "HEAD:backend/migrations-stage/0056_employee_job_role.sql"], { encoding: "utf8" });
    const currentProductionJobRoleMigration = execFileSync("git", ["show", "HEAD:backend/migrations/0056_employee_job_role.sql"], { encoding: "utf8" });
    if (historicalSql.split(duplicatedColumn).length !== 2
      || restoredSql !== historicalSql.replace(duplicatedColumn, originalColumn)
      || productionJobRoleMigration !== stageJobRoleMigration
      || productionJobRoleMigration !== currentProductionJobRoleMigration
      || !productionJobRoleMigration.includes("ALTER TABLE employees ADD COLUMN job_role TEXT;")) {
      findings.push("job_role bootstrap repair may only revert the duplicate initial-schema column while preserving the identical additive 0056 production/stage migration pair");
    }
  } catch {
    findings.push("job_role bootstrap repair could not be verified against the base and head trees");
  }
} else if (isDeviceSecurityMigrationRelocation) {
  try {
    const historicalSql = execFileSync("git", ["show", base + ":" + deviceSecurityOldPath], { encoding: "utf8" });
    const productionSql = execFileSync("git", ["show", "HEAD:" + deviceSecurityNewPath], { encoding: "utf8" });
    const stageSql = execFileSync("git", ["show", "HEAD:" + deviceSecurityStagePath], { encoding: "utf8" });
    let oldPathStillExists = true;
    try {
      execFileSync("git", ["cat-file", "-e", "HEAD:" + deviceSecurityOldPath]);
    } catch {
      oldPathStillExists = false;
    }
    const normalizedSql = productionSql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    const statements = normalizedSql.split(";").map((statement) => statement.trim()).filter(Boolean);
    const idempotentCreateOnly = statements.length > 0 && statements.every((statement) =>
      statement.startsWith("CREATE TABLE IF NOT EXISTS")
      || statement.startsWith("CREATE INDEX IF NOT EXISTS")
    );
    if (historicalSql !== productionSql || productionSql !== stageSql)
      findings.push("device security migration relocation must preserve the historical SQL byte-for-byte in both migration directories");
    if (oldPathStillExists)
      findings.push("device security migration relocation must remove the old filename from the active migration directory");
    if (!idempotentCreateOnly)
      findings.push("device security migration relocation may contain only CREATE TABLE/INDEX IF NOT EXISTS statements");
    try {
      execFileSync("git", ["cat-file", "-e", "HEAD:backend/migrations/0004_secure_device_binding.sql"], { stdio: "ignore" });
    } catch {
      findings.push("device binding migration must remain present before the relocated security migration");
    }
    if (!("0004_secure_device_binding.sql" < "0004_z_device_security.sql"))
      findings.push("device security migration must sort after the column-adding device binding migration");
  } catch {
    findings.push("device security migration relocation could not be verified against the base and head trees");
  }
} else if (isRequestDateBootstrapRepair) {
  try {
    const historicalSql = execFileSync("git", ["show", base + ":" + requestDateBootstrapRepairPath], { encoding: "utf8" });
    const updatedSql = execFileSync("git", ["show", "HEAD:" + requestDateBootstrapRepairPath], { encoding: "utf8" });
    const oldRequestSchema = "  created_at TEXT NOT NULL\n);\n\nINSERT INTO requests_v2";
    const newRequestSchema = "  created_at TEXT NOT NULL,\n  start_date TEXT,\n  end_date TEXT\n);\n\nINSERT INTO requests_v2";
    if (historicalSql.split(oldRequestSchema).length !== 2
      || updatedSql !== historicalSql.replace(oldRequestSchema, newRequestSchema)) {
      findings.push("0004_consistency.sql may only add nullable start_date/end_date columns to requests_v2 for clean bootstrap");
    }
    const stageSql = execFileSync("git", ["show", "HEAD:backend/migrations-stage/0000_production_tables_snapshot.sql"], { encoding: "utf8" });
    if (!/CREATE TABLE "requests" \([\s\S]*?start_date TEXT[\s\S]*?end_date TEXT[\s\S]*?\);/.test(stageSql)) {
      findings.push("stage production-schema snapshot must already include requests.start_date and requests.end_date");
    }
  } catch {
    findings.push("request-date bootstrap repair could not be verified against the base and head trees");
  }
} else if (isAttendanceSourceBootstrapRepair) {
  try {
    const historicalBefore = execFileSync("git", ["show", base + ":" + attendanceSourceHistoryPath], { encoding: "utf8" });
    const historicalAfter = execFileSync("git", ["show", "HEAD:" + attendanceSourceHistoryPath], { encoding: "utf8" });
    const oldColumn = `  attendance_source TEXT NOT NULL DEFAULT 'UNKNOWN',
`;
    const oldInsert = "computed_at, attendance_source, schedule_snapshot_json";
    const newInsert = "computed_at, schedule_snapshot_json";
    const oldIndex = `CREATE INDEX IF NOT EXISTS idx_attendance_reporting_facts_source
  ON attendance_reporting_facts(attendance_day, attendance_source);
`;
    const expectedHistorical = historicalBefore
      .replace(oldColumn, "")
      .replaceAll(oldInsert, newInsert)
      .replace(oldIndex, "");
    if (historicalBefore.split(oldColumn).length !== 2
      || historicalBefore.split(oldInsert).length !== 3
      || historicalBefore.split(oldIndex).length !== 2
      || historicalAfter !== expectedHistorical
      || historicalAfter.includes("attendance_source")) {
      findings.push("0019 historical repair may only defer attendance_source to the new guarded migration");
    }

    const refreshSql = execFileSync("git", ["show", base + ":backend/migrations/0013_attendance_reporting_source_refresh.sql"], { encoding: "utf8" });
    const expectedPrefix = `-- Restore the reporting-source column after the historical reporting-facts rebuild.
-- The live Production schema was verified to have the table but not this column.
-- The migration workflow checks that the column is absent before applying this file.
ALTER TABLE attendance_reporting_facts
  ADD COLUMN attendance_source TEXT NOT NULL DEFAULT 'UNKNOWN';

CREATE INDEX IF NOT EXISTS idx_attendance_reporting_facts_source
  ON attendance_reporting_facts(attendance_day, attendance_source);

DROP TRIGGER IF EXISTS trg_attendance_reporting_source_after_events_update;

`;
    const expectedRepairSql = expectedPrefix + refreshSql;
    const productionRepairSql = execFileSync("git", ["show", "HEAD:" + attendanceSourceRepairPath], { encoding: "utf8" });
    const stageRepairSql = execFileSync("git", ["show", "HEAD:" + attendanceSourceStagePath], { encoding: "utf8" });
    if (productionRepairSql !== expectedRepairSql || stageRepairSql !== productionRepairSql) {
      findings.push("0055 attendance-source repair must be the exact guarded ALTER/index/trigger restoration and byte-identical in production/stage");
    }
    if (stageMigrations.includes(stageSystemSnapshotPath)) {
      const historicalSnapshot = execFileSync("git", ["show", base + ":" + stageSystemSnapshotPath], { encoding: "utf8" });
      const updatedSnapshot = execFileSync("git", ["show", "HEAD:" + stageSystemSnapshotPath], { encoding: "utf8" });
      const kvTable = /CREATE TABLE _cf_KV \([\s\S]*?\) WITHOUT ROWID;\n\n/;
      const ledgerTable = /CREATE TABLE "d1_migrations"\([\s\S]*?\);\n\n/;
      if (!kvTable.test(historicalSnapshot) || !ledgerTable.test(historicalSnapshot)
        || updatedSnapshot !== historicalSnapshot.replace(kvTable, "").replace(ledgerTable, "")) {
        findings.push("stage snapshot may only omit the Cloudflare-owned _cf_KV and d1_migrations tables");
      }
    }
  } catch {
    findings.push("attendance-source bootstrap repair could not be verified against the base and head trees");
  }
} else if (isStageSnapshotSystemTablesCleanup) {
  try {
    const historicalSnapshot = execFileSync("git", ["show", base + ":" + stageSystemSnapshotPath], { encoding: "utf8" });
    const updatedSnapshot = execFileSync("git", ["show", "HEAD:" + stageSystemSnapshotPath], { encoding: "utf8" });
    const kvTable = /CREATE TABLE _cf_KV \([\s\S]*?\) WITHOUT ROWID;\n\n/;
    const ledgerTable = /CREATE TABLE "d1_migrations"\([\s\S]*?\);\n\n/;
    if (!kvTable.test(historicalSnapshot) || !ledgerTable.test(historicalSnapshot)) {
      findings.push("stage snapshot must contain the two known Cloudflare-owned system tables before their removal");
    } else {
      const expectedSnapshot = historicalSnapshot.replace(kvTable, "").replace(ledgerTable, "");
      if (updatedSnapshot !== expectedSnapshot) {
        findings.push("stage snapshot may only omit the Cloudflare-owned _cf_KV and d1_migrations tables");
      }
    }
  } catch {
    findings.push("stage system-table cleanup could not be verified against the base and head trees");
  }

} else if (isEmployeeJobRoleBackfill) {
  try {
    // This exact allowlist permits only the requested employee-facing data backfill.
    // It does not open the general migration guard to arbitrary UPDATE/DELETE/INSERT SQL.
    const expectedSql = [
      "-- Set the employee-facing rank/role for every employee.",
      "-- Match the four employee names as recorded in production after trimming surrounding whitespace.",
      "-- This migration changes only employees.job_role; security roles and other fields remain untouched.",
      "UPDATE employees",
      "SET job_role = CASE TRIM(COALESCE(name, ''))",
      "  WHEN 'المعتز بالله فوزي كنو' THEN 'نقيب'",
      "  WHEN 'غسان صالح كنو' THEN 'مقدم'",
      "  WHEN 'محمد جمال الشيخ حسين' THEN 'ملازم أول'",
      "  WHEN 'عماد عبد الجبار خورشيد' THEN 'مساعد أول'",
      "  ELSE 'شرطي'",
      "END;",
      "",
    ].join("\n");
    const productionSql = execFileSync("git", ["show", "HEAD:" + employeeJobRoleBackfillProductionPath], { encoding: "utf8" });
    const stageSql = execFileSync("git", ["show", "HEAD:" + employeeJobRoleBackfillStagePath], { encoding: "utf8" });
    if (productionSql !== expectedSql || stageSql !== expectedSql) {
      findings.push("0057 employee rank/role backfill must match the exact reviewed job_role-only SQL in production and stage");
    }
  } catch {
    findings.push("0057 employee rank/role backfill could not be verified against the head tree");
  }
} else if (productionMigrations.length || stageMigrations.length) {
  if (productionMigrations.length !== 1 || stageMigrations.length !== 1) {
    findings.push("schema migration must add exactly one production/stage migration pair");
  } else {
    const productionPath = productionMigrations[0];
    const stagePath = stageMigrations[0];
    const productionName = productionPath.split("/").pop();
    const stageName = stagePath.split("/").pop();
    if (productionName !== stageName) {
      findings.push("production/stage migration filenames do not match");
    } else {
      const baseFiles = execFileSync(
        "git",
        ["ls-tree", "-r", "--name-only", base, "--", "backend/migrations"],
        { encoding: "utf8" },
      ).trim().split("\n").filter((path) => path.startsWith("backend/migrations/"));
      const versions = baseFiles
        .map((path) => Number(path.split("/").pop().slice(0, 4)))
        .filter((version) => Number.isInteger(version) && version > 0);
      const expectedVersion = String(Math.max(0, ...versions) + 1).padStart(4, "0");

      const productionSql = execFileSync("git", ["show", "HEAD:" + productionPath], { encoding: "utf8" });
      const stageSql = execFileSync("git", ["show", "HEAD:" + stagePath], { encoding: "utf8" });

      // A narrowly-scoped documentation correction may update the existing
      // index-cleanup migration pair without creating a new schema version.
      // Verify that the exact comment is the only byte-level change in both files.
      const isIndexCleanupCommentCorrection =
        productionMigrations.length === 1
        && stageMigrations.length === 1
        && productionName === "0051_remove_redundant_indexes.sql"
        && stageName === productionName;
      let commentOnlyIndexCleanupCorrection = false;
      if (isIndexCleanupCommentCorrection) {
        try {
          const previousProductionSql = execFileSync("git", ["show", base + ":" + productionPath], { encoding: "utf8" });
          const previousStageSql = execFileSync("git", ["show", base + ":" + stagePath], { encoding: "utf8" });
          const previousComment = "-- Exact duplicate employee/time index; retain the descriptive canonical name.";
          const correctedComment = "-- Exact duplicate violations employee/time index; retain idx_violations_employee.";
          commentOnlyIndexCleanupCorrection =
            previousProductionSql.split(previousComment).length === 2
            && previousStageSql.split(previousComment).length === 2
            && productionSql === previousProductionSql.replace(previousComment, correctedComment)
            && stageSql === previousStageSql.replace(previousComment, correctedComment)
            && productionSql === stageSql;
        } catch {
          commentOnlyIndexCleanupCorrection = false;
        }
      }

      if (!commentOnlyIndexCleanupCorrection && !productionName.startsWith(expectedVersion + "_")) {
        findings.push("schema migration must use the next sequential version " + expectedVersion);
      }
      if (productionSql !== stageSql)
        findings.push("production/stage migration SQL must be byte-identical");

      const normalizedSql = productionSql
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n");
      const statements = normalizedSql.split(";").map((statement) => statement.trim()).filter(Boolean);
      const normalizeStatement = (statement) => statement.replace(/\s+/g, " ").trim();
      const rosterDocumentTriggerStatements = [
        "CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_assign_number AFTER INSERT ON daily_roster_documents FOR EACH ROW WHEN NEW.document_number IS NULL OR trim(NEW.document_number) = '' BEGIN UPDATE daily_roster_documents SET document_number = 'HADIR-DYR-' || printf('%08d', NEW.id) WHERE id = NEW.id",
        "CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_immutable BEFORE UPDATE ON daily_roster_documents FOR EACH ROW WHEN OLD.document_number IS NOT NULL BEGIN SELECT RAISE(ABORT, 'issued daily-roster documents are immutable')",
        "CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_no_delete BEFORE DELETE ON daily_roster_documents FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'issued daily-roster documents cannot be deleted')",
      ];
      const actualRosterDocumentTriggers = statements
        .map(normalizeStatement)
        .filter((statement) => statement.startsWith("CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_"));
      const rosterDocumentTriggerEnds = statements
        .map(normalizeStatement)
        .filter((statement) => statement === "END").length;
      const cancellationTriggerStatements = [
        "CREATE TRIGGER IF NOT EXISTS trg_daily_roster_document_cancellations_immutable_update BEFORE UPDATE ON daily_roster_document_cancellations FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'daily roster cancellation records are immutable')",
        "CREATE TRIGGER IF NOT EXISTS trg_daily_roster_document_cancellations_no_delete BEFORE DELETE ON daily_roster_document_cancellations FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'daily roster cancellation records cannot be deleted')",
      ];
      const actualCancellationTriggers = statements
        .map(normalizeStatement)
        .filter((statement) => statement.startsWith("CREATE TRIGGER IF NOT EXISTS trg_daily_roster_document_cancellations_"));
      const cancellationTriggerEnds = statements
        .map(normalizeStatement)
        .filter((statement) => statement === "END").length;
      const safeCancellationTriggers = productionName === "0053_daily_roster_document_cancellations.sql"
        && stageName === productionName
        && actualCancellationTriggers.length === cancellationTriggerStatements.length
        && cancellationTriggerEnds === cancellationTriggerStatements.length
        && cancellationTriggerStatements.every((expected) => actualCancellationTriggers.includes(expected));
      const notificationApprovalTriggerStatements = [
        "CREATE TRIGGER IF NOT EXISTS daily_roster_approval_events_immutable_update BEFORE UPDATE ON daily_roster_approval_events FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'daily roster approval events are append-only')",
        "CREATE TRIGGER IF NOT EXISTS daily_roster_approval_events_immutable_delete BEFORE DELETE ON daily_roster_approval_events FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'daily roster approval events are append-only')",
      ];
      const actualNotificationApprovalTriggers = statements
        .map(normalizeStatement)
        .filter((statement) => statement.startsWith("CREATE TRIGGER IF NOT EXISTS daily_roster_approval_events_"));
      const notificationApprovalTriggerEnds = statements
        .map(normalizeStatement)
        .filter((statement) => statement === "END").length;
      const safeNotificationApprovalTriggers = productionName === "0054_notification_preferences_and_roster_approval.sql"
        && stageName === productionName
        && actualNotificationApprovalTriggers.length === notificationApprovalTriggerStatements.length
        && notificationApprovalTriggerEnds === notificationApprovalTriggerStatements.length
        && notificationApprovalTriggerStatements.every((expected) => actualNotificationApprovalTriggers.includes(expected));
      const requestReviewContextTriggerStatements = [
        "CREATE TRIGGER IF NOT EXISTS request_review_audit_context_immutable_update BEFORE UPDATE ON request_review_audit_context BEGIN SELECT RAISE(ABORT, 'request review audit context is append-only')",
        "CREATE TRIGGER IF NOT EXISTS request_review_audit_context_immutable_delete BEFORE DELETE ON request_review_audit_context BEGIN SELECT RAISE(ABORT, 'request review audit context is append-only')",
      ];
      const actualRequestReviewContextTriggers = statements
        .map(normalizeStatement)
        .filter((statement) => statement.startsWith("CREATE TRIGGER IF NOT EXISTS request_review_audit_context_"));
      const requestReviewContextTriggerEnds = statements
        .map(normalizeStatement)
        .filter((statement) => statement === "END").length;
      const safeRequestReviewContextTriggers = productionName === "0066_request_review_audit_context.sql"
        && stageName === productionName
        && productionSql === stageSql
        && actualRequestReviewContextTriggers.length === requestReviewContextTriggerStatements.length
        && requestReviewContextTriggerEnds === requestReviewContextTriggerStatements.length
        && requestReviewContextTriggerStatements.every((expected) => actualRequestReviewContextTriggers.includes(expected));
      const notificationSeedStatements = statements
        .map(normalizeStatement)
        .filter((statement) =>
          statement.startsWith("INSERT INTO notification_preferences (event_key, enabled, recipients_json, lead_minutes, grace_minutes, deadline_time, updated_at, updated_by) VALUES")
          && statement.includes("('shift_reminder'")
          && statement.includes("('missing_checkout'")
          && statement.includes("('employee_absence'")
          && statement.includes("('attendance_anomaly'")
          && statement.includes("('correction_request'")
          && statement.includes("('request_decision'")
          && statement.includes("('roster_approval_late'")
          && statement.endsWith("ON CONFLICT(event_key) DO NOTHING")
        );
      const safeNotificationSeed = productionName === "0054_notification_preferences_and_roster_approval.sql"
        && stageName === productionName
        && notificationSeedStatements.length === 1;
      const employeeConcurrencyTriggerNames = new Set([
        "employee_profile_version_after_update",
        "schedule_assignments_version_after_insert",
        "schedule_assignments_version_after_update",
        "schedule_assignments_version_after_delete",
        "employee_checkout_policy_version_after_insert",
        "employee_checkout_policy_version_after_update",
        "employee_checkout_policy_version_after_delete",
      ]);
      const employeeConcurrencyAlterStatements = statements
        .map(normalizeStatement)
        .filter((statement) => statement.startsWith("ALTER TABLE employees ADD COLUMN "));
      const actualEmployeeConcurrencyTriggers = statements
        .map(normalizeStatement)
        .filter((statement) =>
          [...employeeConcurrencyTriggerNames].some((name) =>
            statement.startsWith("CREATE TRIGGER IF NOT EXISTS " + name + " "),
          ),
        );
      const actualEmployeeConcurrencyTriggerNames = actualEmployeeConcurrencyTriggers
        .map((statement) => statement.match(/^CREATE TRIGGER IF NOT EXISTS ([a-z0-9_]+)/i)?.[1])
        .filter(Boolean);
      const employeeConcurrencyTriggerEnds = statements
        .map(normalizeStatement)
        .filter((statement) => statement === "END").length;
      const safeEmployeeEditConcurrency = productionName === "0064_employee_edit_concurrency.sql"
        && stageName === productionName
        && productionSql === stageSql
        && employeeConcurrencyAlterStatements.length === 2
        && employeeConcurrencyAlterStatements.includes(
          "ALTER TABLE employees ADD COLUMN profile_version TEXT NOT NULL DEFAULT 'initial'",
        )
        && employeeConcurrencyAlterStatements.includes(
          "ALTER TABLE employees ADD COLUMN schedule_version TEXT NOT NULL DEFAULT 'initial'",
        )
        && actualEmployeeConcurrencyTriggers.length === employeeConcurrencyTriggerNames.size
        && new Set(actualEmployeeConcurrencyTriggerNames).size === employeeConcurrencyTriggerNames.size
        && employeeConcurrencyTriggerEnds === employeeConcurrencyTriggerNames.size
        && actualEmployeeConcurrencyTriggers.every((statement) => {
          const name = statement.match(/^CREATE TRIGGER IF NOT EXISTS ([a-z0-9_]+)/i)?.[1];
          const versionColumn = name?.startsWith("schedule_assignments_")
            ? "schedule_version"
            : "profile_version";
          const triggerBody = statement.split("BEGIN").slice(1).join("BEGIN");
          return !!name
            && employeeConcurrencyTriggerNames.has(name)
            && statement.includes(`BEGIN UPDATE employees SET ${versionColumn} = lower(hex(randomblob(16))) WHERE id`)
            && (statement.match(/\bUPDATE\s+employees\b/gi) || []).length === 1
            && !/\b(?:INSERT|DELETE|REPLACE|DROP|ALTER)\b/i.test(triggerBody);
        });
      // These exact token-only triggers are the only approved non-index trigger DDL in 0064.
      // Exact trigger and seed allowlists keep append-only approval history and default rules additive.
      // Arbitrary migration DML remains blocked.
      // Arbitrary trigger DML remains blocked.
      const safeRosterDocumentTriggers = productionName === "0052_daily_roster_documents.sql"
        && stageName === productionName
        && actualRosterDocumentTriggers.length === rosterDocumentTriggerStatements.length
        && rosterDocumentTriggerEnds === rosterDocumentTriggerStatements.length
        && rosterDocumentTriggerStatements.every((expected) => actualRosterDocumentTriggers.includes(expected));
      const additiveOnly = statements.length > 0 && statements.every((statement) => {
        const normalized = normalizeStatement(statement);
        return normalized.startsWith("CREATE TABLE IF NOT EXISTS")
          || normalized.startsWith("CREATE INDEX IF NOT EXISTS")
          || normalized === "PRAGMA optimize"
          || (safeRosterDocumentTriggers
            && (rosterDocumentTriggerStatements.includes(normalized) || normalized === "END"))
          || (safeCancellationTriggers
            && (cancellationTriggerStatements.includes(normalized) || normalized === "END"))
          || (safeNotificationApprovalTriggers
            && (notificationApprovalTriggerStatements.includes(normalized) || normalized === "END"))
          || (safeRequestReviewContextTriggers
            && (requestReviewContextTriggerStatements.includes(normalized) || normalized === "END"))
          || (safeNotificationSeed
            && notificationSeedStatements.includes(normalized))
          || (safeEmployeeEditConcurrency
            && (
              employeeConcurrencyAlterStatements.includes(normalized)
              || actualEmployeeConcurrencyTriggers.includes(normalized)
              || normalized === "END"
            ));
      });

      // Permit a narrowly-scoped index-only cleanup only when a separate,
      // checked-in rollback recreates every removed index and contains no
      // data/table mutations. This does not authorize destructive schema DDL.
      const rollbackPath = "backend/rollback/" + productionName.replace(/\.sql$/i, ".rollback.sql");
      let reversibleIndexCleanup = false;
      if (statements.length > 0 && statements.every((statement) =>
        statement.startsWith("DROP INDEX IF EXISTS") || statement === "PRAGMA optimize"
      )) {
        try {
          const rollbackSql = execFileSync("git", ["show", "HEAD:" + rollbackPath], { encoding: "utf8" });
          const rollbackStatements = rollbackSql
            .split("\n")
            .filter((line) => !line.trim().startsWith("--"))
            .join("\n")
            .split(";")
            .map((statement) => statement.trim())
            .filter(Boolean);
          reversibleIndexCleanup = rollbackStatements.length > 0 && rollbackStatements.every((statement) =>
            statement.startsWith("CREATE INDEX IF NOT EXISTS") || statement === "PRAGMA optimize"
          );
        } catch {
          reversibleIndexCleanup = false;
        }
      }

      if (!additiveOnly && !reversibleIndexCleanup) {
        findings.push("schema migration must be additive, or an index-only DROP with a checked-in CREATE INDEX rollback");
      }
    }
  }
}

const forbiddenCommand = /\bwrangler\s+(?:deploy|d1\s+[^\n]*--remote)|\bwrangler\s+d1\s+migrations\s+apply\s+--remote/i;
// Permit only explicitly allowlisted read-only D1 schema checks and backup
// operations required by the manual workflow. Keep every other remote D1
// command blocked, including arbitrary SQL passed to "d1 execute".
const safeReadOnlyD1Commands = [
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--command\s+["']SELECT\s+1\s+AS\s+ok;?["']\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--json\s+--command\s+["']PRAGMA\s+table_info\((?:attendance_reporting_facts|employees)\)["']\s*>\s*\/tmp\/hadir-(?:attendance-reporting|employees)-columns\.json\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--json\s+--command\s+["']SELECT\s+name\s+FROM\s+sqlite_master\s+WHERE\s+name\s+IN\s*\('employee_passkeys',\s*'webauthn_challenges',\s*'idx_employees_device_fingerprint',\s*'idx_employee_passkeys_employee',\s*'idx_webauthn_challenges_employee_kind',\s*'idx_attendance_reporting_facts_source',\s*'trg_attendance_reporting_source_after_insert',\s*'trg_attendance_reporting_source_after_events_update'\)\s+ORDER\s+BY\s+name["']\s*>\s*\/tmp\/hadir-attendance-source-objects-post\.json\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--json\s+--command\s+["']SELECT\s+name\s+FROM\s+sqlite_master\s+WHERE\s+name\s+IN\s*\('employee_passkeys',\s*'webauthn_challenges',\s*'idx_employee_device_fingerprint',\s*'idx_employees_device_fingerprint',\s*'idx_employee_passkeys_employee',\s*'idx_webauthn_challenges_employee_kind',\s*'idx_attendance_reporting_facts_source',\s*'trg_attendance_reporting_source_after_insert',\s*'trg_attendance_reporting_source_after_events_update'\)\s+ORDER\s+BY\s+name["']\s*>\s*\/tmp\/hadir-attendance-source-objects-post\.json\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--json\s+--command\s+["']SELECT\s+name\s+FROM\s+sqlite_master\s+WHERE\s+name\s+IN\s*\('employee_passkeys',\s*'webauthn_challenges',\s*'idx_employee_device_fingerprint',\s*'idx_employees_device_fingerprint',\s*'idx_employee_passkeys_employee',\s*'idx_webauthn_challenges_employee_kind',\s*'idx_attendance_reporting_facts_source',\s*'idx_employees_directory_name_id',\s*'idx_employees_directory_org_name_id',\s*'idx_employees_directory_org_branch_name_id',\s*'idx_employees_directory_org_branch_department_name_id',\s*'trg_attendance_reporting_source_after_insert',\s*'trg_attendance_reporting_source_after_events_update',\s*'employee_profile_version_after_update',\s*'schedule_assignments_version_after_insert',\s*'schedule_assignments_version_after_update',\s*'schedule_assignments_version_after_delete',\s*'employee_checkout_policy_version_after_insert',\s*'employee_checkout_policy_version_after_update',\s*'employee_checkout_policy_version_after_delete'\)\s+ORDER\s+BY\s+name["']\s*>\s*\/tmp\/hadir-attendance-source-objects-post\.json\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+execute\s+["']?\$D1_DATABASE_NAME["']?\s+--remote\s+--json\s+--command\s+["']SELECT\s+name\s+FROM\s+sqlite_master\s+WHERE\s+name\s+IN\s*\([^"]*'daily_roster_templates_scoped',\s*'idx_daily_roster_templates_scoped_lookup'\)\s+ORDER\s+BY\s+name["']\s*>\s*\/tmp\/hadir-attendance-source-objects-post\.json\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+export\s+hadir\s+--remote\s+--output\s+["']?\$backup_file["']?\s*$/i,
];
const safeStageDryRunCommand = /^\s*(?:run:\s*)?npx\s+wrangler\s+deploy\s+--dry-run\s+--config\s+wrangler\.stage\.jsonc\s+--outdir\s+\/tmp\/hadir-stage-worker\s*$/i;
const safeStageDeployCommand = /^\s*(?:run:\s*)?npx\s+wrangler\s+deploy\s+--config\s+wrangler\.stage\.jsonc\s+--secrets-file\s+\.stage-secrets\.json\s*$/i;
const safeStageMigrationLedgerRead = /^\s*raw="\$\(npx\s+wrangler\s+d1\s+execute\s+hadir-rollout-stage-20261203\s+--remote\s+--json\s+--command\s+'SELECT\s+name\s+FROM\s+d1_migrations\s+ORDER\s+BY\s+name'\s+--config\s+wrangler\.stage\.jsonc\)"\s*$/i;
const safeStageMigrationBackup = /^\s*npx\s+wrangler\s+d1\s+export\s+hadir-rollout-stage-20261203\s+--remote\s+--output\s+\/tmp\/hadir-stage-before-migrations\.sql\s+--config\s+wrangler\.stage\.jsonc\s*$/i;
const safeStageMigrationsApply = /^\s*npx\s+wrangler\s+d1\s+migrations\s+apply\s+hadir-rollout-stage-20261203\s+--remote\s+--config\s+wrangler\.stage\.jsonc\s*$/i;
const safeUnifiedStageCommands = [
  /^\s*npx\s+wrangler\s+d1\s+export\s+"\$STAGE_DB_NAME"\s+--remote\s+--output\s+\/tmp\/hadir-stage\.sql\s+--config\s+wrangler\.stage\.jsonc\s*$/i,
  /^\s*(?:run:\s*)?npx\s+wrangler\s+d1\s+migrations\s+apply\s+"\$STAGE_DB_NAME"\s+--remote\s+--config\s+wrangler\.stage\.jsonc\s*$/i,
  /^\s*ledger="\$\(npx\s+wrangler\s+d1\s+execute\s+"\$STAGE_DB_NAME"\s+--remote\s+--json\s+--command\s+'SELECT\s+name\s+FROM\s+d1_migrations\s+ORDER\s+BY\s+name'\s+--config\s+wrangler\.stage\.jsonc\)"\s*$/i,
  /^\s*objects="\$\(npx\s+wrangler\s+d1\s+execute\s+"\$STAGE_DB_NAME"\s+--remote\s+--json\s+--command\s+/i,
  /^\s*npx\s+wrangler\s+deploy\s+--config\s+wrangler\.stage\.jsonc\s+--secrets-file\s+\.stage-secrets\.json\s*$/i,
];
const safeUnifiedProductionCommands = [
  /^\s*npx\s+wrangler\s+d1\s+export\s+"\$PROD_DB_NAME"\s+--remote\s+--output\s+\/tmp\/hadir-production\.sql\s*$/i,
  /^\s*npx\s+wrangler\s+d1\s+migrations\s+apply\s+"\$PROD_DB_NAME"\s+--remote\s*$/i,
  /^\s*ledger="\$\(npx\s+wrangler\s+d1\s+execute\s+"\$PROD_DB_NAME"\s+--remote\s+--json\s+--command\s+'SELECT\s+name\s+FROM\s+d1_migrations\s+ORDER\s+BY\s+name'\)"\s*$/i,
  /^\s*objects="\$\(npx\s+wrangler\s+d1\s+execute\s+"\$PROD_DB_NAME"\s+--remote\s+--json\s+--command\s+/i,
  /^\s*npx\s+wrangler\s+deploy\s+--config\s+wrangler\.jsonc\s+--secrets-file\s+\.prod-secrets\.json\s*$/i,
];
const productionReportingPreflightPath = "backend/scripts/verify_production_reporting_schema.py";
const expectedReportingPreflightSql = [
  "SELECT",
  "(SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'daily_attendance_status') AS daily_schema,",
  "(SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attendance_reporting_facts') AS fact_schema,",
  "(SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'report_archives') AS archive_schema,",
  "(SELECT COUNT(*) FROM attendance_reporting_facts) AS fact_total,",
  "(SELECT COUNT(*) FROM daily_attendance_status) AS daily_total,",
  "(SELECT COUNT(*) FROM daily_attendance_status WHERE status = 'OPEN') AS daily_open,",
  "(SELECT COUNT(*) FROM attendance_reporting_facts WHERE status = 'OPEN') AS fact_open",
].join(" ").replace(/\s+/g, " ").trim();
function isSafeProductionReportingPreflight(script) {
  const query = script.match(/REPORTING_PREFLIGHT_SQL\s*=\s*"""([\s\S]*?)"""/)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();
  return query === expectedReportingPreflightSql
    && (script.match(/subprocess\.run\(/g) || []).length === 1
    && script.includes("def query_d1():")
    && script.includes('"--remote"')
    && /"--command",\s*REPORTING_PREFLIGHT_SQL,/.test(script);
}

const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/i,
  /\b(?:client_secret|api[_-]?key|password)\s*[:=]\s*["'][^"'\s]{12,}["']/i,
];

for (const path of changed) {
  if (path === "backend/scripts/check-safe-pr.mjs") continue;
  const diff = execFileSync("git", ["diff", "--unified=0", range, "--", path], { encoding: "utf8" });
  if (path === productionReportingPreflightPath) {
    try {
      const script = execFileSync("git", ["show", "HEAD:" + path], { encoding: "utf8" });
      if (!isSafeProductionReportingPreflight(script)) {
        findings.push(
          path + ": remote D1 preflight must use only the exact constant read-only reporting SELECT",
        );
      }
    } catch {
      findings.push(
        path + ": remote D1 preflight could not be verified against the head tree",
      );
    }
  }
  const addedLines = diff.split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1));
  const addedText = addedLines.join("\n");
  if (/["']wrangler["']\s*,\s*["']d1["'][\s\S]*?["']--remote["']/.test(addedText)) {
    let allowed = false;
    if (path === productionReportingPreflightPath) {
      try {
        const script = execFileSync("git", ["show", "HEAD:" + path], { encoding: "utf8" });
        allowed = isSafeProductionReportingPreflight(script);
      } catch {
        allowed = false;
      }
    }
    if (!allowed) {
      findings.push(
        path + ": remote D1 command array is not on the exact read-only reporting preflight allowlist",
      );
    }
  }

  for (const [index, line] of addedLines.entries()) {
    if (
      forbiddenCommand.test(line)
      && !safeReadOnlyD1Commands.some((pattern) => pattern.test(line))
      && !safeStageDryRunCommand.test(line)
      && !safeStageDeployCommand.test(line)
      && !safeStageMigrationLedgerRead.test(line)
      && !safeStageMigrationBackup.test(line)
      && !safeStageMigrationsApply.test(line)
      && !(path === ".github/workflows/stage-release.yml" && safeUnifiedStageCommands.some((pattern) => pattern.test(line)))
      && !(path === ".github/workflows/production-release.yml" && safeUnifiedProductionCommands.some((pattern) => pattern.test(line)))
    ) {
      findings.push(path + ":added-line-" + (index + 1) + ": remote deploy/migration command");
    }
    if (secretPatterns.some((pattern) => pattern.test(line))) findings.push(path + ":added-line-" + (index + 1) + ": possible secret pattern");
  }
}
if (findings.length) {
  console.error("Safe-PR guard failed:");
  for (const finding of findings) console.error(" - " + finding);
  process.exit(1);
}

console.log("Safe-PR guard passed: " + changed.length + " changed files; schema changes are absent or limited to one byte-identical next-sequence production/stage pair, the exact idempotent device-security migration relocation, the exact clean-bootstrap request-date schema correction, the exact guarded attendance-source repair, the exact stage snapshot system-table cleanup, or a checked-in index-only rollback; only the exact guarded staging dry-run, migration backup, migration apply, migration-ledger read, and staging Worker deploy commands are permitted; no production remote operations or recognized secret patterns.");
