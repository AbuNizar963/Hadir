import { test } from "node:test";
import assert from "node:assert/strict";
import { handleHrLeaveApi } from "../../src/hr-leaves";
import { createTestDb } from "./d1";

function request(path: string) {
  return new Request(`https://hadir.local${path}`, { method: "GET" });
}

function seedAttachmentDb() {
  const { DB, d1 } = createTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,organization_id) VALUES('emp-1','100','أحمد','active','org-1'),('emp-2','101','سارة','active','org-1')",
  );
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('mgr-out','mgr-out','hash','مدير خارج النطاق','manager',1,'org-2','2026-01-01T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('leave-1','emp-1','annual','2026-01-01T00:00:00.000Z','2026-01-01T01:00:00.000Z',60,'اختبار','approved','attachment-access-key','emp-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  d1.exec(
    "INSERT INTO hr_leave_attachments(id,request_id,employee_id,object_key,file_name,content_type,size_bytes,sha256,uploaded_by,created_at) VALUES('attachment-1','leave-1','emp-1','leave-attachments/attachment-1','private.pdf','application/pdf',10,'hash','emp-1','2026-01-01T00:00:00.000Z')",
  );
  return { DB };
}

test("an employee cannot list another employee's leave attachments", async () => {
  const { DB } = seedAttachmentDb();
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/leave-1/attachments"),
    { DB: DB as any, LEAVE_ATTACHMENTS: { get: async () => null } as any },
    { id: "emp-2", name: "سارة", role: "staff" },
    "*",
  );
  assert.equal(response?.status, 403, JSON.stringify(await response?.clone().json()));
});

test("a manager outside the employee organization cannot list leave attachments", async () => {
  const { DB } = seedAttachmentDb();
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/leave-1/attachments"),
    { DB: DB as any, LEAVE_ATTACHMENTS: { get: async () => null } as any },
    { id: "mgr-out", name: "مدير خارج النطاق", role: "manager" },
    "*",
  );
  assert.equal(response?.status, 403);
});

test("an owner can list leave attachments for an employee", async () => {
  const { DB } = seedAttachmentDb();
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/leave-1/attachments"),
    { DB: DB as any, LEAVE_ATTACHMENTS: { get: async () => null } as any },
    { id: "owner-1", name: "مالك", role: "owner" },
    "*",
  );
  assert.equal(response?.status, 200, JSON.stringify(await response?.clone().json()));
  const rows = await response!.json() as Array<{ id: string; fileName: string }>;
  assert.deepEqual(rows.map((row) => ({ id: row.id, fileName: row.fileName })), [
    { id: "attachment-1", fileName: "private.pdf" },
  ]);
});
