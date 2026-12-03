import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import { runScheduledLeaveBalances } from "../../src/leave-balance-scheduler";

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
