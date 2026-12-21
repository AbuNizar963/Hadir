import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleEnterpriseApi } from "../../src/enterprise/api";

const owner = { id: "owner-1", name: "Owner", role: "owner" as const };
const manager = { id: "manager-1", name: "Manager", role: "manager" as const };
const origin = "https://hadir.test";

function jsonRequest(url: string, method: "GET" | "POST" | "PUT", body?: unknown) {
  return new Request(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function ensureEmployeePhone(d1: ReturnType<typeof createTestDb>["d1"]) {
  const columns = d1.db.prepare("PRAGMA table_info(employees)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "phone"))
    d1.exec("ALTER TABLE employees ADD COLUMN phone TEXT");
  if (!columns.some((column) => column.name === "specialties_json"))
    d1.exec("ALTER TABLE employees ADD COLUMN specialties_json TEXT NOT NULL DEFAULT '[]'");
}

function seedEmployee(d1: ReturnType<typeof createTestDb>["d1"]) {
  ensureEmployeePhone(d1);
  d1.exec(
    `INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
     VALUES('employee-1','1001','موظف الاختبار','active','org-1','branch-1','dept-1')`,
  );
  d1.exec(`
    UPDATE employees
       SET phone='0501234567',
           job_role='مقدم — مسؤول المناوبة',
           specialties_json='["تمريض","طوارئ"]',
           schedule_type='ADMIN',
           work_start_time='08:00',
           work_end_time='16:00',
           work_days_json='[0,1,2,3,4,5,6]'
     WHERE id='employee-1'
  `);
}

function seedAssignment(d1: ReturnType<typeof createTestDb>["d1"]) {
  d1.exec(
    `INSERT INTO daily_roster_assignments
      (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
     VALUES('2026-12-01:تمريض:employee-1','2026-12-01','تمريض','employee-1','مناوب','0999000000','ملاحظة','0','2026-12-01T00:00:00Z','owner-1','2026-12-01T00:00:00Z')`,
  );
}


test("daily roster approval requires a scoped manager submission and owner decision, then invalidates on edits", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES('manager-1','manager-1','hash','Manager','manager',1,'org-1','branch-1',NULL,'2026-12-01');
    INSERT INTO settings(key,value) VALUES('timezone','"Asia/Damascus"');
  `);

  const submit = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/submit", "POST", {
      month: "2026-12",
      specialties: ["تمريض"],
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(submit?.status, 200);
  assert.equal(((await submit!.json()) as any).status, "pending");

  const managerApprovalAttempt = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/approve", "POST", {
      month: "2026-12",
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(managerApprovalAttempt?.status, 403);
  const managerRejectAttempt = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/reject", "POST", {
      month: "2026-12",
      reason: "اختبار",
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(managerRejectAttempt?.status, 403);

  const ownerApproval = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/approve", "POST", {
      month: "2026-12",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(ownerApproval?.status, 200);
  assert.equal(((await ownerApproval!.json()) as any).status, "approved");

  const approvedState = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily/approval?month=2026-12"),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(approvedState?.status, 200);
  assert.equal(((await approvedState!.json()) as any).status, "approved");

  const changedSelection = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily/approval?month=2026-12&specialties=%5B%22%D8%B7%D9%88%D8%A7%D8%B1%D8%A6%22%5D"),
    { DB: DB as any },
    manager,
    origin,
  );
  const changedSelectionState = (await changedSelection!.json()) as any;
  assert.equal(changedSelectionState.status, "draft");
  assert.equal(changedSelectionState.stale, true);

  await d1.prepare(
    "UPDATE daily_roster_assignments SET notes='تعديل بعد الاعتماد' WHERE roster_date='2026-12-01'",
  ).run();
  const staleState = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily/approval?month=2026-12"),
    { DB: DB as any },
    manager,
    origin,
  );
  const stale = (await staleState!.json()) as any;
  assert.equal(stale.status, "draft");
  assert.equal(stale.stale, true);

  const resubmit = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/submit", "POST", {
      month: "2026-12",
      specialties: ["تمريض"],
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(resubmit?.status, 200);

  const rejected = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/approval/reject", "POST", {
      month: "2026-12",
      reason: "يرجى مراجعة توزيع المناوبات",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(rejected?.status, 200);
  assert.equal(((await rejected!.json()) as any).status, "rejected");
  const history = await d1.prepare(
    "SELECT action,actor_id FROM daily_roster_approval_events WHERE roster_month='2026-12' ORDER BY created_at,id",
  ).all<any>();
  assert.deepEqual(history.results.map((row: any) => row.action), [
    "submitted",
    "approved",
    "submitted",
    "rejected",
  ]);
});

test("monthly roster assignments, stale-row deletions, and templates roll back together on failure", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  d1.exec(`
    CREATE TRIGGER reject_second_daily_roster_template
    BEFORE INSERT ON daily_roster_templates
    WHEN NEW.specialty='طوارئ'
    BEGIN
      SELECT RAISE(ABORT, 'forced monthly roster template failure');
    END;
  `);

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialties: ["تمريض", "طوارئ"],
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-18", specialty: "طوارئ", employeeId: "employee-1" },
      ],
      deleteAssignments: [
        { rosterDate: "2026-12-01", specialty: "تمريض", employeeId: "employee-1" },
      ],
      template: { title: "جدول المناوبات", dailyPages: true },
    }),
    { DB: DB as any },
    owner,
    origin,
  );

  assert.equal(response?.status, 500);
  assert.match(String(((await response!.json()) as any).error), /لم تُعتمد التغييرات/);
  const assignmentCount = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM daily_roster_assignments",
  ).get() as { count: number };
  const templateCount = d1.db.prepare(
    "SELECT COUNT(*) AS count FROM daily_roster_templates",
  ).get() as { count: number };
  assert.equal(Number(assignmentCount.count), 1);
  assert.equal(Number(templateCount.count), 0);
  assert.equal(
    Number(
      (d1.db.prepare(
        "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='roster:daily:monthly-save'",
      ).get() as { count: number }).count,
    ),
    0,
  );
  const retainedAssignment = d1.db.prepare(
    "SELECT id FROM daily_roster_assignments WHERE id='2026-12-01:تمريض:employee-1'",
  ).get() as { id: string } | undefined;
  assert.equal(retainedAssignment?.id, "2026-12-01:تمريض:employee-1");
});

test("daily roster templates are isolated by organization and branch while owner templates remain legacy", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES
        ('manager-1','manager-1','hash','Manager 1','manager',1,'org-1','branch-1',NULL,'2026-12-01'),
        ('manager-2','manager-2','hash','Manager 2','manager',1,'org-1','branch-2',NULL,'2026-12-01'),
        ('manager-3','manager-3','hash','Manager 3','manager',1,'org-2','branch-1',NULL,'2026-12-01');
    INSERT INTO daily_roster_templates(id,specialty,config_json,updated_at,updated_by)
      VALUES('template:تمريض','تمريض','{"source":"owner"}','2026-12-01','owner-1');
    INSERT INTO daily_roster_templates_scoped
      (id,organization_id,branch_scope_id,department_scope_id,specialty,config_json,updated_at,updated_by)
      VALUES
        ('org1-branch1','org-1','branch-1','','تمريض','{"source":"org1-branch1"}','2026-12-01','manager-1'),
        ('org1-branch2','org-1','branch-2','','تمريض','{"source":"org1-branch2"}','2026-12-01','manager-2'),
        ('org2-branch1','org-2','branch-1','','تمريض','{"source":"org2-branch1"}','2026-12-01','manager-3');
  `);
  const read = async (actor: typeof manager) => {
    const response = await handleEnterpriseApi(
      new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12&specialty=%D8%AA%D9%85%D8%B1%D9%8A%D8%B6"),
      { DB: DB as any }, actor, origin,
    );
    assert.equal(response?.status, 200);
    return (await response!.json()) as any;
  };
  assert.deepEqual((await read(manager)).templates.map((row: any) => JSON.parse(row.configJson).source), ["org1-branch1"]);
  assert.deepEqual((await read({ ...manager, id: "manager-2" })).templates.map((row: any) => JSON.parse(row.configJson).source), ["org1-branch2"]);
  assert.deepEqual((await read({ ...manager, id: "manager-3" })).templates.map((row: any) => JSON.parse(row.configJson).source), ["org2-branch1"]);
  const ownerRead = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12&specialty=%D8%AA%D9%85%D8%B1%D9%8A%D8%B6"),
    { DB: DB as any }, owner, origin,
  );
  assert.equal(ownerRead?.status, 200);
  assert.deepEqual(((await ownerRead!.json()) as any).templates.map((row: any) => JSON.parse(row.configJson).source), ["owner"]);

  const save = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12", specialty: "تمريض", assignments: [],
      template: { source: "manager-write" },
    }),
    { DB: DB as any }, manager, origin,
  );
  assert.equal(save?.status, 200);
  const own = d1.db.prepare(
    "SELECT config_json AS configJson FROM daily_roster_templates_scoped WHERE organization_id='org-1' AND branch_scope_id='branch-1' AND specialty='تمريض'",
  ).get() as { configJson: string };
  assert.equal(JSON.parse(own.configJson).source, "manager-write");
  const otherBranch = d1.db.prepare(
    "SELECT config_json AS configJson FROM daily_roster_templates_scoped WHERE organization_id='org-1' AND branch_scope_id='branch-2' AND specialty='تمريض'",
  ).get() as { configJson: string };
  assert.equal(JSON.parse(otherBranch.configJson).source, "org1-branch2");
});

