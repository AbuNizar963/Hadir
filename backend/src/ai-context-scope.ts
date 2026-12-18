import type { OrganizationAssignment } from "./organizational-scope";

export function buildAIEmployeeScopeFilter(
  alias: string,
  scope: OrganizationAssignment | null,
): { sql: string; bindings: string[] } {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) {
    throw new Error("Invalid SQL table alias for AI organization scope");
  }

  if (!scope) return { sql: "", bindings: [] };

  const predicates = [`${alias}.organization_id=?`];
  const bindings = [scope.organizationId];

  if (scope.branchId) {
    predicates.push(`${alias}.branch_id=?`);
    bindings.push(scope.branchId);
  }

  if (scope.departmentId) {
    predicates.push(`${alias}.department_id=?`);
    bindings.push(scope.departmentId);
  }

  return {
    sql: ` WHERE ${predicates.join(" AND ")}` ,
    bindings,
  };
}