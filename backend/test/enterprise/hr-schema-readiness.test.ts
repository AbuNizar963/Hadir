import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleHrLeaveApi } from "../../src/hr-leaves";

function makeRequest(
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
) {
  return new Request(`https://hadir.test${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("HR endpoints report missing core migrations as 503 instead of leaking SQL errors", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE hr_leave_types; DROP TABLE hr_leave_balances;");
  const response = await handleHrLeaveApi(
    makeRequest("/api/hr/leave-types"),
    { DB: DB as any },
    { id: "employee-1", role: "staff" },
    "*",
  );
  assert.equal(response?.status, 503);
  const payload = (await response!.json()) as any;
  assert.equal(payload.error, "HR_SCHEMA_NOT_READY");
  assert.ok(payload.missingTables.includes("hr_leave_types"));
  assert.ok(payload.missingTables.includes("hr_leave_balances"));
});

test("leave attachment endpoint identifies its missing migration after authorization", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE hr_leave_attachments;");
  d1.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('attachment-schema','employee-1','leave-type-1','2026-12-10T08:00:00Z','2026-12-10T16:00:00Z',480,'مرفق','pending','attachment-schema-key','employee-1','2026-12-01','2026-12-01')",
  );
  const bucket = {
    put: async () => undefined,
    get: async () => null,
    delete: async () => undefined,
  };
  const response = await handleHrLeaveApi(
    makeRequest("/api/hr/leave-requests/attachment-schema/attachments"),
    { DB: DB as any, LEAVE_ATTACHMENTS: bucket as any },
    { id: "owner-1", role: "owner" },
    "*",
  );
  assert.equal(response?.status, 503);
  const payload = (await response!.json()) as any;
  assert.equal(payload.error, "HR_SCHEMA_NOT_READY");
  assert.deepEqual(payload.missingTables, ["hr_leave_attachments"]);
});

test("delegation action reports its missing migration without breaking ordinary HR schema checks", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE hr_leave_approval_delegations;");
  d1.exec(
    "INSERT INTO hr_leave_requests(id,employee_id,leave_type_id,start_at,end_at,requested_minutes,reason,status,idempotency_key,created_by,created_at,updated_at) VALUES('delegation-schema','employee-1','leave-type-1','2026-12-10T08:00:00Z','2026-12-10T16:00:00Z',480,'تفويض','pending','delegation-schema-key','employee-1','2026-12-01','2026-12-01')",
  );
  d1.exec(
    "INSERT INTO hr_leave_approvals(id,request_id,sequence,approver_role,approver_id,status,created_at) VALUES('delegation-schema-step','delegation-schema',1,'manager','manager-1','pending','2026-12-01')",
  );
  const response = await handleHrLeaveApi(
    makeRequest("/api/hr/leave-requests/delegation-schema", "PATCH", {
      action: "delegate",
      toApproverId: "manager-2",
      reason: "تغطية مؤقتة",
    }),
    { DB: DB as any },
    { id: "owner-1", role: "owner" },
    "*",
  );
  assert.equal(response?.status, 503);
  const payload = (await response!.json()) as any;
  assert.equal(payload.error, "HR_SCHEMA_NOT_READY");
  assert.deepEqual(payload.missingTables, ["hr_leave_approval_delegations"]);
});