test("manager without an active organizational scope cannot read or save daily roster templates", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at)
      VALUES('manager-1','manager-1','hash','Manager','manager',1,NULL,'2026-12-01');
  `);
  const read = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any }, manager, origin,
  );
  assert.equal(read?.status, 403);
  assert.equal(((await read!.json()) as any).code, "ADMIN_SCOPE_REQUIRED");
  const save = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12", specialty: "تمريض", assignments: [], template: { title: "x" },
    }),
    { DB: DB as any }, manager, origin,
  );
  assert.equal(save?.status, 403);
  assert.equal(Number((d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_templates_scoped").get() as any).count), 0);
});

test("daily roster API denies staff reads and writes", async () => {
  const { DB } = createTestDb();
  const staff = { id: "employee-1", name: "Employee", role: "staff" as const };
  const read = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    staff,
    origin,
  );
  assert.equal(read?.status, 403);
  const issue = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/documents", "POST", {
      month: "2026-12",
      specialty: "تمريض",
    }),
    { DB: DB as any },
    staff,
    origin,
  );
  assert.equal(issue?.status, 403);
});

test("daily roster read is filtered to the manager's organization scope", async () => {
  const { DB, d1 } = createTestDb();
  ensureEmployeePhone(d1);
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES('manager-1','manager-1','hash','Manager','manager',1,'org-1','branch-1',NULL,'2026-12-01');
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
      VALUES
        ('employee-1','1001','ضمن النطاق','active','org-1','branch-1','dept-1'),
        ('employee-2','2002','خارج النطاق','active','org-2','branch-2',NULL);
    INSERT INTO daily_roster_assignments
      (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
      VALUES
        ('in-scope','2026-12-01','تمريض','employee-1','','','',0,'2026-12-01','manager-1','2026-12-01'),
        ('out-of-scope','2026-12-01','تمريض','employee-2','','','',1,'2026-12-01','owner-1','2026-12-01');
  `);
  const response = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(response?.status, 200);
  const payload = (await response!.json()) as any;
  assert.deepEqual(payload.assignments.map((row: any) => row.employeeId), ["employee-1"]);
});

