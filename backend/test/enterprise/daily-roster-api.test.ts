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

function seedEmployee(d1: ReturnType<typeof createTestDb>["d1"]) {
  d1.exec(
    `INSERT INTO employees(id,job_number,name,status,organization_id,branch_id,department_id)
     VALUES('employee-1','1001','موظف الاختبار','active','org-1','branch-1','dept-1')`,
  );
}

function seedAssignment(d1: ReturnType<typeof createTestDb>["d1"]) {
  d1.exec(
    `INSERT INTO daily_roster_assignments
      (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
     VALUES('2026-12-01:تمريض:employee-1','2026-12-01','تمريض','employee-1','مناوب','0999000000','ملاحظة','0','2026-12-01T00:00:00Z','owner-1','2026-12-01T00:00:00Z')`,
  );
}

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

test("an empty or invalid daily roster cannot be issued", async () => {
  const { DB } = createTestDb();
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
  assert.equal(updated?.phone, "0999111111");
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
