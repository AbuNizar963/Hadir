import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveOrganizationAssignment } from "../../src/organizational-scope";

type Row = Record<string, unknown>;

function database(rows: Record<string, Row>) {
  return {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async first<T>() {
              const key = sql.includes("FROM admin_accounts")
                ? `admin:${String(values[0])}`
                : sql.includes("FROM organizations")
                  ? `organization:${String(values[0])}`
                  : sql.includes("FROM branches")
                    ? `branch:${String(values[0])}`
                    : `department:${String(values[0])}`;
              return (rows[key] as T | undefined) ?? null;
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

test("unscoped administrator and cross-branch department assignments fail closed", async () => {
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