test("issued roster snapshots get unique database-bound serials and remain retrievable", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily/documents";
  const issuePayload = {
    month: "2026-12",
    specialty: "تمريض",
    template: { title: "جدول المناوبات" },
    branding: { brandName: "حاضر", timezone: "Asia/Damascus" },
  };
  const first = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", issuePayload),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(first?.status, 201);
  const firstBody = (await first!.json()) as any;
  assert.equal(firstBody.document.documentNumber, "HADIR-DYR-00000001");
  const snapshot = JSON.parse(firstBody.document.snapshotJson);
  assert.equal(snapshot.assignments[0].employeeName, "موظف الاختبار");
  assert.equal(snapshot.assignments[0].jobRole, "مقدم — مسؤول المناوبة");
  assert.equal(snapshot.approval, null);

  const second = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", issuePayload),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(second?.status, 201);
  const secondBody = (await second!.json()) as any;
  assert.equal(secondBody.document.documentNumber, "HADIR-DYR-00000002");
  assert.notEqual(firstBody.document.documentNumber, secondBody.document.documentNumber);

  const list = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12&specialty=%D8%AA%D9%85%D8%B1%D9%8A%D8%B6"),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(list?.status, 200);
  const listBody = (await list!.json()) as any;
  assert.equal(listBody.documentsReady, true);
  assert.deepEqual(
    listBody.documents.map((document: any) => document.documentNumber),
    ["HADIR-DYR-00000002", "HADIR-DYR-00000001"],
  );
});

