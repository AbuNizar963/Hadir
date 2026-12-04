import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import { runScheduledLeaveBalances } from "../../src/leave-balance-scheduler";
import { isMonthlyReportArchiveSchedule } from "../../src/scheduled-tasks.js";

test("scheduled leave balances are idempotent and respect leave type scope", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO employees(id,job_number,name,status,branch_id,work_days_json)
      VALUES ('emp-scheduled','900','موظف مجدول','active','branch-a','[]');
    INSERT INTO employees(id,job_number,name,status,branch_id,work_days_json)
      VALUES ('emp-outside','901','موظف خارج النطاق','active','branch-b','[]');
    INSERT INTO hr_leave_types(id,code,name,unit,default_entitlement_minutes,carryover_limit_minutes,scope_type,scope_id,effective_from,active,created_by,created_at,updated_at)
      VALUES ('annual-a','ANNUAL-A','سنوية','day',1200,120,'branch','branch-a','2025-01-01',1,'owner','2025-01-01','2025-01-01');
    INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,closing_minutes,updated_at)
      VALUES ('emp-scheduled','annual-a','2025-01-01','2025-12-31',300,'2025-12-31T00:00:00.000Z');
  `);

  const first = await runScheduledLeaveBalances(
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" },
    new Date("2026-01-15T00:00:00.000Z"),
  );
  const second = await runScheduledLeaveBalances(
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" },
    new Date("2026-01-15T00:00:00.000Z"),
  );

  assert.equal(first.processed, 1);
  assert.equal(first.failed, 0);
  assert.equal(second.processed, 1);
  assert.equal(second.failed, 0);
  const current = await DB.prepare(
    "SELECT accrued_minutes,closing_minutes FROM hr_leave_balances WHERE employee_id='emp-scheduled' AND period_start='2026-01-01'",
  ).first<any>();
  assert.equal(Number(current?.accrued_minutes), 220);
  assert.equal(Number(current?.closing_minutes), 220);
  const outside = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_balances WHERE employee_id='emp-outside'",
  ).first<any>();
  assert.equal(Number(outside?.count), 0);
  const ledger = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE employee_id='emp-scheduled'",
  ).first<any>();
  assert.equal(Number(ledger?.count), 3);
});

test("overlapping scheduled leave-balance runs apply each accrual exactly once", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO employees(id,job_number,name,status,branch_id,work_days_json)
      VALUES ('emp-race','990','موظف تزامن','active','branch-race','[]');
    INSERT INTO hr_leave_types(id,code,name,unit,default_entitlement_minutes,carryover_limit_minutes,scope_type,scope_id,effective_from,active,created_by,created_at,updated_at)
      VALUES ('annual-race','ANNUAL-RACE','سنوية','day',1200,120,'branch','branch-race','2025-01-01',1,'owner','2025-01-01','2025-01-01');
  `);

  const env = { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const at = new Date("2026-04-15T00:00:00.000Z");
  const results = await Promise.all([
    runScheduledLeaveBalances(env, at),
    runScheduledLeaveBalances(env, at),
  ]);

  assert.equal(results.reduce((sum, result) => sum + result.failed, 0), 0);
  const balance = await DB.prepare(
    "SELECT accrued_minutes,closing_minutes FROM hr_leave_balances WHERE employee_id='emp-race' AND leave_type_id='annual-race' AND period_start='2026-04-01'",
  ).first<any>();
  assert.equal(Number(balance?.accrued_minutes), 100);
  assert.equal(Number(balance?.closing_minutes), 100);
  const ledger = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE employee_id='emp-race' AND event_type='accrual'",
  ).first<any>();
  assert.equal(Number(ledger?.count), 1);
});

