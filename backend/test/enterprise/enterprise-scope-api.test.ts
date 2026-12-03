import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleEnterpriseApi } from "../../src/enterprise/api";

const manager = { id: "manager-1", name: "Manager", role: "manager" as const };

function seedScopedEmployees(d1: ReturnType<typeof createTestDb>["d1"]) {
  d1.exec(`
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at
    ) VALUES (
      'manager-1','manager','hash','Manager','manager',1,'org-1','branch-1',NULL,'2026-12-01'
    );
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
      VALUES
        ('employee-1','1001','In Scope','active','org-1','branch-1',NULL),
        ('employee-2','2002','Out of Scope','active','org-2','branch-2',NULL);
  `);
}

test("manager cannot ingest or read enterprise events for another organization", async () => {
  const { DB, d1 } = createTestDb();
  seedScopedEmployees(d1);

  const write = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        employeeId: "employee-2",
        type: "CHECK_IN",
        source: "ADMIN",
        idempotencyKey: "cross-org-event-0001",
        occurredAt: "2026-12-01T08:00:00Z",
      }),
    }),
    { DB: DB as any },
    manager,
    "*",
  );
  assert.equal(write?.status, 403);

  const read = await handleEnterpriseApi(
    new Request(
      "https://hadir.test/api/enterprise/events?employeeId=employee-2&from=2026-12-01&to=2026-12-01",
    ),
    { DB: DB as any },
    manager,
    "*",
  );
  assert.equal(read?.status, 403);
});

test("manager employee directory is limited to the persisted branch scope", async () => {
  const { DB, d1 } = createTestDb();
  seedScopedEmployees(d1);
  const response = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/employees"),
    { DB: DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 200);
  const payload = (await response!.json()) as any;
  assert.deepEqual(
    payload.employees.map((employee: any) => employee.id),
    ["employee-1"],
  );
});

test("manager cannot recompute attendance for employees outside their scope", async () => {
  const { DB, d1 } = createTestDb();
  seedScopedEmployees(d1);
  const response = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/evaluations/recompute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from: "2026-12-01",
        to: "2026-12-01",
        reason: "scope test",
        employeeIds: ["employee-2"],
      }),
    }),
    { DB: DB as any },
    manager,
    "*",
  );
  assert.equal(response?.status, 403);
});

test("organization-wide event and activity reports remain limited to the manager's branch", async () => {
  const { DB, d1 } = createTestDb();
  seedScopedEmployees(d1);
  const owner = { id: "owner-1", name: "Owner", role: "owner" as const };
  for (const employeeId of ["employee-1", "employee-2"]) {
    const created = await handleEnterpriseApi(
      new Request("https://hadir.test/api/enterprise/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId,
          type: "CHECK_IN",
          source: "ADMIN",
          idempotencyKey: `scoped-report-${employeeId}-01`,
          occurredAt: "2026-12-01T08:00:00.000Z",
        }),
      }),
      { DB: DB as any },
      owner,
      "*",
    );
    assert.equal(created?.status, 201);
  }
  const events = await handleEnterpriseApi(
    new Request(
      "https://hadir.test/api/enterprise/events?from=2026-12-01&to=2026-12-01",
    ),
    { DB: DB as any },
    manager,
    "*",
  );
  const eventPayload = (await events!.json()) as any;
  assert.deepEqual(
    eventPayload.events.map((event: any) => event.employeeId),
    ["employee-1"],
  );

  const activity = await handleEnterpriseApi(
    new Request(
      "https://hadir.test/api/enterprise/reports/activity?date=2026-12-01",
    ),
    { DB: DB as any },
    manager,
    "*",
  );
  const activityPayload = (await activity!.json()) as any;
  assert.equal(activity?.status, 200);
  assert.ok(
    activityPayload.events.every(
      (event: any) => event.employeeId === "employee-1",
    ),
  );
});