test("issued daily roster cancellation hides it from active versions but preserves the immutable snapshot", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  const issue = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/documents", "POST", {
      month: "2026-12",
      specialty: "تمريض",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(issue?.status, 201);
  const issued = ((await issue!.json()) as any).document;
  const cancelled = await handleEnterpriseApi(
    new Request(`https://hadir.test/api/enterprise/rosters/daily/documents/${issued.id}/cancel`, { method: "POST" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(cancelled?.status, 200);
  assert.equal(((await cancelled!.json()) as any).cancelled, true);

  const list = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(list?.status, 200);
  const payload = (await list!.json()) as any;
  assert.equal(payload.documents.length, 0);
  assert.equal(payload.cancelledDocuments.length, 1);
  assert.equal(payload.cancelledDocuments[0].documentNumber, issued.documentNumber);
  assert.ok(payload.cancelledDocuments[0].cancelledAt);

  const retained = await d1.prepare(
    "SELECT snapshot_json FROM daily_roster_documents WHERE id=?",
  ).bind(issued.id).first<any>();
  assert.equal(retained?.snapshot_json, issued.snapshotJson);
  const duplicate = await handleEnterpriseApi(
    new Request(`https://hadir.test/api/enterprise/rosters/daily/documents/${issued.id}/cancel`, { method: "POST" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(duplicate?.status, 409);
});

test("empty daily roster documents are isolated by issuer scope for listing and cancellation", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES
        ('manager-1','manager-1','hash','Manager One','manager',1,'org-1','branch-1',NULL,'2026-12-01'),
        ('manager-2','manager-2','hash','Manager Two','manager',1,'org-2','branch-2',NULL,'2026-12-01');
  `);
  const managerTwo = { id: "manager-2", name: "Manager Two", role: "manager" as const };
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily/documents";
  const issue = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", {
      month: "2026-12",
      dailyPages: true,
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(issue?.status, 201);
  const issued = ((await issue!.json()) as any).document;
  const issuedSnapshot = JSON.parse(issued.snapshotJson);
  assert.deepEqual(issuedSnapshot.issuedScope, {
    organizationId: "org-1",
    branchId: "branch-1",
    departmentId: null,
  });
  assert.equal(issuedSnapshot.assignments.length, 0);

  const sameScopeList = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(sameScopeList?.status, 200);
  assert.deepEqual(
    ((await sameScopeList!.json()) as any).documents.map((item: any) => item.id),
    [issued.id],
  );

  const otherScopeList = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    managerTwo,
    origin,
  );
  assert.equal(otherScopeList?.status, 200);
  assert.equal(((await otherScopeList!.json()) as any).documents.length, 0);

  const crossScopeCancellation = await handleEnterpriseApi(
    new Request(`https://hadir.test/api/enterprise/rosters/daily/documents/${issued.id}/cancel`, { method: "POST" }),
    { DB: DB as any },
    managerTwo,
    origin,
  );
  assert.equal(crossScopeCancellation?.status, 403);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_document_cancellations WHERE document_id=?").get(issued.id)?.count,
    0,
  );

  const ownScopeCancellation = await handleEnterpriseApi(
    new Request(`https://hadir.test/api/enterprise/rosters/daily/documents/${issued.id}/cancel`, { method: "POST" }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(ownScopeCancellation?.status, 200);

  const legacySnapshot = JSON.stringify({
    version: 1,
    month: "2026-12",
    assignments: [],
    issuedBy: { id: "owner-1", name: "Owner" },
  });
  const legacyInsert = await d1.prepare(
    "INSERT INTO daily_roster_documents(roster_month,specialty,snapshot_json,issued_at,issued_by) VALUES(?,?,?,?,?)",
  ).bind("2026-12", "", legacySnapshot, "2026-12-20T00:00:00.000Z", "owner-1").run();
  const legacyId = Number(legacyInsert.meta.last_row_id);

  const legacyList = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(((await legacyList!.json()) as any).documents.length, 0);

  const legacyCancellation = await handleEnterpriseApi(
    new Request(`https://hadir.test/api/enterprise/rosters/daily/documents/${legacyId}/cancel`, { method: "POST" }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(legacyCancellation?.status, 403);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_document_cancellations WHERE document_id=?").get(legacyId)?.count,
    0,
  );

  const ownerList = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    owner,
    origin,
  );
  const ownerPayload = (await ownerList!.json()) as any;
  assert.equal(ownerPayload.documents.length, 1);
  assert.equal(ownerPayload.cancelledDocuments.length, 1);
});

test("an empty or invalid daily roster cannot be issued", async () => {
  const { DB, d1 } = createTestDb();
  ensureEmployeePhone(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily/documents";
  const empty = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", { month: "2026-12", specialty: "تمريض" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(empty?.status, 409);
  const invalidMonth = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", { month: "2026-99", specialty: "تمريض" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(invalidMonth?.status, 400);
});

test("an existing daily roster assignment can be edited but not pointed to a missing employee", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const edit = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      id: "2026-12-01:تمريض:employee-1",
      rosterDate: "2026-12-02",
      specialty: "تمريض",
      employeeId: "employee-1",
      position: "محقق",
      phone: "0999111111",
      notes: "تعديل اختباري",
      sortOrder: 0,
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(edit?.status, 200);
  const updated = await d1
    .prepare("SELECT roster_date,position,phone,notes FROM daily_roster_assignments WHERE id=?")
    .bind("2026-12-01:تمريض:employee-1")
    .first<any>();
  assert.equal(updated?.roster_date, "2026-12-02");
  assert.equal(updated?.position, "محقق");
  assert.equal(updated?.phone, "0501234567");
  assert.equal(updated?.notes, "تعديل اختباري");

  const missingEmployee = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      id: "2026-12-01:تمريض:employee-1",
      rosterDate: "2026-12-03",
      specialty: "تمريض",
      employeeId: "employee-does-not-exist",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(missingEmployee?.status, 404);
});

test("monthly save accepts dated rows across specialties and applies stale-row deletions atomically", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const saved = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialties: ["تمريض", "طوارئ"],
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1", phone: "0999000000" },
        { rosterDate: "2026-12-18", specialty: "طوارئ", employeeId: "employee-1", phone: "0999111111" },
      ],
      deleteAssignments: [
        { rosterDate: "2026-12-01", specialty: "تمريض", employeeId: "employee-1" },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(saved?.status, 200);
  const savedPayload = (await saved!.json()) as any;
  assert.equal(savedPayload.count, 2);
  assert.equal(savedPayload.atomic, true);
  const rows = d1.db.prepare(
    "SELECT roster_date,specialty,phone FROM daily_roster_assignments ORDER BY roster_date",
  ).all() as Array<{ roster_date: string; specialty: string; phone: string }>;
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { roster_date: "2026-12-02", specialty: "تمريض", phone: "0501234567" },
    { roster_date: "2026-12-18", specialty: "طوارئ", phone: "0501234567" },
  ]);

  const legacy = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialty: "تمريض",
      assignments: [{ rosterDate: "2026-12-25", employeeId: "employee-1", phone: "0111111111" }],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(legacy?.status, 200);
  const legacyRow = d1.db.prepare(
    "SELECT specialty,phone FROM daily_roster_assignments WHERE roster_date='2026-12-25'",
  ).get() as { specialty: string; phone: string };
  assert.deepEqual({ ...legacyRow }, { specialty: "تمريض", phone: "0501234567" });

  const read = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/rosters/daily?month=2026-12"),
    { DB: DB as any },
    owner,
    origin,
  );
  const assignments = ((await read!.json()) as any).assignments;
  assert.equal(assignments[0].employeeName, "موظف الاختبار");
  assert.equal(assignments[0].jobNumber, "1001");
  assert.equal(assignments[0].jobRole, "مقدم — مسؤول المناوبة");
  assert.equal(assignments[0].phone, "0501234567");
});

