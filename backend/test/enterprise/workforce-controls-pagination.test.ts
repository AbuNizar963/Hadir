import assert from "node:assert/strict";
import test from "node:test";
import { workforceControls } from "../../src/automaticAttendance";
import { TestD1 } from "./d1";

const owner = { id: "owner-1", role: "owner", name: "مالك الاختبار" };
const manager = { id: "manager-1", role: "manager", name: "مدير الاختبار" };

function request(path: string) {
  return new Request(`https://hadir.local${path}`, { method: "GET" });
}

async function seedEmployees(db: TestD1, count: number) {
  for (let index = 0; index < count; index += 1) {
    const id = `employee-${String(index + 1).padStart(3, "0")}`;
    await db
      .prepare(
        "INSERT INTO employees(id,job_number,name,status) VALUES(?,?,?,'active')",
      )
      .bind(id, `job-${index + 1}`, `موظف ${String(index + 1).padStart(3, "0")}`)
      .run();
  }
}

async function seedOrganizationScope(db: TestD1) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Damascus',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  await db
    .prepare(
      "INSERT INTO organizations(id,code,name,timezone,active,created_at,updated_at) VALUES('org-default','default','المؤسسة الرئيسية','Asia/Damascus',1,datetime('now'),datetime('now')),('org-other','org-other','مؤسسة أخرى','Asia/Damascus',1,datetime('now'),datetime('now'))",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO branches(id,organization_id,code,name,active,created_at,updated_at) VALUES('branch-1','org-default','branch-1','الفرع الأول',1,datetime('now'),datetime('now')),('branch-2','org-default','branch-2','الفرع الثاني',1,datetime('now'),datetime('now'))",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO departments(id,organization_id,branch_id,code,name,active,created_at,updated_at) VALUES('dept-1','org-default','branch-1','dept-1','القسم الأول',1,datetime('now'),datetime('now')),('dept-2','org-default','branch-1','dept-2','القسم الثاني',1,datetime('now'),datetime('now'))",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at) VALUES('manager-1','manager-1','test-hash','مدير الاختبار','manager',1,'org-default','branch-1','dept-1',datetime('now')),('branch-manager','branch-manager','test-hash','مدير الفرع','manager',1,'org-default','branch-1',NULL,datetime('now')),('unscoped-manager','unscoped-manager','test-hash','مدير بلا نطاق','manager',1,NULL,NULL,NULL,datetime('now'))",
    )
    .run();

  const employees = [
    ["employee-visible", "job-visible", "موظف ضمن القسم", "org-default", "branch-1", "dept-1"],
    ["employee-other-dept", "job-dept", "موظف قسم آخر", "org-default", "branch-1", "dept-2"],
    ["employee-other-branch", "job-branch", "موظف فرع آخر", "org-default", "branch-2", "dept-1"],
    ["employee-other-org", "job-org", "موظف مؤسسة أخرى", "org-other", null, null],
  ] as const;

  for (const employee of employees) {
    await db
      .prepare(
        "INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id) VALUES(?,?,?,'active',?,?,?)",
      )
      .bind(...employee)
      .run();
  }
}

test("workforce controls pagination returns stable first and later owner pages", async () => {
  const db = new TestD1();
  await seedEmployees(db, 45);

  const first = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=20"),
    { DB: db as any },
    owner,
    "*",
  );
  assert.ok(first);
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as any;
  assert.equal(firstBody.employees.length, 20);
  assert.deepEqual(firstBody.pagination, {
    page: 1,
    pageSize: 20,
    total: 45,
    totalPages: 3,
  });
  assert.equal(firstBody.employees[0].id, "employee-001");

  const later = await workforceControls(
    request("/api/manager/workforce-controls?page=2&pageSize=20"),
    { DB: db as any },
    owner,
    "*",
  );
  assert.ok(later);
  const laterBody = (await later.json()) as any;
  assert.equal(laterBody.employees.length, 20);
  assert.equal(laterBody.employees[0].id, "employee-021");
  assert.equal(laterBody.employees.at(-1).id, "employee-040");
});

test("workforce controls pagination reports an empty page without hiding totals", async () => {
  const db = new TestD1();
  await seedEmployees(db, 3);

  const response = await workforceControls(
    request("/api/manager/workforce-controls?page=2&pageSize=20"),
    { DB: db as any },
    owner,
    "*",
  );
  assert.ok(response);
  const body = (await response.json()) as any;
  assert.deepEqual(body.employees, []);
  assert.deepEqual(body.pagination, {
    page: 2,
    pageSize: 20,
    total: 3,
    totalPages: 1,
  });
});

test("workforce controls listing restricts managers to their persisted department scope", async () => {
  const db = new TestD1();
  await seedOrganizationScope(db);

  const response = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=20"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.ok(response);
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.deepEqual(body.employees.map((employee: any) => employee.id), [
    "employee-visible",
  ]);
  assert.deepEqual(body.pagination, {
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
  });
});

test("workforce controls listing applies branch scope and fails closed for unscoped administrators", async () => {
  const db = new TestD1();
  await seedOrganizationScope(db);

  const branchManager = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=20"),
    { DB: db as any },
    { id: "branch-manager", role: "manager", name: "مدير الفرع" },
    "*",
  );
  assert.ok(branchManager);
  assert.equal(branchManager.status, 200);
  const branchBody = (await branchManager.json()) as any;
  assert.deepEqual(
    branchBody.employees.map((employee: any) => employee.id).sort(),
    ["employee-other-dept", "employee-visible"],
  );
  assert.equal(branchBody.pagination.total, 2);

  const unscoped = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=20"),
    { DB: db as any },
    { id: "unscoped-manager", role: "manager", name: "مدير بلا نطاق" },
    "*",
  );
  assert.ok(unscoped);
  assert.equal(unscoped.status, 403);
});

test("workforce controls pagination rejects unsafe page sizes and preserves scoped legacy arrays", async () => {
  const db = new TestD1();
  await seedOrganizationScope(db);

  const invalid = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=101"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.ok(invalid);
  assert.equal(invalid.status, 400);

  const unsafeOffset = await workforceControls(
    request("/api/manager/workforce-controls?page=9007199254740991&pageSize=100"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.ok(unsafeOffset);
  assert.equal(unsafeOffset.status, 400);

  const legacy = await workforceControls(
    request("/api/manager/workforce-controls"),
    { DB: db as any },
    manager,
    "*",
  );
  assert.ok(legacy);
  assert.equal(legacy.status, 200);
  const legacyBody = (await legacy.json()) as any;
  assert.ok(Array.isArray(legacyBody));
  assert.deepEqual(
    legacyBody.map((employee: any) => employee.id),
    ["employee-visible"],
  );
});

test("workforce controls does not treat similarly prefixed paths as the listing route", async () => {
  const db = new TestD1();
  const response = await workforceControls(
    request("/api/manager/workforce-controls-archive?page=1&pageSize=20"),
    { DB: db as any },
    owner,
    "*",
  );
  assert.equal(response, null);
});
