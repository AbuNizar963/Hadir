import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleHrLeaveApi } from "../../src/hr-leaves";
import { completeExpiredHrLeaves } from "../../src/hr-leave-completion";

function seedLeave(d1: ReturnType<typeof createTestDb>, options: {
  id: string;
  status: string;
  endAt: string;
  actualReturnAt?: string | null;
}) {
  d1.DB.exec(
    "INSERT INTO employees(id,job_number,name,status,schedule_type,work_start_time,work_end_time,work_days_json,grace_period_minutes) VALUES('emp-1','100','أحمد','active','ADMIN','09:00','17:00','[0,1,2,3,4,5,6]',10)",
  );
  d1.DB.exec("INSERT INTO settings(key,value) VALUES('timezone','Asia/Damascus')");
  d1.DB.exec(
    "INSERT INTO hr_leave_types(id,code,name,unit,paid,default_entitlement_minutes,min_request_minutes,scope_type,effective_from,active,created_by,created_at,updated_at) VALUES('type-1','annual','إجازة سنوية','day',1,480,1,'organization','2026-01-01',1,'system','2026-01-01','2026-01-01')",
  );
  d1.DB.prepare(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,version,created_by,created_at,updated_at,actual_return_at) VALUES(?,?,?,?,?,480,'اختبار',?,?,1,'emp-1','2026-01-01','2026-01-01',?)",
  )
    .bind(
      options.id,
      "emp-1",
      "type-1",
      "2026-03-02T06:00:00.000Z",
      options.endAt,
      options.status,
      `request-${options.id}`,
      options.actualReturnAt || null,
    ).run();
}