test("scheduled accrual is capped by the leave type maximum balance", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO employees(id,job_number,name,status,branch_id,work_days_json)
      VALUES ('emp-cap','992','موظف حد الرصيد','active','branch-cap','[]');
    INSERT INTO hr_leave_types(
      id,code,name,unit,default_entitlement_minutes,max_balance_minutes,
      scope_type,scope_id,effective_from,active,created_by,created_at,updated_at
    ) VALUES (
      'annual-cap','ANNUAL-CAP','سنوية محدودة','day',1200,250,
      'branch','branch-cap','2025-01-01',1,'owner','2025-01-01','2025-01-01'
    );
    INSERT INTO hr_leave_balances(
      employee_id,leave_type_id,period_start,period_end,closing_minutes,updated_at
    ) VALUES ('emp-cap','annual-cap','2026-04-01','2026-04-30',210,'2026-04-01');
  `);

  const env = { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const at = new Date("2026-04-15T00:00:00.000Z");
  const first = await runScheduledLeaveBalances(env, at);
  const second = await runScheduledLeaveBalances(env, at);
  assert.equal(first.failed, 0);
  assert.equal(second.failed, 0);

  const balance = await DB.prepare(
    "SELECT accrued_minutes,closing_minutes FROM hr_leave_balances WHERE employee_id='emp-cap' AND period_start='2026-04-01'",
  ).first<any>();
  assert.equal(Number(balance?.accrued_minutes), 40);
  assert.equal(Number(balance?.closing_minutes), 250);
  const ledger = await DB.prepare(
    "SELECT amount_minutes FROM hr_leave_ledger WHERE idempotency_key='scheduled-accrual:2026-04-01:emp-cap:annual-cap'",
  ).first<any>();
  assert.equal(Number(ledger?.amount_minutes), 40);
});

test("scheduled rollover transfers only the remaining capped balance and is idempotent", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO employees(id,job_number,name,status,branch_id,work_days_json)
      VALUES ('emp-rollover-cap','993','موظف ترحيل محدود','active','branch-rollover-cap','[]');
    INSERT INTO hr_leave_types(
      id,code,name,unit,default_entitlement_minutes,max_balance_minutes,
      carryover_limit_minutes,scope_type,scope_id,effective_from,active,created_by,created_at,updated_at
    ) VALUES (
      'annual-rollover-cap','ANNUAL-ROLLOVER-CAP','سنوية محدودة','day',1200,1000,
      120,'branch','branch-rollover-cap','2025-01-01',1,'owner','2025-01-01','2025-01-01'
    );
    INSERT INTO hr_leave_balances(
      employee_id,leave_type_id,period_start,period_end,closing_minutes,updated_at
    ) VALUES
      ('emp-rollover-cap','annual-rollover-cap','2025-01-01','2025-12-31',300,'2025-12-31'),
      ('emp-rollover-cap','annual-rollover-cap','2026-01-01','2026-12-31',850,'2026-01-01');
  `);

  const env = { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" };
  const at = new Date("2026-01-15T00:00:00.000Z");
  const first = await runScheduledLeaveBalances(env, at);
  const second = await runScheduledLeaveBalances(env, at);
  assert.equal(first.failed, 0);
  assert.equal(second.failed, 0);

  const balances = await DB.prepare(
    "SELECT period_start AS periodStart,accrued_minutes AS accrued,closing_minutes AS closing FROM hr_leave_balances WHERE employee_id='emp-rollover-cap' AND leave_type_id='annual-rollover-cap' ORDER BY period_start",
  ).all<any>();
  assert.deepEqual(
    balances.results.map((row) => [row.periodStart, Number(row.accrued), Number(row.closing)]),
    [
      ["2025-01-01", 0, 250],
      ["2026-01-01", 150, 1000],
    ],
  );
  const rolloverLedger = await DB.prepare(
    "SELECT amount_minutes AS amount FROM hr_leave_ledger WHERE idempotency_key='rollover-in:scheduled-rollover:2025-01-01:2026-01-01:emp-rollover-cap:annual-rollover-cap'",
  ).first<any>();
  assert.equal(Number(rolloverLedger?.amount), 50);
  const eventCount = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE idempotency_key LIKE '%emp-rollover-cap%'",
  ).first<any>();
  assert.equal(Number(eventCount?.count), 3);
});

