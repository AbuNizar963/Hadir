import { DEFAULT_POLICY, type AttendancePolicy } from "./types";

type PolicyRow = {
  version: string;
  policy_json: string;
};

const validClock = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function validateAttendancePolicy(
  input: unknown,
  version = DEFAULT_POLICY.version,
): AttendancePolicy | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const parsed = input as Record<string, unknown>;
  const rounding = parsed.rounding && typeof parsed.rounding === "object"
    ? parsed.rounding as Record<string, unknown>
    : {};
  const nightWindow = parsed.nightWindow && typeof parsed.nightWindow === "object"
    ? parsed.nightWindow as Record<string, unknown>
    : {};
  const candidate: AttendancePolicy = {
    ...DEFAULT_POLICY,
    ...parsed,
    version: String(version || parsed.version || DEFAULT_POLICY.version),
    rounding: {
      ...DEFAULT_POLICY.rounding,
      ...rounding,
    } as AttendancePolicy["rounding"],
    nightWindow: {
      ...DEFAULT_POLICY.nightWindow,
      ...nightWindow,
    } as AttendancePolicy["nightWindow"],
  };
  const numericValues = [
    candidate.graceMinutes,
    candidate.earlyLeaveGraceMinutes,
    candidate.overtimeGraceMinutes,
    candidate.rounding.stepMinutes,
    candidate.maxShiftMinutes,
    candidate.absenceAfterMinutes,
    candidate.minimumOvertimeMinutes,
    candidate.maximumOvertimeMinutes,
  ];
  if (
    !numericValues.every((value) => Number.isFinite(value) && value >= 0) ||
    candidate.maxShiftMinutes < 60 ||
    candidate.rounding.stepMinutes < 1 ||
    !["NONE", "NEAREST"].includes(candidate.rounding.mode) ||
    typeof candidate.autoApprove !== "boolean" ||
    !validClock(candidate.nightWindow.start) ||
    !validClock(candidate.nightWindow.end) ||
    candidate.minimumOvertimeMinutes > candidate.maximumOvertimeMinutes
  ) return null;
  return candidate;
}

function defaultForVersion(version: string | null | undefined): AttendancePolicy {
  return { ...DEFAULT_POLICY, version: String(version || DEFAULT_POLICY.version) };
}

function validatedPolicy(row: PolicyRow | null): AttendancePolicy {
  if (!row) return DEFAULT_POLICY;
  try {
    const parsed = JSON.parse(row.policy_json);
    return validateAttendancePolicy(parsed, row.version) || defaultForVersion(row.version);
  } catch {
    return defaultForVersion(row.version);
  }
}

/**
 * Resolve the most specific active policy for an employee and local business day.
 * Department policies override branch policies, which override organization policy.
 * Invalid or unavailable policy rows fail safely to the immutable server default.
 */
export async function resolveEffectiveAttendancePolicy(
  db: D1Database,
  employeeId: string,
  effectiveDate: string,
): Promise<AttendancePolicy> {
  try {
    const employee = await db.prepare(
      "SELECT organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId FROM employees WHERE id=? LIMIT 1",
    ).bind(employeeId).first<{
      organizationId: string | null;
      branchId: string | null;
      departmentId: string | null;
    }>();
    if (!employee?.organizationId) return DEFAULT_POLICY;
    const row = await db.prepare(
      `SELECT version,policy_json FROM enterprise_policies
       WHERE organization_id=? AND active=1
         AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)
         AND (branch_id IS NULL OR branch_id=?)
         AND (department_id IS NULL OR department_id=?)
       ORDER BY CASE WHEN department_id IS NOT NULL THEN 3 WHEN branch_id IS NOT NULL THEN 2 ELSE 1 END DESC,
                effective_from DESC, created_at DESC, version DESC
       LIMIT 1`,
    ).bind(
      employee.organizationId,
      effectiveDate,
      effectiveDate,
      employee.branchId,
      employee.departmentId,
    ).first<PolicyRow>();
    return validatedPolicy(row || null);
  } catch {
    return DEFAULT_POLICY;
  }
}

export type AttendancePolicyEmployeeScope = {
  organizationId: string | null;
  branchId: string | null;
  departmentId: string | null;
};

type EffectivePolicyRow = PolicyRow & {
  branchId: string | null;
  departmentId: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
};

/**
 * Resolve policies for several business dates from one bounded policy-history
 * read. The employee scope is supplied by the caller so an already-loaded
 * employee row is not queried again for every date.
 */
export async function resolveEffectiveAttendancePolicies(
  db: D1Database,
  employee: AttendancePolicyEmployeeScope,
  effectiveDates: string[],
): Promise<Map<string, AttendancePolicy>> {
  const dates = [...new Set(effectiveDates)].sort();
  const defaults = new Map(
    dates.map((date) => [date, DEFAULT_POLICY] as const),
  );
  if (!dates.length || !employee.organizationId) return defaults;

  try {
    const rows = await db.prepare(
      `SELECT version,policy_json,branch_id AS branchId,
              department_id AS departmentId,
              effective_from AS effectiveFrom,effective_to AS effectiveTo,
              created_at AS createdAt
       FROM enterprise_policies
       WHERE organization_id=? AND active=1
         AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)
         AND (branch_id IS NULL OR branch_id=?)
         AND (department_id IS NULL OR department_id=?)
       ORDER BY CASE WHEN department_id IS NOT NULL THEN 3
                     WHEN branch_id IS NOT NULL THEN 2 ELSE 1 END DESC,
                effective_from DESC, created_at DESC, version DESC`,
    ).bind(
      employee.organizationId,
      dates[dates.length - 1],
      dates[0],
      employee.branchId,
      employee.departmentId,
    ).all<EffectivePolicyRow>();

    const policies = rows.results || [];
    const resolved = new Map<string, AttendancePolicy>();
    for (const date of dates) {
      const row = policies.find((candidate) =>
        candidate.effectiveFrom <= date &&
        (candidate.effectiveTo === null || candidate.effectiveTo >= date),
      );
      resolved.set(date, validatedPolicy(row || null));
    }
    return resolved;
  } catch {
    return defaults;
  }
}

