import assert from "node:assert/strict";
import test from "node:test";
import app from "../../src/app";
import { createTestDb } from "./d1";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function ensureEmployeeDirectoryColumns(
  d1: ReturnType<typeof createTestDb>["d1"],
) {
  const tableInfo = await d1
    .prepare("PRAGMA table_info(employees)")
    .all<any>();
  const existing = new Set(
    tableInfo.results.map((column: any) => String(column.name)),
  );
  const optionalColumns: Array<[string, string]> = [
    ["phone", "TEXT"],
    ["device_id", "TEXT"],
    ["device_label", "TEXT"],
    ["avatar", "TEXT"],
    ["role", "TEXT"],
    ["specialties_json", "TEXT"],
  ];

  for (const [name, type] of optionalColumns) {
    if (!existing.has(name)) {
      d1.exec(`ALTER TABLE employees ADD COLUMN ${name} ${type}`);
    }
  }
}

async function createDirectorySession(
  d1: ReturnType<typeof createTestDb>["d1"],
  account: {
    id: string;
    username: string;
    role: "owner" | "manager";
    organizationId?: string | null;
    branchId?: string | null;
    departmentId?: string | null;
  },
) {
  await ensureEmployeeDirectoryColumns(d1);
  d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_type TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      lat REAL NOT NULL DEFAULT 0,
      lng REAL NOT NULL DEFAULT 0,
      radius_meters REAL NOT NULL DEFAULT 100
    );
  `);
  await d1
    .prepare(
      "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at) VALUES(?,?,?,'مدير اختبار',?,1,?,?,?,datetime('now'))",
    )
    .bind(
      account.id,
      account.username,
      "test-hash",
      account.role,
      account.organizationId || null,
      account.branchId || null,
      account.departmentId || null,
    )
    .run();

  const token = `employee-directory-${account.id}-token`;
  await d1
    .prepare(
      "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
    )
    .bind(
      `session-${account.id}`,
      account.id,
      "admin",
      account.role,
      await tokenHash(token),
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();

  return async (path: string) =>
    app.fetch(
      new Request(`https://hadir.local${path}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      }),
      { DB: d1 as any, APP_TIMEZONE: "Asia/Damascus" } as any,
      {} as ExecutionContext,
    );
}

test("employee directory pagination is bounded and preserves the legacy array response", async () => {
  const { d1 } = createTestDb();
  const request = await createDirectorySession(d1, {
    id: "directory-owner",
    username: "directory-owner",
    role: "owner",
  });

  for (let index = 1; index <= 25; index += 1) {
    const id = `directory-${String(index).padStart(3, "0")}`;
    await d1
      .prepare(
        "INSERT INTO employees(id,job_number,name,status,is_vip,auto_check_in,auto_check_out) VALUES(?,?,?,'active',?,?,?)",
      )
      .bind(
        id,
        `directory-job-${index}`,
        `موظف ${String(index).padStart(3, "0")}`,
        index === 1 ? 1 : 0,
        index === 1 ? 1 : 0,
        0,
      )
      .run();
  }

  const first = await request("/api/employees?page=1&pageSize=20");
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as any;
  assert.equal(firstBody.employees.length, 20);
  assert.deepEqual(firstBody.pagination, {
    page: 1,
    pageSize: 20,
    total: 25,
    totalPages: 2,
  });
  assert.equal(firstBody.employees[0].id, "directory-001");
  assert.equal(firstBody.employees[0].isVip, true);
  assert.equal(firstBody.employees[0].autoCheckIn, true);
  assert.equal(firstBody.employees[0].autoCheckOut, false);

  const second = await request("/api/employees?page=2&pageSize=20");
  assert.equal(second.status, 200);
  const secondBody = (await second.json()) as any;
  assert.equal(secondBody.employees.length, 5);
  assert.equal(secondBody.employees[0].id, "directory-021");
  assert.equal(secondBody.pagination.total, 25);

  const invalid = await request("/api/employees?page=1&pageSize=101");
  assert.equal(invalid.status, 400);
  const unsafeOffset = await request(
    "/api/employees?page=9007199254740991&pageSize=100",
  );
  assert.equal(unsafeOffset.status, 400);

  const legacy = await request("/api/employees");
  assert.equal(legacy.status, 200);
  const legacyBody = await legacy.json();
  assert.ok(Array.isArray(legacyBody));
  assert.equal(legacyBody.length, 25);
});

test("employee directory pagination enforces administrator organization, branch, and department scope", async () => {
  const { d1 } = createTestDb();
  d1.exec(`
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
    INSERT INTO organizations(id,code,name,created_at,updated_at)
      VALUES('org-default','default','المؤسسة الرئيسية',datetime('now'),datetime('now')),
            ('org-other','other','مؤسسة أخرى',datetime('now'),datetime('now'));
    INSERT INTO branches(id,organization_id,code,name,created_at,updated_at)
      VALUES('branch-1','org-default','branch-1','الفرع الأول',datetime('now'),datetime('now')),
            ('branch-2','org-default','branch-2','الفرع الثاني',datetime('now'),datetime('now'));
    INSERT INTO departments(id,organization_id,branch_id,code,name,created_at,updated_at)
      VALUES('dept-1','org-default','branch-1','dept-1','القسم الأول',datetime('now'),datetime('now')),
            ('dept-2','org-default','branch-1','dept-2','القسم الثاني',datetime('now'),datetime('now'));
  `);

  const request = await createDirectorySession(d1, {
    id: "directory-manager",
    username: "directory-manager",
    role: "manager",
    organizationId: "org-default",
    branchId: "branch-1",
    departmentId: "dept-1",
  });

  const employees = [
    ["directory-visible", "directory-job-1", "موظف ضمن النطاق", "org-default", "branch-1", "dept-1"],
    ["directory-other-dept", "directory-job-2", "موظف قسم آخر", "org-default", "branch-1", "dept-2"],
    ["directory-other-branch", "directory-job-3", "موظف فرع آخر", "org-default", "branch-2", "dept-1"],
    ["directory-other-org", "directory-job-4", "موظف مؤسسة أخرى", "org-other", null, null],
  ] as const;

  for (const employee of employees) {
    await d1
      .prepare(
        "INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id) VALUES(?,?,?,'active',?,?,?)",
      )
      .bind(...employee)
      .run();
  }

  const response = await request("/api/employees?page=1&pageSize=20");
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.deepEqual(
    body.employees.map((employee: any) => employee.id),
    ["directory-visible"],
  );
  assert.equal(body.pagination.total, 1);
});