function apiRequest(path: string, body: unknown) {
  return new Request(`https://hadir.local${path}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("normal completion closes expired approved leave exactly once and appends an event", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-complete-1",
    status: "approved",
    endAt: "2026-03-02T14:00:00.000Z",
  });
  const first = await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-03T00:00:00.000Z"),
  );
  const second = await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-03T00:05:00.000Z"),
  );
  const request = await d1.DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id=?",
  ).bind("leave-complete-1").first<any>();
  const events = await d1.DB.prepare(
    "SELECT to_status FROM hr_leave_request_events WHERE request_id=?",
  ).bind("leave-complete-1").all<any>();

  assert.equal(first.completed, 1);
  assert.equal(second.completed, 0);
  assert.equal(request.status, "returned");
  assert.equal(request.completed_at, "2026-03-03T00:00:00.000Z");
  assert.deepEqual(events.results.map((event: any) => event.to_status), ["completed"]);
});

test("extended leave completes once across repeated scheduler executions", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-extended-complete-1",
    status: "extended",
    endAt: "2026-03-05T14:00:00.000Z",
  });
  const first = await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-06T00:00:00.000Z"),
  );
  const second = await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-06T00:00:01.000Z"),
  );
  const request = await d1.DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id=?",
  ).bind("leave-extended-complete-1").first<any>();
  const events = await d1.DB.prepare(
    "SELECT from_status,to_status,idempotency_key FROM hr_leave_request_events WHERE request_id=?",
  ).bind("leave-extended-complete-1").all<any>();

  assert.equal(first.completed, 1);
  assert.equal(second.completed, 0);
  assert.equal(request.status, "returned");
  assert.ok(request.completed_at);
  assert.equal(events.results.length, 1);
  assert.equal(events.results[0].from_status, "extended");
  assert.equal(events.results[0].to_status, "completed");
  assert.equal(events.results[0].idempotency_key, "leave-completed:leave-extended-complete-1");
});

test("normal completion does not close a leave before its scheduled end", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-future-1",
    status: "approved",
    endAt: "2026-03-04T14:00:00.000Z",
  });
  const result = await completeExpiredHrLeaves(
    { DB: d1.DB as any },
    new Date("2026-03-03T00:00:00.000Z"),
  );
  const request = await d1.DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id=?",
  ).bind("leave-future-1").first<any>();

  assert.equal(result.completed, 0);
  assert.equal(request.status, "approved");
  assert.equal(request.completed_at, null);
});

test("a leave returned for correction can be edited and resubmitted", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-returned-for-edit-1",
    status: "returned",
    endAt: "2026-03-02T14:00:00.000Z",
  });
  const response = await handleHrLeaveApi(
    apiRequest("/api/hr/leave-requests/leave-returned-for-edit-1", {
      action: "edit",
      idempotencyKey: "edit-returned-for-edit-1",
      leaveTypeId: "type-1",
      startAt: "2026-03-03T06:00:00.000Z",
      endAt: "2026-03-03T14:00:00.000Z",
      reason: "تعديل بيانات الإجازة",
    }),
    { DB: d1.DB as any },
    { id: "emp-1", role: "staff" },
    "*",
  );
  const request = await d1.DB.prepare(
    "SELECT status,version FROM hr_leave_requests WHERE id=?",
  ).bind("leave-returned-for-edit-1").first<any>();

  assert.equal(response?.status, 200);
  assert.equal(request.status, "pending");
  assert.equal(request.version, 2);
});

test("leave extension rejects an overlapping request without consuming balance", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-extension-target",
    status: "approved",
    endAt: "2026-03-02T14:00:00.000Z",
  });
  d1.DB.exec(`
    INSERT INTO hr_leave_balances(employee_id,leave_type_id,period_start,period_end,closing_minutes,updated_at)
      VALUES ('emp-1','type-1','2026-01-01','2026-12-31',1440,'2026-01-01');
    INSERT INTO hr_leave_requests(
      id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,
      idempotency_key,created_by,created_at,updated_at
    ) VALUES (
      'leave-extension-conflict','emp-1','type-1','2026-03-03T06:00:00.000Z',
      '2026-03-03T14:00:00.000Z',480,'طلب متداخل','pending',
      'request-extension-conflict','emp-1','2026-01-01','2026-01-01'
    );
  `);

  const response = await handleHrLeaveApi(
    apiRequest("/api/hr/leave-requests/leave-extension-target", {
      action: "extend",
      idempotencyKey: "extend-conflict-123",
      newEndAt: "2026-03-03T14:00:00.000Z",
    }),
    { DB: d1.DB as any },
    { id: "owner-1", role: "owner" },
    "*",
  );
  const request = await d1.DB.prepare(
    "SELECT status,end_at,requested_minutes FROM hr_leave_requests WHERE id='leave-extension-target'",
  ).first<any>();
  const balance = await d1.DB.prepare(
    "SELECT consumed_minutes,closing_minutes FROM hr_leave_balances WHERE employee_id='emp-1' AND leave_type_id='type-1'",
  ).first<any>();
  const ledger = await d1.DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_ledger WHERE source_id='leave-extension-target'",
  ).first<any>();

  assert.equal(response?.status, 409);
  assert.equal(request.status, "approved");
  assert.equal(request.end_at, "2026-03-02T14:00:00.000Z");
  assert.equal(Number(request.requested_minutes), 480);
  assert.equal(Number(balance?.consumed_minutes), 0);
  assert.equal(Number(balance?.closing_minutes), 1440);
  assert.equal(Number(ledger?.count), 0);
});

test("failed R2 attachment deletion preserves the database attachment record", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-attachment-1",
    status: "pending",
    endAt: "2026-03-02T14:00:00.000Z",
  });
  d1.DB.exec(`
    CREATE TABLE IF NOT EXISTS hr_leave_attachments (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES hr_leave_requests(id) ON DELETE CASCADE,
      employee_id TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
      sha256 TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      deleted_at TEXT
    );
  `);
  d1.DB.prepare(
    "INSERT INTO hr_leave_attachments(id,request_id,employee_id,object_key,file_name,content_type,size_bytes,sha256,uploaded_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).bind(
    "attachment-1",
    "leave-attachment-1",
    "emp-1",
    "leave-attachments/leave-attachment-1/object-1",
    "medical-note.pdf",
    "application/pdf",
    1024,
    "a".repeat(64),
    "emp-1",
    "2026-03-01T00:00:00.000Z",
  ).run();

  const bucket = {
    delete: async () => {
      throw new Error("simulated R2 outage");
    },
  };
  const response = await handleHrLeaveApi(
    new Request(
      "https://hadir.local/api/hr/leave-requests/leave-attachment-1/attachments/attachment-1",
      { method: "DELETE" },
    ),
    { DB: d1.DB as any, LEAVE_ATTACHMENTS: bucket as any },
    { id: "emp-1", role: "staff" },
    "*",
  );
  const attachment = await d1.DB.prepare(
    "SELECT deleted_at FROM hr_leave_attachments WHERE id='attachment-1'",
  ).first<any>();

  assert.equal(response?.status, 502);
  assert.equal(attachment.deleted_at, null);
});

test("a leave returned early cannot be edited as if it were returned for correction", async () => {
  const d1 = createTestDb();
  seedLeave(d1, {
    id: "leave-early-return-1",
    status: "returned",
    endAt: "2026-03-02T14:00:00.000Z",
    actualReturnAt: "2026-03-02T10:00:00.000Z",
  });
  const response = await handleHrLeaveApi(
    apiRequest("/api/hr/leave-requests/leave-early-return-1", {
      action: "edit",
      idempotencyKey: "edit-early-return-1",
      leaveTypeId: "type-1",
      startAt: "2026-03-03T06:00:00.000Z",
      endAt: "2026-03-03T14:00:00.000Z",
      reason: "محاولة تعديل بعد العودة المبكرة",
    }),
    { DB: d1.DB as any },
    { id: "emp-1", role: "staff" },
    "*",
  );
  assert.equal(response?.status, 409);
});

test("overlapping completion runs create only one terminal event", async () => {
  const { DB } = createTestDb();
  DB.exec(`
    INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at)
      VALUES ('leave-completion-race','emp-1','annual','2026-04-01T06:00:00.000Z','2026-04-02T06:00:00.000Z',1440,'اختبار تزامن الإكمال','approved','completion-race-key','emp-1','2026-03-01T00:00:00.000Z','2026-03-01T00:00:00.000Z');
  `);
  const { completeExpiredHrLeaves } = await import("../../src/hr-leave-completion");
  const clock = new Date("2026-04-03T00:00:00.000Z");
  const results = await Promise.all([
    completeExpiredHrLeaves({ DB: DB as any }, clock),
    completeExpiredHrLeaves({ DB: DB as any }, clock),
  ]);
  assert.equal(results.reduce((sum, result) => sum + result.completed, 0), 1);
  const request = await DB.prepare(
    "SELECT status,completed_at FROM hr_leave_requests WHERE id='leave-completion-race'",
  ).first<any>();
  assert.equal(request?.status, "returned");
  assert.equal(request?.completed_at, clock.toISOString());
  const events = await DB.prepare(
    "SELECT COUNT(*) AS count FROM hr_leave_request_events WHERE request_id='leave-completion-race' AND idempotency_key='leave-completed:leave-completion-race'",
  ).first<any>();
  assert.equal(Number(events?.count), 1);
});
