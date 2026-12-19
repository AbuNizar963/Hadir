import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHrLeaveAttachmentContentDisposition, handleHrLeaveApi } from "../../src/hr-leaves";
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

test("attachment upload and deletion are recorded in the immutable enterprise audit log", async () => {
  const { DB } = seedAttachmentDb();
  const putKeys: string[] = [];
  const deletedKeys: string[] = [];
  const bucket = {
    put: async (key: string) => { putKeys.push(key); },
    delete: async (key: string) => { deletedKeys.push(key); },
  };
  const form = new FormData();
  form.set("file", new File(
    [new TextEncoder().encode("%PDF-1.7 audited attachment")],
    "audited.pdf",
    { type: "application/pdf" },
  ));
  const uploaded = await handleHrLeaveApi(
    new Request("https://hadir.local/api/hr/leave-requests/leave-1/attachments", { method: "POST", body: form }),
    { DB: DB as any, LEAVE_ATTACHMENTS: bucket as any },
    { id: "owner-1", name: "مالك", role: "owner" },
    "*",
  );
  assert.equal(uploaded?.status, 201);
  const payload = await uploaded!.json() as { id: string };
  assert.equal(putKeys.length, 1);
  const uploadAudit = await DB.prepare(
    "SELECT action,subject,detail FROM enterprise_audit_log WHERE action='HR_LEAVE_ATTACHMENT_UPLOADED'",
  ).first<any>();
  assert.equal(uploadAudit?.action, "HR_LEAVE_ATTACHMENT_UPLOADED");
  assert.equal(uploadAudit?.subject, "leave-request:leave-1");
  assert.equal(JSON.parse(uploadAudit?.detail || "{}").attachmentId, payload.id);

  const deleted = await handleHrLeaveApi(
    new Request(`https://hadir.local/api/hr/leave-requests/leave-1/attachments/${payload.id}`, { method: "DELETE" }),
    { DB: DB as any, LEAVE_ATTACHMENTS: bucket as any },
    { id: "owner-1", name: "مالك", role: "owner" },
    "*",
  );
  assert.equal(deleted?.status, 200);
  assert.deepEqual(deletedKeys, putKeys);
  const deleteAudit = await DB.prepare(
    "SELECT action FROM enterprise_audit_log WHERE action='HR_LEAVE_ATTACHMENT_DELETED'",
  ).first<any>();
  assert.equal(deleteAudit?.action, "HR_LEAVE_ATTACHMENT_DELETED");
  const metadata = await DB.prepare(
    "SELECT deleted_at AS deletedAt FROM hr_leave_attachments WHERE id=?",
  ).bind(payload.id).first<any>();
  assert.ok(metadata?.deletedAt);
});

test("attachment upload rejects MIME-spoofed content before writing to R2", async () => {
  const { DB } = seedAttachmentDb();
  let puts = 0;
  const form = new FormData();
  form.set("file", new File(
    [new TextEncoder().encode("<html>not a PDF</html>")],
    "spoofed.pdf",
    { type: "application/pdf" },
  ));
  const response = await handleHrLeaveApi(
    new Request("https://hadir.local/api/hr/leave-requests/leave-1/attachments", { method: "POST", body: form }),
    { DB: DB as any, LEAVE_ATTACHMENTS: { put: async () => { puts += 1; } } as any },
    { id: "owner-1", name: "مالك", role: "owner" },
    "*",
  );
  assert.equal(response?.status, 415);
  assert.equal(puts, 0);
});

