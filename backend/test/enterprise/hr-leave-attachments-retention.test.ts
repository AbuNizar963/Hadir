import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateHrLeaveAttachmentExpiry, cleanupExpiredHrLeaveAttachments } from "../../src/hr-leaves";
import { createTestDb } from "./d1";

test("attachment retention is opt-in and validates configured day counts", () => {
  assert.equal(calculateHrLeaveAttachmentExpiry("2026-01-01T00:00:00.000Z", "30"), "2026-01-31T00:00:00.000Z");
  assert.equal(calculateHrLeaveAttachmentExpiry("2026-01-01T00:00:00.000Z", undefined), null);
  assert.equal(calculateHrLeaveAttachmentExpiry("2026-01-01T00:00:00.000Z", "0"), null);
  assert.equal(calculateHrLeaveAttachmentExpiry("2026-01-01T00:00:00.000Z", "-1"), null);
  assert.equal(calculateHrLeaveAttachmentExpiry("invalid", "30"), null);
  assert.equal(calculateHrLeaveAttachmentExpiry("2026-01-01T00:00:00.000Z", "36501"), null);
});

test("expired leave attachments are removed from R2 and soft-deleted without losing failed retries", async () => {
  const d1 = createTestDb();
  d1.d1.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('leave-1','emp-1','annual','2026-01-01T00:00:00.000Z','2026-01-01T01:00:00.000Z',60,'اختبار','approved','retention-key','emp-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
  );
  d1.d1.exec(`
    INSERT INTO hr_leave_attachments(id,request_id,employee_id,object_key,file_name,content_type,size_bytes,sha256,uploaded_by,created_at,expires_at,deleted_at)
    VALUES
      ('expired-1','leave-1','emp-1','leave-attachments/expired-1','old.pdf','application/pdf',10,'hash-1','emp-1','2026-01-01T00:00:00.000Z','2026-11-01T00:00:00.000Z',NULL),
      ('expired-fail','leave-1','emp-1','leave-attachments/fail','retry.pdf','application/pdf',10,'hash-2','emp-1','2026-01-01T00:00:00.000Z','2026-11-02T00:00:00.000Z',NULL),
      ('future','leave-1','emp-1','leave-attachments/future','future.pdf','application/pdf',10,'hash-3','emp-1','2026-01-01T00:00:00.000Z','2027-01-01T00:00:00.000Z',NULL),
      ('already-deleted','leave-1','emp-1','leave-attachments/deleted','deleted.pdf','application/pdf',10,'hash-4','emp-1','2026-01-01T00:00:00.000Z','2026-10-01T00:00:00.000Z','2026-10-02T00:00:00.000Z')
  `);

  const deletedKeys: string[] = [];
  const bucket = {
    delete: async (key: string) => {
      if (key.endsWith("/fail")) throw new Error("simulated R2 outage");
      deletedKeys.push(key);
    },
  };

  const result = await cleanupExpiredHrLeaveAttachments(
    { DB: d1.DB as any, LEAVE_ATTACHMENTS: bucket as any } as any,
    new Date("2026-12-03T00:00:00.000Z"),
  );

  assert.deepEqual(result, { scanned: 2, deleted: 1, failed: 1, hasMore: false });
  assert.deepEqual(deletedKeys, ["leave-attachments/expired-1"]);

  const rows = await d1.DB.prepare(
    "SELECT id,deleted_at AS deletedAt FROM hr_leave_attachments ORDER BY id",
  ).all<any>();
  const byId = new Map(rows.results.map((row: any) => [row.id, row.deletedAt]));
  assert.equal(byId.get("expired-1"), "2026-12-03T00:00:00.000Z");
  assert.equal(byId.get("expired-fail"), null);
  assert.equal(byId.get("future"), null);
  assert.equal(byId.get("already-deleted"), "2026-10-02T00:00:00.000Z");
});