test("monthly roster save rolls back deletes, inserts, and template updates when one batch statement fails", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  d1.exec(`
    INSERT INTO employees(
      id,job_number,name,status,organization_id,branch_id,department_id,
      specialties_json,schedule_type,work_start_time,work_end_time,work_days_json
    ) VALUES(
      'employee-2','1002','موظف ثانٍ','active','org-1','branch-1','dept-1',
      '["تمريض"]','ADMIN','08:00','16:00','[0,1,2,3,4,5,6]'
    );

    INSERT INTO daily_roster_templates(id,specialty,config_json,updated_at,updated_by)
    VALUES('template:تمريض','تمريض','{"version":"before"}','2026-12-01T00:00:00.000Z','owner-1');

    CREATE TRIGGER reject_second_monthly_roster_insert
    BEFORE INSERT ON daily_roster_assignments
    WHEN NEW.employee_id='employee-2'
    BEGIN
      SELECT RAISE(ABORT, 'simulated monthly roster statement failure');
    END;
  `);

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialties: ["تمريض"],
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-03", specialty: "تمريض", employeeId: "employee-2" },
      ],
      deleteAssignments: [
        { rosterDate: "2026-12-01", specialty: "تمريض", employeeId: "employee-1" },
      ],
      template: { version: "after" },
    }),
    { DB: DB as any },
    owner,
    origin,
  );

  assert.equal(response?.status, 500);
  assert.match(
    String(((await response!.json()) as any).error),
    /تعذر حفظ جدول المناوبات بالكامل/,
  );

  const assignments = d1.db.prepare(
    "SELECT roster_date AS rosterDate,employee_id AS employeeId FROM daily_roster_assignments ORDER BY roster_date,employee_id",
  ).all() as Array<{ rosterDate: string; employeeId: string }>;
  assert.deepEqual(assignments.map((row) => ({ ...row })), [
    { rosterDate: "2026-12-01", employeeId: "employee-1" },
  ]);

  const template = d1.db.prepare(
    "SELECT config_json AS configJson FROM daily_roster_templates WHERE specialty='تمريض'",
  ).get() as { configJson: string };
  assert.deepEqual(JSON.parse(template.configJson), { version: "before" });
});

test("monthly save validates actual dates, month membership, specialties, and duplicate rows before writing", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const invalidRows = [
    { rosterDate: "2026-02-29", specialty: "تمريض", employeeId: "employee-1" },
    { rosterDate: "2026-12-32", specialty: "تمريض", employeeId: "employee-1" },
    { rosterDate: "2027-01-01", specialty: "تمريض", employeeId: "employee-1" },
    { rosterDate: "2026-12-03", specialty: "طوارئ", employeeId: "employee-1" },
  ];
  for (const assignment of invalidRows) {
    const response = await handleEnterpriseApi(
      jsonRequest(endpoint, "PUT", {
        month: "2026-12",
        specialties: ["تمريض"],
        assignments: [assignment],
      }),
      { DB: DB as any },
      owner,
      origin,
    );
    assert.equal(response?.status, 400);
  }
  const duplicate = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialties: ["تمريض"],
      assignments: [
        { rosterDate: "2026-12-03", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-03", specialty: "تمريض", employeeId: "employee-1" },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(duplicate?.status, 409);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 0);
});

test("daily roster validates rotation-cycle workdays on the server", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec("UPDATE employees SET schedule_type='ROTATION',rotation_start_date='2026-12-01',rotation_days_on=4,rotation_days_off=4 WHERE id='employee-1'");

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      rosterDate: "2026-12-06",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(response?.status, 400);
  assert.match(String(((await response!.json()) as any).error), /جدول دوامه/);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 0);

  const scheduledDay = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      rosterDate: "2026-12-04",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(scheduledDay?.status, 200);
});

test("official roster document issuance rejects legacy assignments that fail eligibility", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  d1.exec("UPDATE employees SET specialties_json='[]' WHERE id='employee-1'");

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/documents", "POST", {
      month: "2026-12",
      specialties: ["تمريض"],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(response?.status, 409);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_documents").get()?.count, 0);
});

test("daily roster permits multiple eligible employees in one specialty on the same day", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec(`
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id,
      specialties_json,schedule_type,work_start_time,work_end_time,work_days_json)
    VALUES('employee-2','1002','موظف ثانٍ','active','org-1','branch-1','dept-1',
      '["تمريض"]','ADMIN','08:00','16:00','[0,1,2,3,4,5,6]');
  `);
  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialties: ["تمريض"],
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-2" },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(response?.status, 200);
  assert.equal(((await response!.json()) as any).count, 2);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments WHERE roster_date='2026-12-02' AND specialty='تمريض'").get()?.count,
    2,
  );
});

test("daily roster monthly save uses effective-dated schedules in its batch validation", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec(`
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,
      policy_version,created_at,created_by,reason
    ) VALUES(
      'monthly-effective-schedule','employee-1','2026-12-01',NULL,
      '{"kind":"FIXED","timezone":"UTC","workDays":[1],"segments":[{"start":"08:00","end":"16:00"}],"graceMinutes":10}',
      'p1','2026-12-01T00:00:00.000Z','owner-1','Monthly effective schedule test'
    );
  `);

  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const nonWorkingDay = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialty: "تمريض",
      assignments: [
        {
          rosterDate: "2026-12-02",
          specialty: "تمريض",
          employeeId: "employee-1",
        },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );

  assert.equal(nonWorkingDay?.status, 400);
  assert.match(String(((await nonWorkingDay!.json()) as any).error), /جدول دوامه/);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count,
    0,
  );
});

