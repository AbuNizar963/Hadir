export type OrganizationAssignment = {
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
};

type ScopeActor = { id: string; role: string };
type ScopeInput = {
  organizationId?: unknown;
  branchId?: unknown;
  departmentId?: unknown;
};
type ScopeRow = {
  organization_id?: string | null;
  branch_id?: string | null;
  department_id?: string | null;
};
type ScopeStatement = {
  bind(...values: unknown[]): {
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  };
};
type ScopeDatabase = { prepare(sql: string): ScopeStatement };

/**
 * Resolves an employee/admin assignment against persisted organization scope.
 * Owners may choose an active organization. Other administrators inherit their
 * stored scope and can never widen or move it through client-supplied values.
 */
export async function resolveOrganizationAssignment(
  db: ScopeDatabase,
  actor: ScopeActor,
  input: ScopeInput,
): Promise<OrganizationAssignment | null> {
  try {
    const requestedOrganization = String(input.organizationId ?? "").trim();
    const requestedBranch = String(input.branchId ?? "").trim();
    const requestedDepartment = String(input.departmentId ?? "").trim();

    let organizationId = requestedOrganization;
    let branchId = requestedBranch || null;
    let departmentId = requestedDepartment || null;

    if (actor.role !== "owner") {
      const scope = await db
        .prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
        .bind(actor.id)
        .first<ScopeRow>();

      if (!scope?.organization_id) return null;
      if (organizationId && organizationId !== scope.organization_id)
        return null;
      organizationId = scope.organization_id;

      if (scope.branch_id) {
        if (branchId && branchId !== scope.branch_id) return null;
        branchId = scope.branch_id;
      }
      if (scope.department_id) {
        if (departmentId && departmentId !== scope.department_id) return null;
        departmentId = scope.department_id;
      }
    }

    if (!organizationId) return null;

    const organization = await db
      .prepare("SELECT id FROM organizations WHERE id=? AND active=1 LIMIT 1")
      .bind(organizationId)
      .first<{ id: string }>();
    if (!organization) return null;

    if (branchId) {
      const branch = await db
        .prepare(
          "SELECT id,organization_id FROM branches WHERE id=? AND active=1 LIMIT 1",
        )
        .bind(branchId)
        .first<{ id: string; organization_id: string }>();
      if (!branch || branch.organization_id !== organizationId) return null;
    }

    if (departmentId) {
      const department = await db
        .prepare(
          "SELECT id,organization_id,branch_id FROM departments WHERE id=? AND active=1 LIMIT 1",
        )
        .bind(departmentId)
        .first<{
          id: string;
          organization_id: string;
          branch_id: string | null;
        }>();
      if (!department || department.organization_id !== organizationId)
        return null;
      if (department.branch_id && branchId && department.branch_id !== branchId)
        return null;
      if (department.branch_id && !branchId) branchId = department.branch_id;
      if (department.branch_id && branchId !== department.branch_id)
        return null;
    }

    return { organizationId, branchId, departmentId };
  } catch {
    return null;
  }
}

/** Fail-closed check used before administrator operations on an employee. */
export async function administratorCanAccessEmployee(
  db: ScopeDatabase,
  actor: ScopeActor,
  employeeId: string,
): Promise<boolean> {
  if (actor.role === "owner") return true;
  try {
    const [scope, employee] = await Promise.all([
      db
        .prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
        .bind(actor.id)
        .first<ScopeRow>(),
      db
        .prepare(
          "SELECT organization_id,branch_id,department_id FROM employees WHERE id=? LIMIT 1",
        )
        .bind(employeeId)
        .first<ScopeRow>(),
    ]);
    if (!scope?.organization_id || !employee?.organization_id) return false;
    return (
      scope.organization_id === employee.organization_id &&
      (!scope.branch_id || scope.branch_id === employee.branch_id) &&
      (!scope.department_id || scope.department_id === employee.department_id)
    );
  } catch {
    return false;
  }
}

/** Returns null for owners (unrestricted), and an empty list on any missing or invalid scope. */
export async function listEmployeeIdsInScope(
  db: ScopeDatabase,
  actor: ScopeActor,
): Promise<string[] | null> {
  if (actor.role === "owner") return null;
  if (actor.role === "staff") return [actor.id];
  try {
    const scope = await db
      .prepare(
        "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
      )
      .bind(actor.id)
      .first<ScopeRow>();
    if (!scope?.organization_id) return [];
    const rows = await db
      .prepare(
        "SELECT id FROM employees WHERE organization_id=? AND (? IS NULL OR branch_id=?) AND (? IS NULL OR department_id=?)",
      )
      .bind(
        scope.organization_id,
        scope.branch_id || null,
        scope.branch_id || null,
        scope.department_id || null,
        scope.department_id || null,
      )
      .all<{ id: string }>();
    return (rows.results || []).map((row) => String(row.id));
  } catch {
    return [];
  }
}
