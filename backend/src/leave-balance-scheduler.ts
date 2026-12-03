type LeaveDb = { DB: D1Database; APP_TIMEZONE?: string };

type Employee = {
  id: string;
  organization_id?: string | null;
  branch_id?: string | null;
  department_id?: string | null;
};

type LeaveType = {
  id: string;
  default_entitlement_minutes: number;
  carryover_limit_minutes: number | null;
  scope_type: string;
  scope_id: string | null;
  effective_from: string;
  effective_to: string | null;
};

const SYSTEM_ACTOR = "system:scheduled-leave-balance";
const uid = () => crypto.randomUUID();

function periodFor(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const pad = (value: number) => String(value).padStart(2, "0");
  const start = `${year}-${pad(month)}-01`;
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
  const endDate = new Date(`${next}T00:00:00Z`);
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  const end = endDate.toISOString().slice(0, 10);
  return { year, month, start, end, previousStart: month === 1 ? `${year - 1}-01-01` : "" };
}

function inScope(type: LeaveType, employee: Employee) {
  const kind = String(type.scope_type || "organization");
  const id = String(type.scope_id || "");
  if (kind === "organization") return true;
  if (!id) return false;
  if (kind === "employee") return id === employee.id;
  if (kind === "branch") return id === String(employee.branch_id || "");
  if (kind === "department") return id === String(employee.department_id || "");
  return false;
}

function effective(type: LeaveType, periodStart: string) {
  return type.effective_from <= periodStart && (!type.effective_to || type.effective_to >= periodStart);
}

async function accrue(db: D1Database, employee: Employee, type: LeaveType, period: ReturnType<typeof periodFor>, timestamp: string) {
  const amount = Math.floor(Number(type.default_entitlement_minutes || 0) / 12);
  if (amount <= 0 || !effective(type, period.start)) return { skipped: true };
  await db.prepare("INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?, ?,0,0,?)")
    .bind(employee.id, type.id, period.start, period.end, timestamp).run();
  const key = `scheduled-accrual:${period.start}:${employee.id}:${type.id}`;
  const ledgerId = uid();
  const results = await db.batch([
    db.prepare("INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes+?,'accrual',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=?")
      .bind(ledgerId, employee.id, type.id, amount, amount, `scheduled-accrual:${period.start}`, key, "استحقاق دوري مجدول", SYSTEM_ACTOR, timestamp, timestamp, employee.id, type.id, period.start),
    db.prepare("UPDATE hr_leave_balances SET accrued_minutes=accrued_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)")
      .bind(amount, amount, timestamp, employee.id, type.id, period.start, ledgerId, key),
  ]);
  return { idempotent: !Number(results[0]?.meta?.changes || 0), amountMinutes: amount };
}

async function rollover(db: D1Database, employee: Employee, type: LeaveType, period: ReturnType<typeof periodFor>, timestamp: string) {
  if (period.month !== 1 || !period.previousStart || !effective(type, period.start)) return { skipped: true };
  const source = await db.prepare("SELECT closing_minutes AS closingMinutes FROM hr_leave_balances WHERE employee_id=? AND leave_type_id=? AND period_start=? LIMIT 1")
    .bind(employee.id, type.id, period.previousStart).first<{ closingMinutes: number }>();
  const available = Math.max(0, Number(source?.closingMinutes || 0));
  const cap = type.carryover_limit_minutes == null ? available : Math.max(0, Number(type.carryover_limit_minutes));
  const amount = Math.min(available, cap);
  if (!amount) return { amountMinutes: 0, noOp: true };
  await db.prepare("INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?, ?,0,0,?)")
    .bind(employee.id, type.id, period.start, period.end, timestamp).run();
  const baseKey = `scheduled-rollover:${period.previousStart}:${period.start}:${employee.id}:${type.id}`;
  const outKey = `rollover-out:${baseKey}`;
  const inKey = `rollover-in:${baseKey}`;
  const outId = uid();
  const inId = uid();
  const results = await db.batch([
    db.prepare("INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes-?,'expiry',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=? AND b.closing_minutes>=?")
      .bind(outId, employee.id, type.id, -amount, amount, `scheduled-rollover:${period.start}`, outKey, "ترحيل الرصيد إلى فترة جديدة", SYSTEM_ACTOR, timestamp, timestamp, employee.id, type.id, period.previousStart, amount),
    db.prepare("INSERT OR IGNORE INTO hr_leave_ledger(id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at) SELECT ?,?,?,?,b.closing_minutes+?,'accrual',?,?,?, ?,?,? FROM hr_leave_balances b WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=?")
      .bind(inId, employee.id, type.id, amount, amount, `scheduled-rollover:${period.start}`, inKey, "ترحيل الرصيد من فترة سابقة", SYSTEM_ACTOR, timestamp, timestamp, employee.id, type.id, period.start),
    db.prepare("UPDATE hr_leave_balances SET closing_minutes=closing_minutes-?,restored_minutes=restored_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)")
      .bind(amount, amount, timestamp, employee.id, type.id, period.previousStart, outId, outKey),
    db.prepare("UPDATE hr_leave_balances SET accrued_minutes=accrued_minutes+?,closing_minutes=closing_minutes+?,version=version+1,updated_at=? WHERE employee_id=? AND leave_type_id=? AND period_start=? AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)")
      .bind(amount, amount, timestamp, employee.id, type.id, period.start, inId, inKey),
  ]);
  return { idempotent: !Number(results[0]?.meta?.changes || 0), amountMinutes: amount };
}

export async function runScheduledLeaveBalances(env: LeaveDb, at = new Date()) {
  const timezone = String(env.APP_TIMEZONE || "Asia/Damascus");
  const period = periodFor(at, timezone);
  const employees = await env.DB.prepare("SELECT id,organization_id,branch_id,department_id FROM employees WHERE status='active'").all<Employee>();
  const types = await env.DB.prepare("SELECT id,default_entitlement_minutes,carryover_limit_minutes,scope_type,scope_id,effective_from,effective_to FROM hr_leave_types WHERE active=1 AND default_entitlement_minutes>0").all<LeaveType>();
  let processed = 0;
  let idempotent = 0;
  let failed = 0;
  for (const employee of (employees.results || [])) {
    for (const type of (types.results || [])) {
      if (!inScope(type, employee)) continue;
      try {
        const accrual = await accrue(env.DB, employee, type, period, at.toISOString());
        const rolloverResult = await rollover(env.DB, employee, type, period, at.toISOString());
        if (accrual.skipped && rolloverResult.skipped) continue;
        processed++;
        if (accrual.idempotent || rolloverResult.idempotent) idempotent++;
      } catch (error) {
        failed++;
        console.error("[leave-balance-scheduler] item failed", JSON.stringify({ employeeId: employee.id, leaveTypeId: type.id, error: error instanceof Error ? error.message : String(error) }));
      }
    }
  }
  return { periodStart: period.start, periodEnd: period.end, processed, idempotent, failed };
}

export { periodFor };