test("organization-scoped leave types accrue only for employees in that organization", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,work_days_json)
      VALUES
        ('emp-org-a','994','موظف المؤسسة أ','active','org-a','branch-a','[]'),
        ('emp-org-b','995','موظف المؤسسة ب','active','org-b','branch-b','[]');
    INSERT INTO hr_leave_types(
      id,code,name,unit,default_entitlement_minutes,scope_type,scope_id,
      effective_from,active,created_by,created_at,updated_at
    ) VALUES (
      'annual-org-a','ANNUAL-ORG-A','سنوية المؤسسة أ','day',1200,
      'organization','org-a','2025-01-01',1,'owner','2025-01-01','2025-01-01'
    );
  `);

  const result = await runScheduledLeaveBalances(
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" },
    new Date("2026-04-15T00:00:00.000Z"),
  );

  assert.equal(result.processed, 1);
  assert.equal(result.failed, 0);
  const scoped = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_balances WHERE employee_id='emp-org-a' AND leave_type_id='annual-org-a'",
  ).first<any>();
  const outside = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_balances WHERE employee_id='emp-org-b' AND leave_type_id='annual-org-a'",
  ).first<any>();
  assert.equal(Number(scoped?.count), 1);
  assert.equal(Number(outside?.count), 0);
});


test("scheduled leave balances use the centrally configured system timezone before the environment fallback", async () => {
  const { DB } = createTestDb();
  await DB.prepare("INSERT INTO settings(key,value) VALUES(?,?)")
    .bind("timezone", "America/Los_Angeles")
    .run();

  const result = await runScheduledLeaveBalances(
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" },
    new Date("2026-05-01T01:00:00.000Z"),
  );

  assert.equal(result.periodStart, "2026-04-01");
  assert.equal(result.periodEnd, "2026-04-30");
});

test("scheduled leave accrual uses each employee organization's local month", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    CREATE TABLE organizations(id TEXT PRIMARY KEY, timezone TEXT NOT NULL);
    INSERT INTO organizations(id,timezone) VALUES
      ('org-la','America/Los_Angeles'),
      ('org-damascus','Asia/Damascus');
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,work_days_json)
      VALUES
        ('emp-la','996','موظف لوس أنجلوس','active','org-la','branch-la','[]'),
        ('emp-damascus','997','موظف دمشق','active','org-damascus','branch-damascus','[]');
    INSERT INTO hr_leave_types(
      id,code,name,unit,default_entitlement_minutes,scope_type,scope_id,
      effective_from,active,created_by,created_at,updated_at
    ) VALUES
      ('annual-la','ANNUAL-LA','سنوية لوس أنجلوس','day',1200,'organization','org-la','2025-01-01',1,'owner','2025-01-01','2025-01-01'),
      ('annual-damascus','ANNUAL-DAMASCUS','سنوية دمشق','day',1200,'organization','org-damascus','2025-01-01',1,'owner','2025-01-01','2025-01-01');
  `);

  const result = await runScheduledLeaveBalances(
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" },
    new Date("2026-05-01T01:00:00.000Z"),
  );

  assert.equal(result.failed, 0);
  assert.equal(result.processed, 2);
  const balances = await DB.prepare(
    "SELECT employee_id AS employeeId,period_start AS periodStart FROM hr_leave_balances WHERE employee_id IN ('emp-la','emp-damascus') ORDER BY employee_id",
  ).all<any>();
  assert.deepEqual(
    balances.results.map((row) => [row.employeeId, row.periodStart]),
    [
      ["emp-damascus", "2026-05-01"],
      ["emp-la", "2026-04-01"],
    ],
  );
  assert.equal(result.periods.length, 2);
});

test("monthly maintenance cron runs after the first local day begins across IANA offset extremes", () => {
  const instant = new Date("2026-05-01T12:00:00.000Z");
  for (const timezone of [
    "Etc/GMT+12",
    "America/Los_Angeles",
    "Asia/Damascus",
    "Pacific/Kiritimati",
  ]) {
    const localDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(instant);
    assert.equal(localDate, "2026-05-01", timezone);
  }
  assert.equal(isMonthlyReportArchiveSchedule("0 12 1 * *"), true);
  assert.equal(isMonthlyReportArchiveSchedule("0 2 1 * *"), false);
});
