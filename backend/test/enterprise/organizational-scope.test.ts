import { test } from "node:test";
import assert from "node:assert/strict";
import {
  administratorCanAccessEmployee,
  listEmployeeIdsInScope,
  resolveOrganizationAssignment,
} from "../../src/organizational-scope";

type Row = Record<string, unknown>;

function database(
  rows: Record<string, Row>,
  scopedEmployees: Array<{ id: string }> = [{ id: "employee-1" }],
) {
  return {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async first<T>() {
              const id = String(values[0]);
              const key = sql.includes("FROM admin_accounts")
                ? `admin:${id}`
                : sql.includes("FROM organizations")
                  ? `organization:${id}`
                  : sql.includes("FROM branches")
                    ? `branch:${id}`
                    : sql.includes("FROM departments")
                      ? `department:${id}`
                      : `employee:${id}`;
              return (rows[key] as T | undefined) ?? null;
            },
            async all<T>() {
              return {
                results: (sql.includes("FROM employees WHERE organization_id")
                  ? scopedEmployees
                  : []) as T[],
              };
            },
          };
        },
      };
    },
  };
}

const rows = {
  "organization:org-1": { id: "org-1" },
  "organization:org-2": { id: "org-2" },
  "branch:branch-1": { id: "branch-1", organization_id: "org-1" },
  "branch:branch-2": { id: "branch-2", organization_id: "org-2" },
  "department:dept-1": {
    id: "dept-1",
    organization_id: "org-1",
    branch_id: "branch-1",
  },
  "admin:manager-1": {
    organization_id: "org-1",
    branch_id: "branch-1",
    department_id: null,
  },
  "admin:manager-unscoped": {
    organization_id: null,
    branch_id: null,
    department_id: null,
  },
  "employee:employee-1": {
    organization_id: "org-1",
    branch_id: "branch-1",
    department_id: "dept-1",
  },
  "employee:employee-2": {
    organization_id: "org-2",
    branch_id: "branch-2",
    department_id: null,
  },
};

test("owner can assign only to an active organization and matching branch/department", async () => {
  const db = database(rows);
  assert.deepEqual(
    await resolveOrganizationAssignment(
      db as any,
      { id: "owner-1", role: "owner" },
      { organizationId: "org-1", branchId: "branch-1", departmentId: "dept-1" },
    ),
    { organizationId: "org-1", branchId: "branch-1", departmentId: "dept-1" },
  );
  assert.equal(
    await resolveOrganizationAssignment(
      db as any,
      { id: "owner-1", role: "owner" },
      { organizationId: "org-1", branchId: "branch-2" },
    ),
    null,
  );
});

test("manager inherits persisted scope and cannot widen it", async () => {
  const db = database(rows);
  assert.deepEqual(
    await resolveOrganizationAssignment(
      db as any,
      { id: "manager-1", role: "manager" },
      {},
    ),
    { organizationId: "org-1", branchId: "branch-1", departmentId: null },
  );
  assert.equal(
    await resolveOrganizationAssignment(
      db as any,
      { id: "manager-1", role: "manager" },
      { organizationId: "org-2", branchId: "branch-2" },
    ),
    null,
  );
});

test("unscoped administrators and cross-branch assignments fail closed", async () => {
  const db = database(rows);
  assert.equal(
    await resolveOrganizationAssignment(
      db as any,
      { id: "manager-unscoped", role: "manager" },
      { organizationId: "org-1" },
    ),
    null,
  );
  assert.equal(
    await resolveOrganizationAssignment(
      db as any,
      { id: "owner-1", role: "owner" },
      { organizationId: "org-1", branchId: "branch-1", departmentId: "dept-2" },
    ),
    null,
  );
});

test("employee access is restricted to the administrator's complete persisted scope", async () => {
  const db = database(rows);
  assert.equal(
    await administratorCanAccessEmployee(
      db as any,
      { id: "manager-1", role: "manager" },
      "employee-1",
    ),
    true,
  );
  assert.equal(
    await administratorCanAccessEmployee(
      db as any,
      { id: "manager-1", role: "manager" },
      "employee-2",
    ),
    false,
  );
  assert.equal(
    await administratorCanAccessEmployee(
      db as any,
      { id: "manager-unscoped", role: "manager" },
      "employee-1",
    ),
    false,
  );
});

test("employee listing is bounded to persisted scope and fails closed", async () => {
  const db = database(rows, [{ id: "employee-1" }]);
  assert.deepEqual(
    await listEmployeeIdsInScope(db as any, {
      id: "manager-1",
      role: "manager",
    }),
    ["employee-1"],
  );
  assert.deepEqual(
    await listEmployeeIdsInScope(db as any, {
      id: "manager-unscoped",
      role: "manager",
    }),
    [],
  );
  assert.deepEqual(
    await listEmployeeIdsInScope(db as any, {
      id: "employee-1",
      role: "staff",
    }),
    ["employee-1"],
  );
  assert.equal(
    await listEmployeeIdsInScope(db as any, {
      id: "owner-1",
      role: "owner",
    }),
    null,
  );
});