test("daily roster rejects malformed effective rotation schedules", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec(`
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,
      policy_version,created_at,created_by,reason
    ) VALUES(
      'invalid-rotation-schedule','employee-1','2026-12-01',NULL,
      '{"kind":"ROTATION","timezone":"UTC","workDays":[],"segments":[],"rotation":{"anchorDate":"invalid","onDays":4,"offDays":4,"startTime":"08:00","shiftDurationMinutes":1440}}',
      'p1','2026-12-01T00:00:00.000Z','owner-1','Invalid rotation test'
    );
  `);

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      rosterDate: "2026-12-04",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );

  assert.equal(response?.status, 400);
  assert.match(String(((await response!.json()) as any).error), /جدول دوامه/);
});

test("daily roster uses the effective-dated schedule instead of stale employee schedule columns", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec(`
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,
      policy_version,created_at,created_by,reason
    ) VALUES(
      'effective-schedule-1','employee-1','2026-12-01',NULL,
      '{"kind":"FIXED","timezone":"UTC","workDays":[1],"segments":[{"start":"08:00","end":"16:00"}],"graceMinutes":10}',
      'p1','2026-12-01T00:00:00.000Z','owner-1','Effective roster test'
    );
  `);

  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const nonWorkingDay = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      rosterDate: "2026-12-02",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(nonWorkingDay?.status, 400);
  assert.match(String(((await nonWorkingDay!.json()) as any).error), /جدول دوامه/);

  const workingDay = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      rosterDate: "2026-12-07",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(workingDay?.status, 200);
});

test("daily roster server rejects employees outside the specialty or scheduled workdays", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const wrongSpecialty = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      rosterDate: "2026-12-02",
      specialty: "جراحة",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(wrongSpecialty?.status, 400);
  assert.match(String(((await wrongSpecialty!.json()) as any).error), /الاختصاص/);

  d1.exec("UPDATE employees SET work_days_json='[0]' WHERE id='employee-1'");
  const nonWorkday = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      rosterDate: "2026-12-02",
      specialty: "تمريض",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(nonWorkday?.status, 400);
  assert.match(String(((await nonWorkday!.json()) as any).error), /جدول دوامه/);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 0);
});

test("single-day save accepts only a real date, and update preserves specialty and rejects duplicates", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  d1.exec(
    `INSERT INTO daily_roster_assignments
      (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
     VALUES('duplicate','2026-12-02','تمريض','employee-1','','','',0,'2026-12-01','owner-1','2026-12-01')`,
  );
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const invalid = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", { rosterDate: "2026-02-29", specialty: "تمريض", employeeId: "employee-1" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(invalid?.status, 400);
  const oneDay = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", { rosterDate: "2026-12-20", specialty: "تمريض", employeeId: "employee-1", phone: "0999000000" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(oneDay?.status, 200);
  const oneDayRow = d1.db.prepare(
    "SELECT roster_date,specialty,phone FROM daily_roster_assignments WHERE roster_date='2026-12-20'",
  ).get() as { roster_date: string; specialty: string; phone: string };
  assert.deepEqual({ ...oneDayRow }, { roster_date: "2026-12-20", specialty: "تمريض", phone: "0501234567" });
  const duplicate = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      id: "2026-12-01:تمريض:employee-1",
      rosterDate: "2026-12-02",
      specialty: "طوارئ",
      employeeId: "employee-1",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(duplicate?.status, 409);
  const updated = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      id: "2026-12-01:تمريض:employee-1",
      rosterDate: "2026-12-03",
      specialty: "طوارئ",
      employeeId: "employee-1",
      phone: "0999000000",
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(updated?.status, 200);
  const record = d1.db.prepare(
    "SELECT roster_date,specialty,phone FROM daily_roster_assignments WHERE id='2026-12-01:تمريض:employee-1'",
  ).get() as { roster_date: string; specialty: string; phone: string };
  assert.deepEqual({ ...record }, { roster_date: "2026-12-03", specialty: "تمريض", phone: "0501234567" });
});

test("monthly and single-row saves deny employees outside the manager's scope", async () => {
  const { DB, d1 } = createTestDb();
  ensureEmployeePhone(d1);
  d1.exec(`
    INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at)
      VALUES('manager-1','manager-1','hash','Manager','manager',1,'org-1','branch-1',NULL,'2026-12-01');
    INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id,phone)
      VALUES('employee-out','9009','خارج النطاق','active','org-2','branch-2',NULL,'0555000000');
  `);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily";
  const monthSave = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialty: "تمريض",
      assignments: [{ rosterDate: "2026-12-04", employeeId: "employee-out" }],
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(monthSave?.status, 403);
  d1.exec(`INSERT INTO daily_roster_assignments(
    id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at
  ) VALUES('out-of-scope-delete','2026-12-04','تمريض','employee-out','','','',0,'2026-12-01','owner-1','2026-12-01')`);
  const deniedDelete = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      month: "2026-12",
      specialty: "تمريض",
      assignments: [],
      deleteAssignments: [
        { rosterDate: "2026-12-04", specialty: "تمريض", employeeId: "employee-out" },
      ],
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(deniedDelete?.status, 403);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments WHERE id='out-of-scope-delete'").get()?.count,
    1,
  );
  const singleSave = await handleEnterpriseApi(
    jsonRequest(endpoint, "PUT", {
      rosterDate: "2026-12-04",
      specialty: "تمريض",
      employeeId: "employee-out",
    }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(singleSave?.status, 403);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 1);
});

