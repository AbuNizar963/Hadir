import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { resetSystemData, buildResetPlan, rollForwardRotationStartDate } from "../../src/test-data-reset";

type Params = unknown[];

class MemoryStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: Params = [],
  ) {}

  bind(...params: unknown[]) {
    return new MemoryStatement(this.db, this.sql, params);
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...(this.params as any[])) as T) || null;
  }

  async all<T = Record<string, unknown>>() {
    return {
      results: this.db.prepare(this.sql).all(...(this.params as any[])) as T[],
    };
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...(this.params as any[]));
    return { meta: { changes: Number(result.changes || 0) } };
  }
}

class MemoryD1 {
  readonly db = new DatabaseSync(":memory:");

  constructor() {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE admin_accounts (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, password_hash TEXT NOT NULL,
        name TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL,
        organization_id TEXT, branch_id TEXT, department_id TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE branches (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id)
      );
      CREATE TABLE departments (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id),
        branch_id TEXT REFERENCES branches(id)
      );
      CREATE TABLE employees (
        id TEXT PRIMARY KEY, job_number TEXT NOT NULL, name TEXT NOT NULL,
        organization_id TEXT, branch_id TEXT, department_id TEXT, location_id TEXT,
        schedule_type TEXT NOT NULL DEFAULT 'ADMIN', rotation_start_date TEXT,
        rotation_days_on INTEGER, rotation_days_off INTEGER
      );
      CREATE TABLE schedule_assignments (
        id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, effective_from TEXT NOT NULL,
        effective_to TEXT, schedule_json TEXT NOT NULL, policy_version TEXT NOT NULL,
        created_at TEXT NOT NULL, created_by TEXT NOT NULL, reason TEXT NOT NULL, supersedes_id TEXT
      );
      CREATE TABLE attendance (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id),
        event TEXT NOT NULL
      );
      CREATE TABLE employee_checkout_policies (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id),
        policy TEXT NOT NULL
      );
      CREATE TABLE employee_passkeys (
        id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id)
      );
      CREATE TABLE employee_webauthn_credentials (
        id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id)
      );
      CREATE TABLE auth_sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_type TEXT NOT NULL,
        role TEXT NOT NULL, token_hash TEXT NOT NULL, created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL, revoked_at TEXT
      );
      CREATE TABLE push_subscriptions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE locations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE enterprise_policies (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE holiday_countries (code TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE official_holidays (
        country_code TEXT NOT NULL, holiday_date TEXT NOT NULL,
        name TEXT NOT NULL, PRIMARY KEY(country_code, holiday_date)
      );
      CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB);
      CREATE TABLE report_archives (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE notifications (id TEXT PRIMARY KEY, recipient_id TEXT NOT NULL);
    `);
  }

  prepare(sql: string) {
    return new MemoryStatement(this.db, sql);
  }

  async batch(statements: MemoryStatement[]) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

class MemoryR2 {
  objects: string[];

  constructor(keys: string[]) {
    this.objects = [...keys];
  }

  async list(options: { prefix?: string; cursor?: string; limit?: number }) {
    const matching = this.objects.filter((key) =>
      options.prefix ? key.startsWith(options.prefix) : true,
    );
    const offset = Number(options.cursor || 0);
    const limit = options.limit || 1000;
    const page = matching.slice(offset, offset + limit);
    const next = offset + page.length;
    return {
      objects: page.map((key) => ({ key })),
      truncated: next < matching.length,
      cursor: next < matching.length ? String(next) : undefined,
    };
  }

  async delete(keys: string[]) {
    const removed = new Set(keys);
    this.objects = this.objects.filter((key) => !removed.has(key));
  }
}

function seed(db: MemoryD1) {
  db.db.exec(`
    INSERT INTO organizations(id,name) VALUES ('org-owner','Owner org'),('org-other','Other org');
    INSERT INTO branches(id,organization_id) VALUES ('branch-owner','org-owner'),('branch-other','org-other');
    INSERT INTO departments(id,organization_id,branch_id) VALUES ('dept-owner','org-owner','branch-owner'),('dept-other','org-other','branch-other');
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES
      ('owner-1','owner','owner-hash','Owner','owner',1,'org-owner','branch-owner','dept-owner','2026-01-01'),
      ('manager-1','manager','manager-hash','Manager','manager',1,'org-other','branch-other','dept-other','2026-01-02');
    INSERT INTO employees(id,job_number,name,organization_id,branch_id,department_id,location_id,schedule_type,rotation_start_date,rotation_days_on,rotation_days_off)
      VALUES ('employee-1','100','Employee','org-other','branch-other','dept-other','location-1','ROTATION','2026-12-01',4,4);
    INSERT INTO schedule_assignments(id,employee_id,effective_from,effective_to,schedule_json,policy_version,created_at,created_by,reason)
      VALUES ('rotation-assignment-1','employee-1','2026-01-01',NULL,'{"kind":"ROTATION","workDays":[],"segments":[],"rotation":{"anchorDate":"2026-12-01","onDays":4,"offDays":4,"startTime":"08:00","shiftDurationMinutes":480}}','p1','2026-01-01','owner','initial');
    INSERT INTO attendance(id,employee_id,event) VALUES ('attendance-1','employee-1','check-in');
    INSERT INTO employee_checkout_policies(id,employee_id,policy)
      VALUES ('checkout-1','employee-1','policy');
    INSERT INTO employee_passkeys(id,employee_id) VALUES ('passkey-1','employee-1');
    INSERT INTO employee_webauthn_credentials(id,employee_id) VALUES ('credential-1','employee-1');
    INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at)
      VALUES
      ('owner-session','owner-1','admin','owner','owner-token','2026-01-01','2026-01-01'),
      ('manager-session','manager-1','admin','manager','manager-token','2026-01-01','2026-01-01'),
      ('employee-session','employee-1','employee','staff','employee-token','2026-01-01','2026-01-01');
    INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,updated_at)
      VALUES
      ('owner-push','owner-1','owner-endpoint','p','a','2026-01-01','2026-01-01'),
      ('employee-push','employee-1','employee-endpoint','p','a','2026-01-01','2026-01-01');
    INSERT INTO settings(key,value)
      VALUES ('brandLogo','logo-data'),('report.monthly','report-data');
    INSERT INTO locations(id,name) VALUES ('main','Headquarters'),('location-1','Secondary');
    INSERT INTO enterprise_policies(id,value) VALUES ('policy-1','work');
    INSERT INTO holiday_countries(code,name) VALUES ('NL','Netherlands');
    INSERT INTO official_holidays(country_code,holiday_date,name) VALUES ('NL','2026-01-01','New Year');
    INSERT INTO d1_migrations(id,name) VALUES (1,'001_initial.sql');
    INSERT INTO _cf_KV(key,value) VALUES ('system','value');
    INSERT INTO report_archives(id,name) VALUES ('report-1','Monthly report');
    INSERT INTO notifications(id,recipient_id) VALUES ('notification-1','employee-1');
  `);
}

test("operational reset preserves the owner, employees, work policies and core configuration", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const profileImages = new MemoryR2([
    "employees/employee-1.webp",
    "company/logo-current.webp",
    "reports/monthly.xlsx",
  ]);
  const leaveAttachments = new MemoryR2(["leave/request-1.pdf"]);
  const reportArchives = new MemoryR2(["archive/report-1.zip"]);

  const result = await resetSystemData(
    {
      DB: d1 as any,
      PROFILE_IMAGES: profileImages as any,
      LEAVE_ATTACHMENTS: leaveAttachments as any,
      REPORT_ARCHIVES: reportArchives as any,
    },
    "operational",
    "owner-1",
  );

  assert.equal(result.ok, true);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employees").get()?.n, 1);
  const resetDay = String(d1.db.prepare("SELECT value FROM settings WHERE key='operational.reset_from_day'").get()?.value || "");
  const shiftedAnchor = String(d1.db.prepare("SELECT rotation_start_date FROM employees WHERE id='employee-1'").get()?.rotation_start_date || "");
  assert.ok(shiftedAnchor >= resetDay);
  assert.equal((Date.parse(shiftedAnchor + "T00:00:00Z") - Date.parse("2026-12-01T00:00:00Z")) / 86_400_000 % 8, 0);
  assert.ok(d1.db.prepare("SELECT value FROM settings WHERE key='operational.reset_at'").get()?.value);
  const assignmentRows = d1.db.prepare("SELECT id,effective_from AS fromDay,effective_to AS toDay,schedule_json AS scheduleJson FROM schedule_assignments ORDER BY effective_from").all() as any[];
  assert.equal(assignmentRows.length, 2);
  assert.equal(assignmentRows[0].toDay, new Date(Date.parse(resetDay + "T00:00:00Z") - 86_400_000).toISOString().slice(0,10));
  assert.equal(assignmentRows[1].fromDay, resetDay);
  const expectedAnchor = rollForwardRotationStartDate("2026-12-01", 4, 4, resetDay);
  assert.ok(expectedAnchor);
  assert.equal(shiftedAnchor, expectedAnchor);
  assert.equal(JSON.parse(assignmentRows[1].scheduleJson).rotation.anchorDate, expectedAnchor);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM admin_accounts").get()?.n, 2);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM notifications").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employee_checkout_policies").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employee_passkeys").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key='brandLogo'").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'report.%'").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id='owner-1'").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id<>'owner-1'").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id='owner-1'").get()?.n, 1);
  assert.equal(profileImages.objects.includes("employees/employee-1.webp"), true);
  assert.equal(profileImages.objects.includes("company/logo-current.webp"), true);
  assert.equal(profileImages.objects.includes("reports/monthly.xlsx"), false);
  assert.equal(leaveAttachments.objects.length, 0);
  assert.equal(reportArchives.objects.length, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM d1_migrations").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM _cf_KV").get()?.n, 1);
});

test("full reset preserves only the active owner account and its scope references", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  d1.db.exec("CREATE TRIGGER trg_locations_reassign_on_delete BEFORE DELETE ON locations WHEN OLD.id <> 'main' BEGIN UPDATE employees SET location_id = 'main' WHERE location_id = OLD.id; END; CREATE TRIGGER trg_locations_protect_main_delete BEFORE DELETE ON locations WHEN OLD.id = 'main' BEGIN SELECT RAISE(ABORT, 'MAIN_LOCATION_PROTECTED'); END;");
  const profileImages = new MemoryR2([
    "employees/employee-1.webp",
    "company/logo-current.webp",
  ]);
  const leaveAttachments = new MemoryR2(["leave/request-1.pdf"]);
  const reportArchives = new MemoryR2(["archive/report-1.zip"]);

  const result = await resetSystemData(
    {
      DB: d1 as any,
      PROFILE_IMAGES: profileImages as any,
      LEAVE_ATTACHMENTS: leaveAttachments as any,
      REPORT_ARCHIVES: reportArchives as any,
    },
    "full",
    "owner-1",
  );

  assert.equal(result.ok, true);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM admin_accounts").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT id FROM admin_accounts").get()?.id, "owner-1");
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employees").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employee_checkout_policies").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM settings").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM locations").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT id FROM locations").get()?.id, "main");
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM organizations").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT id FROM organizations").get()?.id, "org-owner");
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM branches").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM departments").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id='owner-1'").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM d1_migrations").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM holiday_countries").get()?.n, 1);
  assert.equal(profileImages.objects.length, 0);
  assert.equal(leaveAttachments.objects.length, 0);
  assert.equal(reportArchives.objects.length, 0);
});

test("failed D1 batch rolls back every table and does not start R2 cleanup", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  d1.db.exec(`
    CREATE TRIGGER reject_attendance_delete
    BEFORE DELETE ON attendance
    BEGIN SELECT RAISE(ABORT, 'RESET_TEST_ABORT'); END;
  `);
  const profileImages = new MemoryR2(["reports/monthly.xlsx"]);

  await assert.rejects(
    resetSystemData(
      {
        DB: d1 as any,
        PROFILE_IMAGES: profileImages as any,
        LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
        REPORT_ARCHIVES: new MemoryR2([]) as any,
      },
      "operational",
      "owner-1",
    ),
    /RESET_TEST_ABORT/,
  );

  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM notifications").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key='report.monthly'").get()?.n, 1);
  assert.deepEqual(profileImages.objects, ["reports/monthly.xlsx"]);
});

test("R2 binding preflight prevents D1 deletion when a required bucket is missing", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const profileImages = new MemoryR2(["reports/monthly.xlsx"]);

  await assert.rejects(
    resetSystemData(
      { DB: d1 as any, PROFILE_IMAGES: profileImages as any },
      "operational",
      "owner-1",
    ),
    /RESET_R2_BUCKET_BINDING_MISSING:leaveAttachments/,
  );

  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM notifications").get()?.n, 1);
  assert.deepEqual(profileImages.objects, ["reports/monthly.xlsx"]);
});

test("operational and full resets preserve append-only historical tables", async () => {
  const immutableTables = [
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
  ];

  for (const mode of ["operational", "full"] as const) {
    const d1 = new MemoryD1();
    seed(d1);
    for (const table of immutableTables) {
      d1.db.exec(`CREATE TABLE "${table}" (id TEXT PRIMARY KEY, detail TEXT NOT NULL)`);
      d1.db.exec(`CREATE TRIGGER "protect_${table}_delete" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, 'IMMUTABLE_HISTORY'); END`);
      d1.db.prepare(`INSERT INTO "${table}" (id, detail) VALUES (?, ?)`).run("history-1", "retained");
    }

    const result = await resetSystemData(
      {
        DB: d1 as any,
        PROFILE_IMAGES: new MemoryR2([]) as any,
        LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
        REPORT_ARCHIVES: new MemoryR2([]) as any,
      },
      mode,
      "owner-1",
    );

    assert.equal(result.ok, true, `${mode} reset should succeed with immutable history present`);
    for (const table of immutableTables) {
      assert.equal(
        d1.db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()?.n,
        1,
        `${mode} reset must preserve ${table}`,
      );
      assert.ok(result.preserved.includes(table), `${table} should be reported as preserved`);
    }
  }
});

test("delete planner orders child tables before parents and retains schema metadata", () => {
  const operations = buildResetPlan(
    ["employees", "attendance", "d1_migrations", "admin_accounts"],
    "full",
    "owner-1",
    { organization_id: null, branch_id: null, department_id: null },
    [{ child: "attendance", parent: "employees" }],
  );
  const names = operations.map((operation) => operation.table);
  assert.ok(names.indexOf("attendance") < names.indexOf("employees"));
  assert.equal(names.includes("d1_migrations"), false);
  assert.equal(operations.find((operation) => operation.table === "admin_accounts")?.sql,
    'DELETE FROM "admin_accounts" WHERE id <> ?');
});


test("sqlite_master authorization failure leaves D1 and R2 untouched", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const baseProfile = new MemoryR2(["reports/monthly.xlsx"]);
  const failingDb = {
    prepare(sql: string) {
      if (sql.includes("sqlite_master")) throw new Error("SQLITE_AUTH");
      return d1.prepare(sql);
    },
    batch: d1.batch.bind(d1),
  };

  await assert.rejects(
    resetSystemData({
      DB: failingDb as any,
      PROFILE_IMAGES: baseProfile as any,
      LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
      REPORT_ARCHIVES: new MemoryR2([]) as any,
    }, "operational", "owner-1"),
    /SQLITE_AUTH/,
  );

  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 1);
  assert.deepEqual(baseProfile.objects, ["reports/monthly.xlsx"]);
});

test("R2 preflight denial prevents the D1 batch from starting", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const deniedBucket = {
    async list() { throw new Error("R2_ACCESS_DENIED"); },
    async delete() { throw new Error("must not delete"); },
  };

  await assert.rejects(
    resetSystemData({
      DB: d1 as any,
      PROFILE_IMAGES: deniedBucket as any,
      LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
      REPORT_ARCHIVES: new MemoryR2([]) as any,
    }, "operational", "owner-1"),
    /RESET_R2_PREFLIGHT_FAILED/,
  );

  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 1);
});

test("R2 delete failure is reported as partial after committed D1 work", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const backingBucket = new MemoryR2(["reports/monthly.xlsx"]);
  const failingDeleteBucket = {
    list: backingBucket.list.bind(backingBucket),
    async delete() { throw new Error("R2_ACCESS_DENIED"); },
  };

  const result = await resetSystemData({
    DB: d1 as any,
    PROFILE_IMAGES: failingDeleteBucket as any,
    LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
    REPORT_ARCHIVES: new MemoryR2([]) as any,
  }, "operational", "owner-1");

  assert.equal(result.ok, false);
  assert.ok(result.warnings.length > 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 0);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM employees").get()?.n, 1);
});


test("reset reports independently timed D1 and R2 phases without row payloads", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const phases: Array<{ phase: string; operation: string; durationMs: number; outcome: string }> = [];

  await resetSystemData({
    DB: d1 as any,
    PROFILE_IMAGES: new MemoryR2(["reports/monthly.xlsx"]) as any,
    LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
    REPORT_ARCHIVES: new MemoryR2([]) as any,
  }, "operational", "owner-1", (metric) => phases.push(metric));

  for (const phase of ["owner.verify", "d1.preflight", "d1.schema", "d1.foreign_keys", "r2.preflight", "d1.batch", "d1.postflight", "r2.delete"]) {
    assert.ok(phases.some((entry) => entry.phase === phase), `missing phase ${phase}`);
  }
  assert.ok(phases.every((entry) => entry.durationMs >= 0));
  assert.ok(phases.every((entry) => !("sql" in entry) && !("bindings" in entry)));
});


test("Cloudflare internal tables are excluded before foreign-key metadata inspection", async () => {
  const d1 = new MemoryD1();
  seed(d1);
  const inspected: string[] = [];
  const cloudflareD1 = {
    prepare(sql: string) {
      const match = sql.match(/^PRAGMA foreign_key_list\("([^"]+)"\)$/i);
      if (match) {
        inspected.push(match[1]);
        if (match[1].startsWith("_cf_")) throw new Error("SQLITE_AUTH");
      }
      return d1.prepare(sql);
    },
    batch: d1.batch.bind(d1),
  };

  const result = await resetSystemData({
    DB: cloudflareD1 as any,
    PROFILE_IMAGES: new MemoryR2([]) as any,
    LEAVE_ATTACHMENTS: new MemoryR2([]) as any,
    REPORT_ARCHIVES: new MemoryR2([]) as any,
  }, "operational", "owner-1");

  assert.equal(result.ok, true);
  assert.equal(inspected.some((table) => table.startsWith("_cf_")), false);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM _cf_KV").get()?.n, 1);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, 0);
});

test("operational reset preserves employee schedules, roster policy and immutable audit evidence", () => {
  const preservedTables = [
    "schedule_assignments",
    "daily_roster_assignments",
    "daily_roster_templates",
    "hr_leave_types",
    "hr_leave_balances",
    "hr_leave_approval_delegations",
    "hr_leave_approval_escalations",
    "audit",
    "employee_device_events",
    "event_corrections",
    "escape_events",
    "timezone_history",
    "raw_time_events",
    "attendance_evaluations",
    "employee_lifecycle_events",
  ];
  const operations = buildResetPlan(
    preservedTables,
    "operational",
    "owner-1",
    { organization_id: null, branch_id: null, department_id: null },
  );
  assert.deepEqual(operations, []);
});


test("rotation anchor roll-forward preserves the exact cycle phase", () => {
  assert.equal(rollForwardRotationStartDate("2026-12-01", 4, 4, "2026-12-13"), "2026-12-17");
  assert.equal(rollForwardRotationStartDate("2026-12-01", 5, 2, "2026-12-13"), "2026-12-15");
  assert.equal(rollForwardRotationStartDate("invalid", 4, 4, "2026-12-13"), null);
  assert.equal(rollForwardRotationStartDate("2026-12-01", 0, 4, "2026-12-13"), null);
});