test("successful leave attachment downloads are recorded before the file is served", async () => {
  const { DB } = seedAttachmentDb();
  await DB.prepare("UPDATE hr_leave_attachments SET file_name=? WHERE id=?")
    .bind("مرفق طبي.pdf", "attachment-1").run();
  const response = await handleHrLeaveApi(
    request("/api/hr/leave-requests/leave-1/attachments/attachment-1"),
    {
      DB: DB as any,
      LEAVE_ATTACHMENTS: {
        get: async () => ({ body: new Response("private PDF bytes").body }),
      } as any,
    },
    { id: "owner-1", name: "مالك", role: "owner" },
    "*",
  );
  assert.equal(response?.status, 200);
  assert.match(response!.headers.get("content-disposition") || "", /filename\*=UTF-8\x27\x27%D9%85%D8%B1%D9%81%D9%82/);
  assert.equal(await response!.text(), "private PDF bytes");
  const audit = await DB.prepare(
    "SELECT action,subject,detail FROM enterprise_audit_log WHERE action='HR_LEAVE_ATTACHMENT_DOWNLOADED'",
  ).first<any>();
  assert.equal(audit?.action, "HR_LEAVE_ATTACHMENT_DOWNLOADED");
  assert.equal(audit?.subject, "leave-request:leave-1");
  assert.equal(JSON.parse(audit?.detail || "{}").attachmentId, "attachment-1");
});

test("attachment download filenames remain valid ASCII headers and preserve UTF-8 names", () => {
  const header = buildHrLeaveAttachmentContentDisposition("مرفق طبي.pdf");
  assert.match(header, /^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
  assert.equal(header.includes("مرفق"), false);
  assert.match(header, /%D9%85%D8%B1%D9%81%D9%82/);
  assert.doesNotThrow(() => new Headers({ "content-disposition": header }));
});

test("attachment download filenames strip path separators and control characters", () => {
  const unsafeName = "../private" + String.fromCharCode(13, 10) + "\"file.pdf";
  const header = buildHrLeaveAttachmentContentDisposition(unsafeName);
  assert.doesNotMatch(header, /[\r\n]/);
  assert.doesNotMatch(header, /filename="[^"]*\.\.\//);
  assert.doesNotThrow(() => new Headers({ "content-disposition": header }));
});

test("attachment deletion can be retried when D1 fails after the R2 object is removed", async () => {
  const { DB } = seedAttachmentDb();
  let failNextBatch = true;
  const retryableDb = new Proxy(DB as any, {
    get(target, property) {
      if (property === "batch") {
        return async (statements: unknown[]) => {
          if (failNextBatch) {
            failNextBatch = false;
            throw new Error("simulated transient D1 outage");
          }
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  let deleteCalls = 0;
  const bucket = {
    delete: async () => {
      // R2 delete is idempotent; repeating it for an already-absent key is safe.
      deleteCalls += 1;
    },
  };
  const deleteRequest = () => new Request(
    "https://hadir.local/api/hr/leave-requests/leave-1/attachments/attachment-1",
    { method: "DELETE" },
  );
  const actor = { id: "owner-1", name: "مالك", role: "owner" };

  const first = await handleHrLeaveApi(
    deleteRequest(),
    { DB: retryableDb, LEAVE_ATTACHMENTS: bucket as any },
    actor,
    "*",
  );
  assert.equal(first?.status, 503);
  const pendingMetadata = await DB.prepare(
    "SELECT deleted_at AS deletedAt FROM hr_leave_attachments WHERE id=?",
  ).bind("attachment-1").first<any>();
  assert.equal(pendingMetadata?.deletedAt, null);

  const retry = await handleHrLeaveApi(
    deleteRequest(),
    { DB: retryableDb, LEAVE_ATTACHMENTS: bucket as any },
    actor,
    "*",
  );
  assert.equal(retry?.status, 200);
  assert.equal(deleteCalls, 2);

  const completedMetadata = await DB.prepare(
    "SELECT deleted_at AS deletedAt FROM hr_leave_attachments WHERE id=?",
  ).bind("attachment-1").first<any>();
  assert.ok(completedMetadata?.deletedAt);
  const audit = await DB.prepare(
    "SELECT COUNT(*) AS count FROM enterprise_audit_log WHERE action='HR_LEAVE_ATTACHMENT_DELETED'",
  ).first<any>();
  assert.equal(Number(audit?.count), 1);
});