test("dailyPages issuance stores an independent page for every month date, including empty days and empty rosters", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  const save = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialties: ["تمريض", "طوارئ"],
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-18", specialty: "طوارئ", employeeId: "employee-1" },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(save?.status, 200);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily/documents";
  const issue = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", {
      month: "2026-12",
      specialties: ["تمريض", "طوارئ"],
      dailyPages: true,
      assignments: [
        { rosterDate: "2026-12-02", specialty: "تمريض", employeeId: "employee-1" },
        { rosterDate: "2026-12-18", specialty: "طوارئ", employeeId: "employee-1" },
      ],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(issue?.status, 201);
  const document = ((await issue!.json()) as any).document;
  const snapshot = JSON.parse(document.snapshotJson);
  assert.equal(snapshot.dailyPages, true);
  assert.deepEqual(snapshot.specialties, ["تمريض", "طوارئ"]);
  assert.equal(snapshot.assignments.length, 2);
  assert.equal(snapshot.pages.length, 31);
  assert.equal(snapshot.pages[0].rosterDate, "2026-12-01");
  assert.equal(snapshot.pages[0].assignments.length, 0);
  assert.equal(snapshot.pages[1].assignments[0].specialty, "تمريض");
  assert.equal(snapshot.pages[17].assignments[0].specialty, "طوارئ");

  const emptyIssue = await handleEnterpriseApi(
    jsonRequest(endpoint, "POST", { month: "2026-11", dailyPages: true }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(emptyIssue?.status, 201);
  const emptySnapshot = JSON.parse(((await emptyIssue!.json()) as any).document.snapshotJson);
  assert.equal(emptySnapshot.assignments.length, 0);
  assert.equal(emptySnapshot.pages.length, 30);
});

test("document issue reports migration 0052 when its document table is absent", async () => {
  const { DB, d1 } = createTestDb();
  ensureEmployeePhone(d1);
  d1.exec("DROP TABLE daily_roster_documents");
  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/documents", "POST", {
      month: "2026-12",
      dailyPages: true,
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(response?.status, 503);
  assert.match(String(((await response!.json()) as any).error), /0052/);
});

test("daily roster checkbox deselection deletes only the selected employee assignment within manager scope", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  seedAssignment(d1);
  const endpoint = "https://hadir.test/api/enterprise/rosters/daily?rosterDate=2026-12-01&specialty=%D8%AA%D9%85%D8%B1%D9%8A%D8%B6&employeeId=employee-1";
  const removed = await handleEnterpriseApi(
    new Request(endpoint, { method: "DELETE" }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(removed?.status, 200);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 0);

  d1.exec("INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at) VALUES('manager-1','manager-1','hash','Manager','manager',1,'org-1','branch-1',NULL,'2026-12-01')");
  d1.exec("INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id) VALUES('employee-out','9009','خارج النطاق','active','org-2','branch-2',NULL)");
  d1.exec("INSERT INTO daily_roster_assignments(id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at) VALUES('out-of-scope','2026-12-01','تمريض','employee-out','','','',0,'2026-12-01','owner-1','2026-12-01')");
  const denied = await handleEnterpriseApi(
    new Request(endpoint.replace("employee-1", "employee-out"), { method: "DELETE" }),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(denied?.status, 403);
  assert.equal(d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments").get()?.count, 1);
});


test("daily roster monthly save batches large employee lookups within D1's parameter limit", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  const employeeIds = Array.from(
    { length: 101 },
    (_, index) => `employee-${index + 1}`,
  );
  const additionalValues = employeeIds.slice(1).map((id, index) => {
    const number = index + 2;
    return `('${id}','${1000 + number}','موظف ${number}','active','org-1','branch-1','dept-1','["تمريض"]','ADMIN','08:00','16:00','[0,1,2,3,4,5,6]')`;
  });
  d1.exec(`
    INSERT INTO employees(
      id,job_number,name,status,organization_id,branch_id,department_id,
      specialties_json,schedule_type,work_start_time,work_end_time,work_days_json
    ) VALUES ${additionalValues.join(",")}
  `);

  const employeeLookupBatchSizes: number[] = [];
  const db = DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (!/FROM employees WHERE id IN/i.test(sql)) return statement;
    return {
      bind: (...params: unknown[]) => {
        employeeLookupBatchSizes.push(params.length);
        return statement.bind(...params);
      },
    };
  };

  const response = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialty: "تمريض",
      assignments: employeeIds.map((employeeId) => ({
        rosterDate: "2026-12-02",
        specialty: "تمريض",
        employeeId,
      })),
    }),
    { DB: db },
    owner,
    origin,
  );

  assert.equal(response?.status, 200);
  assert.equal(((await response!.json()) as any).count, 101);
  assert.deepEqual(employeeLookupBatchSizes, [96, 5]);
});


