/**
 * Minimal D1-compatible adapter over Node's built-in SQLite module. It runs the
 * real migration SQL and the real repository code, so triggers, UNIQUE
 * constraints and transactions behave as they do in D1/SQLite.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

type Row = Record<string, unknown>;

function normaliseParams(params: unknown[]): unknown[] {
  return params.map((value) => (value === undefined ? null : value));
}

class TestStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...params: unknown[]): TestStatement {
    return new TestStatement(this.db, this.sql, params);
  }

  async first<T = Row>(): Promise<T | null> {
    const statement = this.db.prepare(this.sql);
    const row = statement.get(...(normaliseParams(this.params) as any[]));
    return (row as T) || null;
  }

  async all<T = Row>(): Promise<{ results: T[]; success: true; meta: Record<string, unknown> }> {
    const statement = this.db.prepare(this.sql);
    const rows = statement.all(...(normaliseParams(this.params) as any[]));
    return { results: rows as T[], success: true, meta: {} };
  }

  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    const statement = this.db.prepare(this.sql);
    const result = statement.run(...(normaliseParams(this.params) as any[]));
    return {
      success: true,
      meta: { changes: Number(result.changes || 0), last_row_id: Number(result.lastInsertRowid || 0) },
    };
  }
}

export class TestD1 {
  readonly db: DatabaseSync;
  private batchTail: Promise<void> = Promise.resolve();

  constructor(options: {
    includeLegacyReviewColumns?: boolean;
    allowInactiveEmployeeStatus?: boolean;
  } = {}) {
    this.db = new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.exec(`
      CREATE TABLE IF NOT EXISTS attendance (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        job_number TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('check-in','check-out')),
        timestamp TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        distance_meters REAL NOT NULL,
        device_id TEXT NOT NULL,
        ip TEXT NOT NULL,
        qr_code TEXT NOT NULL,
        location_id TEXT
      );
    `);
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0017_attendance_challenges.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0029_enterprise_attendance_engine.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0030_hr_leave_foundation.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0033_hr_leave_attachments.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0034_hr_approval_delegation_escalation.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0037_hr_leave_completion.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0038_employee_lifecycle_immutable.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0039_hr_leave_attachment_retention.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0040_attendance_challenge_idempotency.sql"), "utf8"));
    this.exec(readFileSync(resolve(process.cwd(), "migrations/0041_settings_audit_log.sql"), "utf8"));
    this.exec(`
      CREATE TABLE IF NOT EXISTS admin_accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        organization_id TEXT,
        branch_id TEXT,
        department_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        job_number TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        pin_hash TEXT,
        role TEXT NOT NULL DEFAULT 'staff',
        job_role TEXT,
        specialties_json TEXT NOT NULL DEFAULT '[]',
        device_id TEXT,
        device_label TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (
          status IN (
            'active',
            'suspended'
            ${options.allowInactiveEmployeeStatus ? ", 'inactive'" : ""}
          )
        ),
        location_id TEXT,
        organization_id TEXT,
        branch_id TEXT,
        department_id TEXT,
        schedule_type TEXT NOT NULL DEFAULT 'ADMIN',
        rotation_start_date TEXT,
        work_start_time TEXT,
        work_end_time TEXT,
        grace_period_minutes INTEGER NOT NULL DEFAULT 10,
        rotation_days_on INTEGER,
        rotation_days_off INTEGER,
        rotation_daily_attendance_enabled INTEGER NOT NULL DEFAULT 0,
        rotation_daily_attendance_time TEXT,
        rotation_daily_attendance_grace_minutes INTEGER,
        is_vip INTEGER NOT NULL DEFAULT 0,
        auto_check_in INTEGER NOT NULL DEFAULT 0,
        auto_check_out INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        work_days_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS escape_events (
        employee_id TEXT NOT NULL,
        status TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        job_number TEXT NOT NULL,
        type TEXT NOT NULL,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT
        ${options.includeLegacyReviewColumns ? ", reviewed_at TEXT, reviewed_by TEXT" : ""}
      );
      CREATE TABLE IF NOT EXISTS official_holidays (
        country_code TEXT NOT NULL,
        holiday_date TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'public',
        year INTEGER NOT NULL,
        source_version TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (country_code, holiday_date)
      );
    `);
    // Derived attendance tables mirror the production migrations used by
    // request creation and professional attendance fact refresh.
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0004_daily_attendance_status.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0012_daily_attendance_status_open.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0017_daily_attendance_status_escaped_repair.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0018_repair_daily_attendance_status_constraint.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0011_professional_attendance_reporting.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0012_professional_reporting_snapshots.sql"),
        "utf8",
      ),
    );
    // Apply the same additive request audit migration used by production.
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0042_requests_review_audit.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0043_permission_time_intervals.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0044_attendance_excused_minutes.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0045_hr_request_event_immutability.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0046_hr_approval_delegation_history.sql"),
        "utf8",
      ),
    );
    this.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        recipient_id TEXT NOT NULL DEFAULT '',
        user_id TEXT,
        type TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        severity TEXT NOT NULL DEFAULT 'info',
        read_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    this.exec(`
      CREATE TABLE IF NOT EXISTS employee_checkout_policies (
        employee_id TEXT PRIMARY KEY,
        early_checkout_minutes INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `);
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0047_durable_notification_outbox.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0048_attendance_derivative_rebuild_queue.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0049_daily_roster_assignments.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0052_daily_roster_documents.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0053_daily_roster_document_cancellations.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0054_notification_preferences_and_roster_approval.sql"),
        "utf8",
      ),
    );
    this.exec("ALTER TABLE employees ADD COLUMN avatar TEXT");
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0062_attendance_derivative_queue_recovery.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0063_profile_image_cleanup_queue.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0064_employee_edit_concurrency.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0065_daily_roster_templates_scope.sql"),
        "utf8",
      ),
    );
    this.exec(
      readFileSync(
        resolve(process.cwd(), "migrations/0066_request_review_audit_context.sql"),
        "utf8",
      ),
    );
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): TestStatement {
    return new TestStatement(this.db, sql);
  }

  async batch(
    statements: TestStatement[],
  ): Promise<
    Array<{ success: true; meta: { changes: number; last_row_id: number } }>
  > {
    // D1 serializes transactional batches. Mirror that behavior in the
    // in-memory adapter so concurrent test calls cannot overlap BEGIN/COMMIT.
    const previousBatch = this.batchTail;
    let releaseBatch!: () => void;
    this.batchTail = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    await previousBatch;

    let transactionStarted = false;
    try {
      this.db.exec("BEGIN");
      transactionStarted = true;
      const results: Array<{
        success: true;
        meta: { changes: number; last_row_id: number };
      }> = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      this.db.exec("COMMIT");
      transactionStarted = false;
      return results;
    } catch (error) {
      if (transactionStarted) this.db.exec("ROLLBACK");
      throw error;
    } finally {
      releaseBatch();
    }
  }
}

export function createTestDb(
  options: {
    includeLegacyReviewColumns?: boolean;
    allowInactiveEmployeeStatus?: boolean;
  } = {},
): { DB: TestD1; d1: TestD1 } {
  const d1 = new TestD1(options);
  return { DB: d1, d1 };
}
