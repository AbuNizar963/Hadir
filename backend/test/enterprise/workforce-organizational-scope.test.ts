import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkforce } from "../../src/workforce";
import { TestD1 } from "./d1";

const manager = { id: "manager-scope", role: "manager", name: "مدير القسم" };
const owner = { id: "owner-scope", role: "owner", name: "المالك" };

function request(
  method: string,
  body?: Record<string, unknown>,
): Request {
  return new Request("https://hadir.local/api/violations", {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function scopedDatabase() {
  const db = new TestD1();
  db.exec(`
    CREATE TABLE organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Damascus',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE branches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE violations (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      occurred_at TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.exec(`
    INSERT INTO organizations(id,code,name,created_at,updated_at)
    VALUES ('org-a','org-a','المؤسسة أ',datetime('now'),datetime('now')),
           ('org-b','org-b','المؤسسة ب',datetime('now'),datetime('now'));
    INSERT INTO branches(id,organization_id,code,name,created_at,updated_at)
    VALUES ('branch-a','org-a','branch-a','الفرع أ',datetime('now'),datetime('now')),
           ('branch-b','org-a','branch-b','الفرع ب',datetime('now'),datetime('now'));
    INSERT INTO departments(id,organization_id,branch_id,code,name,created_at,updated_at)
    VALUES ('dept-a','org-a','branch-a','dept-a','القسم أ',datetime('now'),datetime('now')),
           ('dept-b','org-a','branch-a','dept-b','القسم ب',datetime('now'),datetime('now'));
    INSERT INTO admin_accounts(
      id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at
    ) VALUES
      ('manager-scope','manager-scope','hash','مدير القسم','manager',1,'org-a','branch-a','dept-a',datetime('now')),
      ('unscoped-manager','unscoped-manager','hash','مدير بلا نطاق','manager',1,NULL,NULL,NULL,datetime('now'));
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
    VALUES
      ('employee-visible','9001','موظف ضمن النطاق','active','org-a','branch-a','dept-a'),
      ('employee-other-dept','9002','موظف قسم آخر','active','org-a','branch-a','dept-b'),
      ('employee-other-branch','9003','موظف فرع آخر','active','org-a','branch-b','dept-a'),
      ('employee-other-org','9004','موظف مؤسسة أخرى','active','org-b',NULL,NULL);
    INSERT INTO violations(id,employee_id,type,occurred_at,minutes,reason,status,created_at)
    VALUES
      ('violation-visible','employee-visible','late','2026-12-20T08:00:00.000Z',10,'تأخر','open','2026-12-20T08:00:00.000Z'),
      ('violation-other-dept','employee-other-dept','late','2026-12-20T08:00:00.000Z',15,'تأخر','open','2026-12-20T08:00:00.000Z'),
      ('violation-other-branch','employee-other-branch','late','2026-12-20T08:00:00.000Z',20,'تأخر','open','2026-12-20T08:00:00.000Z'),
      ('violation-other-org','employee-other-org','late','2026-12-20T08:00:00.000Z',25,'تأخر','open','2026-12-20T08:00:00.000Z');
  `);
  return db;
}

test("violation listing is limited to the administrator's persisted department scope", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    request("GET"),
    { DB: db as any },
    manager,
    "/api/violations",
  );
  assert.equal(response.status, 200);
  const violations = (await response.json()) as Array<{ id: string }>;
  assert.deepEqual(violations.map((item) => item.id), ["violation-visible"]);
});

test("unscoped administrators cannot read violations from across the organization", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    request("GET"),
    { DB: db as any },
    { id: "unscoped-manager", role: "manager", name: "مدير بلا نطاق" },
    "/api/violations",
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

test("violation creation rejects employees outside the administrator's scope", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    request("POST", {
      employeeId: "employee-other-org",
      type: "late",
      reason: "محاولة خارج النطاق",
    }),
    { DB: db as any },
    manager,
    "/api/violations",
  );
  assert.equal(response.status, 403);
  const count = db.db.prepare("SELECT COUNT(*) AS count FROM violations").get() as { count: number };
  assert.equal(Number(count.count), 4);
});

test("violation creation remains available for an employee inside the administrator's scope", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    request("POST", {
      employeeId: "employee-visible",
      type: "late",
      reason: "تأخر ضمن النطاق",
    }),
    { DB: db as any },
    manager,
    "/api/violations",
  );
  assert.equal(response.status, 201);
  const body = (await response.json()) as { violation: { employeeId: string } };
  assert.equal(body.violation.employeeId, "employee-visible");
});

test("violation review rejects records belonging to another department", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    new Request("https://hadir.local/api/violations/violation-other-dept", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "resolved" }),
    }),
    { DB: db as any },
    manager,
    "/api/violations/violation-other-dept",
  );
  assert.equal(response.status, 403);
  const violation = db.db.prepare(
    "SELECT status,reviewed_by AS reviewedBy FROM violations WHERE id='violation-other-dept'",
  ).get() as { status: string; reviewedBy: string | null };
  assert.equal(violation.status, "open");
  assert.equal(violation.reviewedBy, null);
});

test("owners retain organization-wide violation access", async () => {
  const db = await scopedDatabase();
  const response = await handleWorkforce(
    request("GET"),
    { DB: db as any },
    owner,
    "/api/violations",
  );
  assert.equal(response.status, 200);
  const violations = (await response.json()) as Array<{ id: string }>;
  assert.equal(violations.length, 4);
});