test("roster approval handles more than 100 specialties without exceeding D1 bindings", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  const specialties = Array.from(
    { length: 101 },
    (_, index) => `تخصص-${index + 1}`,
  );
  const values = specialties.map((specialty, index) => {
    const id = `2026-12-02:${specialty}:employee-1`;
    return `('${id}','2026-12-02','${specialty}','employee-1','مناوب','0501234567','',${index},'2026-12-01T00:00:00Z','owner-1','2026-12-01T00:00:00Z')`;
  });
  d1.exec(`
    INSERT INTO daily_roster_assignments(
      id,roster_date,specialty,employee_id,position,phone,notes,
      sort_order,created_at,created_by,updated_at
    ) VALUES ${values.join(",")}
  `);

  const specialtyQueryBindCounts: number[] = [];
  const db = DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (
      !/FROM daily_roster_assignments/i.test(sql) ||
      !/json_each\(\?\)/i.test(sql)
    ) return statement;
    return {
      bind: (...params: unknown[]) => {
        specialtyQueryBindCounts.push(params.length);
        return statement.bind(...params);
      },
    };
  };

  const response = await handleEnterpriseApi(
    jsonRequest(
      "https://hadir.test/api/enterprise/rosters/daily/approval/submit",
      "POST",
      { month: "2026-12", specialties },
    ),
    { DB: db },
    owner,
    origin,
  );

  assert.equal(response?.status, 200);
  assert.deepEqual(specialtyQueryBindCounts, [3, 3]);
  const snapshot = await d1.db.prepare(
    "SELECT specialties_json AS specialtiesJson,snapshot_hash AS snapshotHash FROM daily_roster_approval_state WHERE roster_month='2026-12'",
  ).get() as { specialtiesJson: string; snapshotHash: string };
  assert.equal(JSON.parse(snapshot.specialtiesJson).length, 101);
  assert.ok(snapshot.snapshotHash);
});


test("daily roster eligibility endpoint and monthly save share effective-dated schedule history", async () => {
  const { DB, d1 } = createTestDb();
  seedEmployee(d1);
  d1.exec(`
    UPDATE employees
       SET schedule_type='ROTATION',
           rotation_start_date='2026-12-10',
           rotation_days_on=2,
           rotation_days_off=2,
           work_days_json='[]'
     WHERE id='employee-1';

    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,
      policy_version,created_at,created_by,reason
    ) VALUES
      (
        'historical-fixed','employee-1','2026-12-01','2026-12-09',
        '{"kind":"FIXED","timezone":"UTC","workDays":[2],"segments":[{"start":"08:00","end":"16:00"}],"graceMinutes":10}',
        'p1','2026-12-01T00:00:00.000Z','owner-1','Historical fixed schedule'
      ),
      (
        'current-rotation','employee-1','2026-12-10',NULL,
        '{
          "kind": "ROTATION",
          "timezone": "UTC",
          "workDays": [],
          "segments": [{ "start": "08:00", "end": "08:00" }],
          "rotation": {
            "anchorDate": "2026-12-10",
            "onDays": 2,
            "offDays": 2,
            "startTime": "08:00",
            "shiftDurationMinutes": 2880
          },
          "graceMinutes": 10
        }',
        'p1','2026-12-10T00:00:00.000Z','owner-1','Current rotation schedule'
      );
  `);

  const eligibilityResponse = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily/eligibility", "POST", {
      month: "2026-12",
      employeeIds: ["employee-1"],
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(eligibilityResponse?.status, 200);
  const eligibilityPayload = (await eligibilityResponse!.json()) as {
    eligibleDates: Record<string, string[]>;
  };
  const eligibleDates = eligibilityPayload.eligibleDates["employee-1"];
  assert.deepEqual(eligibleDates, [
    "2026-12-01",
    "2026-12-08",
    "2026-12-10",
    "2026-12-11",
    "2026-12-14",
    "2026-12-15",
    "2026-12-18",
    "2026-12-19",
    "2026-12-22",
    "2026-12-23",
    "2026-12-26",
    "2026-12-27",
    "2026-12-30",
    "2026-12-31",
  ]);

  const saveResponse = await handleEnterpriseApi(
    jsonRequest("https://hadir.test/api/enterprise/rosters/daily", "PUT", {
      month: "2026-12",
      specialties: ["تمريض"],
      assignments: eligibleDates.map((rosterDate) => ({
        rosterDate,
        specialty: "تمريض",
        employeeId: "employee-1",
      })),
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(saveResponse?.status, 200);
  assert.equal(((await saveResponse!.json()) as any).count, eligibleDates.length);
  assert.equal(
    d1.db.prepare("SELECT COUNT(*) AS count FROM daily_roster_assignments WHERE employee_id='employee-1'").get()?.count,
    eligibleDates.length,
  );
  const rosterAudit = d1.db.prepare(
    "SELECT actor_id,action,subject,detail FROM enterprise_audit_log WHERE action='roster:daily:monthly-save'",
  ).get() as { actor_id: string; action: string; subject: string; detail: string } | undefined;
  assert.ok(rosterAudit);
  assert.equal(rosterAudit.actor_id, owner.id);
  assert.equal(rosterAudit.subject, "2026-12");
  assert.deepEqual(JSON.parse(rosterAudit.detail), {
    specialties: ["تمريض"],
    assignmentsSaved: eligibleDates.length,
    assignmentsDeleted: 0,
    templateUpdated: false,
  });
});
