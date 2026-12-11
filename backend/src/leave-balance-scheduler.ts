import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
  isValidSystemTimeZone,
} from "./system-timezone";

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
  max_balance_minutes: number | null;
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
  return {
    year,
    month,
    start,
    end,
    previousStart: month === 1 ? `${year - 1}-01-01` : "",
  };
}

function inScope(type: LeaveType, employee: Employee) {
  const kind = String(type.scope_type || "organization");
  const id = String(type.scope_id || "");
  if (kind === "organization")
    return !id || id === String(employee.organization_id || "");
  if (!id) return false;
  if (kind === "employee") return id === employee.id;
  if (kind === "branch") return id === String(employee.branch_id || "");
  if (kind === "department") return id === String(employee.department_id || "");
  return false;
}

function effective(type: LeaveType, periodStart: string) {
  return type.effective_from <= periodStart && (!type.effective_to || type.effective_to >= periodStart);
}

function limitMinutes(value: number | null) {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

async function accrue(
  db: D1Database,
  employee: Employee,
  type: LeaveType,
  period: ReturnType<typeof periodFor>,
  timestamp: string,
) {
  const requestedMinutes = Math.floor(Number(type.default_entitlement_minutes || 0) / 12);
  if (requestedMinutes <= 0 || !effective(type, period.start)) return { skipped: true };

  await db
    .prepare(
      "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?,?,0,0,?)",
    )
    .bind(employee.id, type.id, period.start, period.end, timestamp)
    .run();

  const key = `scheduled-accrual:${period.start}:${employee.id}:${type.id}`;
  const ledgerId = uid();
  const maximum = limitMinutes(type.max_balance_minutes);
  const amountExpression =
    maximum == null ? "?" : "MIN(?, MAX(0, ? - b.closing_minutes))";
  const expressionBindings =
    maximum == null ? [requestedMinutes] : [requestedMinutes, maximum];
  const inserted = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO hr_leave_ledger(
          id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,
          event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at
        )
        SELECT ?,?,?,${amountExpression},b.closing_minutes+${amountExpression},
          'accrual',?,?,?,?,?,?
        FROM hr_leave_balances b
        WHERE b.employee_id=? AND b.leave_type_id=? AND b.period_start=?
          AND (? IS NULL OR b.closing_minutes < ?)`,
      )
      .bind(
        ledgerId,
        employee.id,
        type.id,
        ...expressionBindings,
        ...expressionBindings,
        `scheduled-accrual:${period.start}`,
        key,
        "استحقاق دوري مجدول",
        SYSTEM_ACTOR,
        timestamp,
        timestamp,
        employee.id,
        type.id,
        period.start,
        maximum,
        maximum,
      ),
    db
      .prepare(
        `UPDATE hr_leave_balances
        SET accrued_minutes=accrued_minutes+(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            closing_minutes=closing_minutes+(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            version=version+1,updated_at=?
        WHERE employee_id=? AND leave_type_id=? AND period_start=?
          AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)`,
      )
      .bind(
        ledgerId,
        key,
        ledgerId,
        key,
        timestamp,
        employee.id,
        type.id,
        period.start,
        ledgerId,
        key,
      ),
  ]);
  const entry = await db
    .prepare("SELECT amount_minutes AS amount FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1")
    .bind(key)
    .first<{ amount: number }>();
  return {
    idempotent: !Number(inserted[0]?.meta?.changes || 0),
    amountMinutes: Number(entry?.amount || 0),
  };
}

async function rollover(
  db: D1Database,
  employee: Employee,
  type: LeaveType,
  period: ReturnType<typeof periodFor>,
  timestamp: string,
) {
  if (period.month !== 1 || !period.previousStart || !effective(type, period.start))
    return { skipped: true };

  const source = await db
    .prepare(
      "SELECT closing_minutes AS closingMinutes FROM hr_leave_balances WHERE employee_id=? AND leave_type_id=? AND period_start=? LIMIT 1",
    )
    .bind(employee.id, type.id, period.previousStart)
    .first<{ closingMinutes: number }>();
  const available = Math.max(0, Number(source?.closingMinutes || 0));
  const carryoverLimit = limitMinutes(type.carryover_limit_minutes);
  const requestedMinutes =
    carryoverLimit == null ? available : Math.min(available, carryoverLimit);
  if (!requestedMinutes) return { amountMinutes: 0, noOp: true };

  await db
    .prepare(
      "INSERT OR IGNORE INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,opening_minutes,closing_minutes,updated_at) VALUES(?,?,?,?,0,0,?)",
    )
    .bind(employee.id, type.id, period.start, period.end, timestamp)
    .run();

  const baseKey = `scheduled-rollover:${period.previousStart}:${period.start}:${employee.id}:${type.id}`;
  const outKey = `rollover-out:${baseKey}`;
  const inKey = `rollover-in:${baseKey}`;
  const outId = uid();
  const inId = uid();
  const maximum = limitMinutes(type.max_balance_minutes);
  const amountExpression =
    maximum == null
      ? "MIN(?,source.closing_minutes)"
      : "MIN(?,source.closing_minutes,MAX(0,? - target.closing_minutes))";
  const expressionBindings =
    maximum == null ? [requestedMinutes] : [requestedMinutes, maximum];

  const results = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO hr_leave_ledger(
          id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,
          event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at
        )
        SELECT ?,target.employee_id,target.leave_type_id,${amountExpression},
          target.closing_minutes+${amountExpression},'accrual',?,?,?,?,?,?
        FROM hr_leave_balances target
        JOIN hr_leave_balances source
          ON source.employee_id=target.employee_id
          AND source.leave_type_id=target.leave_type_id
          AND source.period_start=?
        WHERE target.employee_id=? AND target.leave_type_id=? AND target.period_start=?
          AND source.closing_minutes>0
          AND (? IS NULL OR target.closing_minutes < ?)`,
      )
      .bind(
        inId,
        ...expressionBindings,
        ...expressionBindings,
        `scheduled-rollover:${period.start}`,
        inKey,
        "ترحيل الرصيد من فترة سابقة",
        SYSTEM_ACTOR,
        timestamp,
        timestamp,
        period.previousStart,
        employee.id,
        type.id,
        period.start,
        maximum,
        maximum,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO hr_leave_ledger(
          id,employee_id,leave_type_id,amount_minutes,balance_after_minutes,
          event_type,source_id,idempotency_key,reason,actor_id,occurred_at,created_at
        )
        SELECT ?,source.employee_id,source.leave_type_id,-incoming.amount_minutes,
          source.closing_minutes-incoming.amount_minutes,'expiry',?,?,?,?,?,?
        FROM hr_leave_balances source
        JOIN hr_leave_ledger incoming
          ON incoming.id=? AND incoming.idempotency_key=? AND incoming.amount_minutes>0
        WHERE source.employee_id=? AND source.leave_type_id=? AND source.period_start=?
          AND source.closing_minutes>=incoming.amount_minutes`,
      )
      .bind(
        outId,
        `scheduled-rollover:${period.start}`,
        outKey,
        "ترحيل الرصيد إلى فترة جديدة",
        SYSTEM_ACTOR,
        timestamp,
        timestamp,
        inId,
        inKey,
        employee.id,
        type.id,
        period.previousStart,
      ),
    db
      .prepare(
        `UPDATE hr_leave_balances
        SET closing_minutes=closing_minutes+(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            restored_minutes=restored_minutes-(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            version=version+1,updated_at=?
        WHERE employee_id=? AND leave_type_id=? AND period_start=?
          AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)`,
      )
      .bind(
        outId,
        outKey,
        outId,
        outKey,
        timestamp,
        employee.id,
        type.id,
        period.previousStart,
        outId,
        outKey,
      ),
    db
      .prepare(
        `UPDATE hr_leave_balances
        SET accrued_minutes=accrued_minutes+(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            closing_minutes=closing_minutes+(SELECT amount_minutes FROM hr_leave_ledger WHERE id=? AND idempotency_key=?),
            version=version+1,updated_at=?
        WHERE employee_id=? AND leave_type_id=? AND period_start=?
          AND EXISTS (SELECT 1 FROM hr_leave_ledger WHERE id=? AND idempotency_key=?)`,
      )
      .bind(
        inId,
        inKey,
        inId,
        inKey,
        timestamp,
        employee.id,
        type.id,
        period.start,
        inId,
        inKey,
      ),
  ]);
  const entry = await db
    .prepare("SELECT amount_minutes AS amount FROM hr_leave_ledger WHERE idempotency_key=? LIMIT 1")
    .bind(inKey)
    .first<{ amount: number }>();
  return {
    idempotent: !Number(results[0]?.meta?.changes || 0),
    amountMinutes: Number(entry?.amount || 0),
  };
}

export async function runScheduledLeaveBalances(env: LeaveDb, at = new Date()) {
  const fallbackTimezone = await getConfiguredSystemTimeZone(
    env.DB,
    String(env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE),
  );
  const fallbackPeriod = periodFor(at, fallbackTimezone);
  const employees = await env.DB
    .prepare("SELECT id,organization_id,branch_id,department_id FROM employees WHERE status='active'")
    .all<Employee>();
  const types = await env.DB
    .prepare(
      "SELECT id,default_entitlement_minutes,max_balance_minutes,carryover_limit_minutes,scope_type,scope_id,effective_from,effective_to FROM hr_leave_types WHERE active=1 AND default_entitlement_minutes>0",
    )
    .all<LeaveType>();

  const organizationTimezones = new Map<string, string>();
  try {
    const organizations = await env.DB
      .prepare("SELECT id,timezone FROM organizations")
      .all<{ id: string; timezone: string }>();
    for (const organization of organizations.results || []) {
      if (isValidSystemTimeZone(organization.timezone))
        organizationTimezones.set(organization.id, organization.timezone);
    }
  } catch {
    // Older/partial schemas use the configured system timezone as a safe fallback.
  }

  let processed = 0;
  let idempotent = 0;
  let failed = 0;
  const periods = new Map<string, { timezone: string; periodStart: string; periodEnd: string; employees: number }>();

  for (const employee of employees.results || []) {
    const organizationTimezone = employee.organization_id
      ? organizationTimezones.get(employee.organization_id)
      : undefined;
    const timezone = organizationTimezone || fallbackTimezone;
    const period = periodFor(at, timezone);
    const periodKey = `${timezone}:${period.start}`;
    const periodSummary = periods.get(periodKey) || {
      timezone,
      periodStart: period.start,
      periodEnd: period.end,
      employees: 0,
    };
    periodSummary.employees += 1;
    periods.set(periodKey, periodSummary);

    for (const type of types.results || []) {
      if (!inScope(type, employee)) continue;
      try {
        const accrual = await accrue(env.DB, employee, type, period, at.toISOString());
        const rolloverResult = await rollover(env.DB, employee, type, period, at.toISOString());
        if (accrual.skipped && rolloverResult.skipped) continue;
        processed++;
        if (accrual.idempotent || rolloverResult.idempotent) idempotent++;
      } catch (error) {
        failed++;
        console.error(
          "[leave-balance-scheduler] item failed",
          JSON.stringify({
            employeeId: employee.id,
            leaveTypeId: type.id,
            timezone,
            periodStart: period.start,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  }
  return {
    timezone: fallbackTimezone,
    periodStart: fallbackPeriod.start,
    periodEnd: fallbackPeriod.end,
    periods: [...periods.values()],
    processed,
    idempotent,
    failed,
  };
}

export { periodFor };
