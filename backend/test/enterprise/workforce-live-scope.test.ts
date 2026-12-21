import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkforce } from "../../src/workforce";
import { TestD1 } from "./d1";

const manager = { id: "manager-live", role: "manager", name: "مدير القسم" };
const owner = { id: "owner-live", role: "owner", name: "المالك" };

async function scopedDatabase() {
  const db = new TestD1();
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Damascus',
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, code TEXT NOT NULL,
      name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, branch_id TEXT,
      code TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS violations (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning', occurred_at TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0, reason TEXT, status TEXT NOT NULL DEFAULT 'open',
      reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hr_leave_types (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      effective_from TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS hr_leave_requests (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, leave_type_id TEXT NOT NULL,
      start_at TEXT NOT NULL, end_at TEXT NOT NULL, requested_minutes INTEGER NOT NULL,
      reason TEXT NOT NULL, status TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, effective_end_at TEXT
    );
    CREATE TABLE IF NOT EXISTS hr_leave_approvals (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, sequence INTEGER NOT NULL,
      approver_role TEXT NOT NULL, approver_id TEXT, status TEXT NOT NULL DEFAULT 'pending',
      decided_at TEXT, created_at TEXT NOT NULL,
      UNIQUE(request_id,sequence)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, assignee_id TEXT,
      created_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'normal', due_at TEXT, completed_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS performance_reviews (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, period_start TEXT NOT NULL,
      period_end TEXT NOT NULL, attendance_score REAL NOT NULL DEFAULT 0,
      punctuality_score REAL NOT NULL DEFAULT 0, reliability_score REAL NOT NULL DEFAULT 0,
      overall_score REAL NOT NULL DEFAULT 0, notes TEXT, reviewer_id TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payroll_entries (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, period_start TEXT NOT NULL,
      period_end TEXT NOT NULL, regular_minutes INTEGER NOT NULL DEFAULT 0,
      overtime_minutes INTEGER NOT NULL DEFAULT 0, late_minutes INTEGER NOT NULL DEFAULT 0,
      absence_minutes INTEGER NOT NULL DEFAULT 0, adjustment_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft', approved_by TEXT, approved_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS anomaly_events (
      id TEXT PRIMARY KEY, employee_id TEXT, type TEXT NOT NULL,
      score REAL NOT NULL DEFAULT 0, evidence TEXT, status TEXT NOT NULL DEFAULT 'new',
      detected_at TEXT NOT NULL, resolved_at TEXT
    );
    CREATE TABLE IF NOT EXISTS ai_insights (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT, kind TEXT NOT NULL,
      title TEXT NOT NULL, summary TEXT NOT NULL, evidence TEXT,
      confidence REAL, created_at TEXT NOT NULL, expires_at TEXT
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
      ('manager-live','manager-live','hash','مدير القسم','manager',1,'org-a','branch-a','dept-a',datetime('now')),
      ('unscoped-live','unscoped-live','hash','مدير بلا نطاق','manager',1,NULL,NULL,NULL,datetime('now'));
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
    VALUES
      ('employee-visible','9101','موظف ضمن النطاق','active','org-a','branch-a','dept-a'),
      ('employee-other-dept','9102','موظف قسم آخر','active','org-a','branch-a','dept-b'),
      ('employee-other-org','9103','موظف مؤسسة أخرى','active','org-b',NULL,NULL);
    INSERT INTO violations(id,employee_id,type,occurred_at,minutes,status,created_at)
    VALUES
      ('violation-visible','employee-visible','late',datetime('now'),5,'open',datetime('now')),
      ('violation-other','employee-other-dept','late',datetime('now'),10,'open',datetime('now'));
    INSERT INTO hr_leave_types(
      id,code,name,effective_from,created_by,created_at,updated_at
    ) VALUES ('leave-type-annual','annual','إجازة سنوية','2026-01-01','owner-live',datetime('now'),datetime('now'));
    INSERT INTO hr_leave_requests(
      id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,
      idempotency_key,created_by,created_at,updated_at
    )
    VALUES
      ('leave-visible','employee-visible','leave-type-annual','2026-12-21T08:00:00.000Z','2026-12-22T16:00:00.000Z',960,'طلب ضمن النطاق','pending','leave-key-visible','employee-visible',datetime('now'),datetime('now')),
      ('leave-other','employee-other-dept','leave-type-annual','2026-12-21T08:00:00.000Z','2026-12-22T16:00:00.000Z',960,'طلب خارج النطاق','pending','leave-key-other','employee-other-dept',datetime('now'),datetime('now'));
    INSERT INTO tasks(id,title,assignee_id,created_by,status,priority,created_at,updated_at)
    VALUES
      ('task-visible','مهمة ضمن النطاق','employee-visible','manager-live','todo','normal',datetime('now'),datetime('now')),
      ('task-other','مهمة خارج النطاق','employee-other-dept','other-manager','todo','normal',datetime('now'),datetime('now')),
      ('task-own','مهمة إدارية خاصة',NULL,'manager-live','todo','normal',datetime('now'),datetime('now'));
    INSERT INTO performance_reviews(id,employee_id,period_start,period_end,created_at)
    VALUES
      ('review-visible','employee-visible','2026-12-01','2026-12-20',datetime('now')),
      ('review-other','employee-other-dept','2026-12-01','2026-12-20',datetime('now'));
    INSERT INTO payroll_entries(id,employee_id,period_start,period_end,created_at)
    VALUES
      ('pay-visible','employee-visible','2026-12-01','2026-12-20',datetime('now')),
      ('pay-other','employee-other-dept','2026-12-01','2026-12-20',datetime('now'));
    INSERT INTO anomaly_events(id,employee_id,type,detected_at)
    VALUES
      ('anomaly-visible','employee-visible','test',datetime('now')),
      ('anomaly-other','employee-other-dept','test',datetime('now'));
    INSERT INTO ai_insights(id,scope,scope_id,kind,title,summary,created_at)
    VALUES
      ('insight-visible','employee','employee-visible','test','مرئي','مرئي',datetime('now')),
      ('insight-other','employee','employee-other-dept','test','غير مرئي','غير مرئي',datetime('now')),
      ('insight-department','department','dept-a','test','القسم','القسم',datetime('now')),
      ('insight-organization','organization','org-a','test','المؤسسة','المؤسسة',datetime('now')),
      ('insight-global','dashboard',NULL,'test','عام','عام',datetime('now'));
    INSERT INTO escape_events(employee_id,status,timestamp)
    VALUES
      ('employee-visible','escaped',datetime('now')),
      ('employee-other-dept','escaped',datetime('now'));
    INSERT INTO attendance(
      id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code
    ) VALUES
      ('attendance-visible','employee-visible','9101','موظف ضمن النطاق','check-in',datetime('now'),0,0,0,'device-visible','127.0.0.1','qr-visible'),
      ('attendance-other','employee-other-dept','9102','موظف قسم آخر','check-in',datetime('now'),0,0,0,'device-other','127.0.0.1','qr-other');
  `);
  return db;
}

async function getLive(db: TestD1, actor: { id: string; role: string }) {
  return handleWorkforce(
    new Request("https://hadir.local/api/workforce/live?page=1&pageSize=20"),
    { DB: db as any },
    actor,
    "/api/workforce/live",
  );
}

test("workforce live restricts employee records and summary counts to the persisted scope", async () => {
  const db = await scopedDatabase();
  const response = await getLive(db, manager);
  assert.equal(response.status, 200);
  const payload = (await response.json()) as any;
  assert.deepEqual(payload.employees.map((employee: any) => employee.id), ["employee-visible"]);
  assert.deepEqual(payload.summary, { total: 1, active: 1, checkedIn: 1, checkedOut: 0 });
  assert.deepEqual(payload.pagination, { page: 1, pageSize: 20, total: 1, totalPages: 1 });
});

test("workforce live filters every employee-linked dataset and keeps only the manager's unassigned tasks", async () => {
  const db = await scopedDatabase();
  const response = await getLive(db, manager);
  const payload = (await response.json()) as any;
  assert.deepEqual(payload.violations.map((item: any) => item.id), ["violation-visible"]);
  assert.deepEqual(payload.leaveRequests.map((item: any) => item.id), ["leave-visible"]);
  assert.equal(payload.leaveRequests[0].type, "annual");
  assert.equal(payload.leaveRequests[0].start_date, "2026-12-21");
  assert.equal(payload.leaveRequests[0].end_date, "2026-12-22");
  assert.equal(payload.leaveRequests[0].status, "pending");
  assert.deepEqual(payload.tasks.map((item: any) => item.id).sort(), ["task-own", "task-visible"]);
  assert.deepEqual(payload.performance.map((item: any) => item.id), ["review-visible"]);
  assert.deepEqual(payload.payroll.map((item: any) => item.id), ["pay-visible"]);
  assert.deepEqual(payload.anomalies.map((item: any) => item.id), ["anomaly-visible"]);
  assert.deepEqual(
    payload.insights.map((item: any) => item.id).sort(),
    ["insight-department", "insight-organization", "insight-visible"],
  );
  assert.deepEqual(payload.escapes.map((item: any) => item.employee_id), ["employee-visible"]);
});

test("unscoped administrators receive no cross-organization workforce data", async () => {
  const db = await scopedDatabase();
  const response = await getLive(db, { id: "unscoped-live", role: "manager" });
  assert.equal(response.status, 200);
  const payload = (await response.json()) as any;
  assert.deepEqual(payload.employees, []);
  assert.deepEqual(payload.summary, { total: 0, active: 0, checkedIn: 0, checkedOut: 0 });
  for (const key of ["violations","leaveRequests","tasks","performance","payroll","anomalies","insights","escapes"]) {
    assert.deepEqual(payload[key], [], key);
  }
});

test("owners retain organization-wide workforce visibility", async () => {
  const db = await scopedDatabase();
  const response = await getLive(db, owner);
  assert.equal(response.status, 200);
  const payload = (await response.json()) as any;
  assert.equal(payload.employees.length, 3);
  assert.equal(payload.summary.total, 3);
  assert.equal(payload.violations.length, 2);
  assert.equal(payload.leaveRequests.length, 2);
  assert.equal(payload.payroll.length, 2);
  assert.equal(payload.escapes.length, 2);
});
