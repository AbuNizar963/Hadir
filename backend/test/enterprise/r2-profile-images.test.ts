import assert from "node:assert/strict";
import { test } from "node:test";
import {
  handleProfileImageRequest,
  isProfileImageKeyForEmployee,
  hasValidWebpContainer,
  processProfileImageCleanupQueue,
  getProfileImageCleanupQueueStatus,
  replaceEmployeeProfileImage,
} from "../../src/r2";
import { createTestDb } from "./d1";

function createProfileImageTestDb() {
  return createTestDb();
}

function webpContainerFixture(): ArrayBuffer {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, bytes.byteLength - 8, true);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  bytes.set(new TextEncoder().encode("VP8 "), 12);
  view.setUint32(16, 10, true);
  return bytes.buffer;
}

function profileRequest(
  method: "GET" | "POST" | "DELETE",
  employeeId = "emp-1",
  body?: FormData,
): Request {
  return new Request(
    `https://hadir.local/api/employees/${encodeURIComponent(employeeId)}/avatar`,
    { method, ...(body ? { body } : {}) },
  );
}

const owner = { id: "owner-1", name: "مالك", role: "owner" as const };

test("WebP validation checks RIFF, WEBP, image chunk and declared file length", () => {
  assert.equal(hasValidWebpContainer(webpContainerFixture()), true);

  const invalidSignature = new Uint8Array(webpContainerFixture());
  invalidSignature[8] = 0;
  assert.equal(hasValidWebpContainer(invalidSignature.buffer), false);

  const invalidLength = new Uint8Array(webpContainerFixture());
  new DataView(invalidLength.buffer).setUint32(4, 999, true);
  assert.equal(hasValidWebpContainer(invalidLength.buffer), false);

  const invalidChunk = new Uint8Array(webpContainerFixture());
  invalidChunk.set(new TextEncoder().encode("HTML"), 12);
  assert.equal(hasValidWebpContainer(invalidChunk.buffer), false);

  const truncatedChunk = new Uint8Array(webpContainerFixture());
  new DataView(truncatedChunk.buffer).setUint32(16, 100, true);
  assert.equal(hasValidWebpContainer(truncatedChunk.buffer), false);
});

test("profile image object keys are restricted to the requested employee", () => {
  assert.equal(
    isProfileImageKeyForEmployee("emp-1", "employees/emp-1/avatar.webp"),
    true,
  );
  assert.equal(
    isProfileImageKeyForEmployee(
      "emp-1",
      "employees/emp-1/avatar-123e4567-e89b-42d3-a456-426614174000.webp",
    ),
    true,
  );
  assert.equal(
    isProfileImageKeyForEmployee("emp-1", "employees/emp-2/avatar.webp"),
    false,
  );
  assert.equal(
    isProfileImageKeyForEmployee("emp-1", "employees/emp-1/private.pdf"),
    false,
  );
});

test("profile image upload rejects MIME-spoofed WebP before writing to R2", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status) VALUES('emp-1','100','أحمد','active')",
  );

  let writes = 0;
  const bucket = {
    put: async () => {
      writes += 1;
    },
  };
  const form = new FormData();
  form.set(
    "file",
    new File(
      [new TextEncoder().encode("<html>not a WebP image</html>")],
      "avatar.webp",
      { type: "image/webp" },
    ),
  );

  const response = await handleProfileImageRequest(
    profileRequest("POST", "emp-1", form),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    owner,
    "*",
  );

  assert.equal(response?.status, 415);
  assert.equal(writes, 0);
  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<{ avatar: string | null }>();
  assert.equal(employee?.avatar, null);
});

test("profile image upload stores a validated image under a versioned employee-owned key", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active','employees/emp-2/avatar.webp')",
  );

  const writes: Array<{ key: string; body: ArrayBuffer }> = [];
  const deletedKeys: string[] = [];
  const bucket = {
    put: async (key: string, body: ArrayBuffer) => {
      writes.push({ key, body });
    },
    delete: async (key: string) => {
      deletedKeys.push(key);
    },
  };
  const form = new FormData();
  form.set(
    "file",
    new File([webpContainerFixture()], "avatar.webp", { type: "image/webp" }),
  );

  const response = await handleProfileImageRequest(
    profileRequest("POST", "emp-1", form),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    owner,
    "*",
  );

  assert.equal(response?.status, 200);
  assert.equal(writes.length, 1);
  assert.deepEqual(deletedKeys, []);
  assert.match(
    writes[0].key,
    /^employees\/emp-1\/avatar-[0-9a-f-]{36}\.webp$/i,
  );
  assert.equal(hasValidWebpContainer(writes[0].body), true);

  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<{ avatar: string | null }>();
  assert.equal(employee?.avatar, writes[0].key);
});

test("profile image GET does not read an R2 key belonging to another employee", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active','employees/emp-2/avatar.webp')",
  );

  let reads = 0;
  const bucket = {
    get: async () => {
      reads += 1;
      return null;
    },
  };

  const response = await handleProfileImageRequest(
    profileRequest("GET"),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    owner,
    "*",
  );

  assert.equal(response?.status, 404);
  assert.equal(reads, 0);
});

test("supervisors cannot read another employee's profile image", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active','employees/emp-1/avatar.webp')",
  );

  let reads = 0;
  const bucket = {
    get: async () => {
      reads += 1;
      return null;
    },
  };

  const response = await handleProfileImageRequest(
    profileRequest("GET", "emp-1"),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    { id: "emp-2", name: "مشرف", role: "supervisor" },
    "*",
  );

  assert.equal(response?.status, 403);
  assert.equal(reads, 0);
});

test("profile image deletion clears the database reference and durably queues R2 cleanup", async () => {
  const { DB } = createProfileImageTestDb();
  const storedKey = "employees/emp-1/avatar.webp";
  await DB.prepare(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active',?)",
  )
    .bind(storedKey)
    .run();

  const deletedKeys: string[] = [];
  const bucket = {
    delete: async (key: string) => {
      deletedKeys.push(key);
      throw new Error("simulated R2 cleanup failure");
    },
  };

  const response = await handleProfileImageRequest(
    profileRequest("DELETE"),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    owner,
    "*",
  );

  assert.equal(response?.status, 200);
  assert.deepEqual(deletedKeys, []);
  const cleanup = await DB.prepare(
    "SELECT status,employee_id,object_key FROM profile_image_cleanup_queue WHERE object_key=?",
  ).bind(storedKey).first<any>();
  assert.equal(cleanup?.status, "pending");
  assert.equal(cleanup?.employee_id, "emp-1");
  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<{ avatar: string | null }>();
  assert.equal(employee?.avatar, null);
});

test("managers cannot read profile images outside their assigned organization", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,organization_id) VALUES('emp-1','100','أحمد','active','org-1')",
  );
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,created_at) VALUES('manager-out','manager-out','hash','مدير خارج النطاق','manager',1,'org-2','2026-01-01T00:00:00.000Z')",
  );

  let reads = 0;
  const bucket = {
    get: async () => {
      reads += 1;
      return null;
    },
  };

  const response = await handleProfileImageRequest(
    profileRequest("GET", "emp-1"),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    { id: "manager-out", name: "مدير خارج النطاق", role: "manager" },
    "*",
  );

  assert.equal(response?.status, 403);
  assert.equal(reads, 0);
});

test("replacing a valid previous avatar queues it only after the new D1 pointer commits", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  const previousKey = "employees/emp-1/avatar-123e4567-e89b-42d3-a456-426614174000.webp";
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active','" + previousKey + "')",
  );
  const bucket = {
    put: async () => undefined,
    delete: async () => { throw new Error("unexpected synchronous delete"); },
    head: async () => null,
  };
  const form = new FormData();
  form.set("file", new File([webpContainerFixture()], "avatar.webp", { type: "image/webp" }));

  const response = await handleProfileImageRequest(
    profileRequest("POST", "emp-1", form),
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    owner,
    "*",
  );
  assert.equal(response?.status, 200);
  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<{ avatar: string | null }>();
  assert.ok(employee?.avatar);
  assert.notEqual(employee?.avatar, previousKey);
  const queued = await DB.prepare(
    "SELECT status,employee_id FROM profile_image_cleanup_queue WHERE object_key=?",
  ).bind(previousKey).first<any>();
  assert.equal(queued?.status, "pending");
  assert.equal(queued?.employee_id, "emp-1");
  const plan = d1.db.prepare(
    "EXPLAIN QUERY PLAN SELECT 1 FROM employees WHERE avatar=? LIMIT 1",
  ).all(previousKey) as any[];
  assert.ok(
    plan.map((item) => String(item.detail || "")).join(" ").includes("idx_employees_avatar_object_key"),
  );
});

test("profile image cleanup retries R2 failures and removes the queue row after verified deletion", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  const objectKey = "employees/emp-1/avatar-123e4567-e89b-42d3-a456-426614174000.webp";
  const now = new Date("2026-12-19T00:00:00.000Z");
  await DB.prepare(
    "INSERT INTO profile_image_cleanup_queue (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at) VALUES (?,?,?,'pending',0,?,?,?)",
  ).bind("cleanup-1", "emp-1", objectKey, now.toISOString(), now.toISOString(), now.toISOString()).run();
  const queuePlan = d1.db.prepare(
    "EXPLAIN QUERY PLAN SELECT id FROM profile_image_cleanup_queue WHERE status='pending' AND available_at<=? ORDER BY created_at ASC LIMIT 1",
  ).all(now.toISOString()) as any[];
  assert.ok(
    queuePlan.map((item) => String(item.detail || "")).join(" ").includes("idx_profile_image_cleanup_ready"),
  );

  let deleteAttempts = 0;
  let objectExists = true;
  const bucket = {
    delete: async () => {
      deleteAttempts += 1;
      if (deleteAttempts === 1) throw new Error("R2Unavailable");
      objectExists = false;
    },
    head: async () => objectExists ? ({ key: objectKey } as any) : null,
  };

  const first = await processProfileImageCleanupQueue(
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    1,
    now,
    () => 0,
  );
  assert.deepEqual(first, {
    available: true, processed: 1, deleted: 0, skipped: 0,
    failed: 1, deadLettered: 0, reclaimed: 0,
  });
  const retry = await DB.prepare(
    "SELECT status,attempts,available_at,last_error FROM profile_image_cleanup_queue WHERE id='cleanup-1'",
  ).first<any>();
  assert.equal(retry?.status, "pending");
  assert.equal(retry?.attempts, 1);
  assert.equal(retry?.last_error, "Error");
  assert.ok(Date.parse(retry.available_at) > now.getTime());
  const queueStatus = await getProfileImageCleanupQueueStatus({ DB: DB as any }, now);
  assert.equal(queueStatus.pending, 1);
  assert.equal(queueStatus.deadLettered, 0);

  const retryAt = new Date(Date.parse(retry.available_at) + 1_000);
  const second = await processProfileImageCleanupQueue(
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    1,
    retryAt,
    () => 0,
  );
  assert.equal(second.deleted, 1);
  assert.equal(deleteAttempts, 2);
  const remaining = await DB.prepare(
    "SELECT id FROM profile_image_cleanup_queue WHERE id='cleanup-1'",
  ).first<any>();
  assert.equal(remaining, null);
  const finalStatus = await getProfileImageCleanupQueueStatus({ DB: DB as any }, retryAt);
  assert.equal(finalStatus.pending, 0);
  assert.equal(finalStatus.deadLettered, 0);
});

test("profile image cleanup never deletes an object still referenced by an employee", async () => {
  const { DB, d1 } = createProfileImageTestDb();
  const objectKey = "employees/emp-1/avatar-123e4567-e89b-42d3-a456-426614174000.webp";
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active','" + objectKey + "')",
  );
  d1.exec(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-2','101','محمد','active','" + objectKey + "')",
  );
  const now = new Date("2026-12-19T00:00:00.000Z");
  await DB.prepare(
    "INSERT INTO profile_image_cleanup_queue (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at) VALUES (?,?,?,'pending',0,?,?,?)",
  ).bind("cleanup-referenced", "emp-1", objectKey, now.toISOString(), now.toISOString(), now.toISOString()).run();

  let deleteAttempts = 0;
  const bucket = {
    delete: async () => { deleteAttempts += 1; },
    head: async () => null,
  };
  const result = await processProfileImageCleanupQueue(
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    1,
    now,
    () => 0,
  );
  assert.equal(result.skipped, 1);
  assert.equal(deleteAttempts, 0);
  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<any>();
  assert.equal(employee.avatar, objectKey);
  const otherEmployee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-2'",
  ).first<any>();
  assert.equal(otherEmployee.avatar, objectKey);
  const queue = await DB.prepare(
    "SELECT id FROM profile_image_cleanup_queue WHERE id='cleanup-referenced'",
  ).first<any>();
  assert.equal(queue, null);
});

test("failed D1 pointer commit leaves the newly uploaded object durably scheduled for cleanup", async () => {
  const { DB } = createProfileImageTestDb();
  const previousKey = "employees/emp-1/avatar.webp";
  await DB.prepare(
    "INSERT INTO employees(id,job_number,name,status,avatar) VALUES('emp-1','100','أحمد','active',?)",
  ).bind(previousKey).run();

  const writes: string[] = [];
  const bucket = {
    put: async (key: string) => { writes.push(key); },
    delete: async () => undefined,
    head: async () => null,
  };
  const failingDb = {
    prepare: DB.prepare.bind(DB),
    batch: async () => { throw new Error("D1Unavailable"); },
  };

  await assert.rejects(
    replaceEmployeeProfileImage(
      { DB: failingDb as any, PROFILE_IMAGES: bucket as any },
      "emp-1",
      webpContainerFixture(),
      { id: "owner-1", role: "owner" },
    ),
    /D1Unavailable/,
  );
  assert.equal(writes.length, 1);
  const employee = await DB.prepare(
    "SELECT avatar FROM employees WHERE id='emp-1'",
  ).first<any>();
  assert.equal(employee.avatar, previousKey);
  const cleanup = await DB.prepare(
    "SELECT status,object_key FROM profile_image_cleanup_queue WHERE employee_id='emp-1'",
  ).first<any>();
  assert.equal(cleanup.status, "pending");
  assert.equal(cleanup.object_key, writes[0]);
});

test("profile image cleanup dead-letters after the bounded eighth failed attempt", async () => {
  const { DB } = createProfileImageTestDb();
  const objectKey = "employees/emp-1/avatar-123e4567-e89b-42d3-a456-426614174000.webp";
  const now = new Date("2026-12-19T00:00:00.000Z");
  await DB.prepare(
    "INSERT INTO profile_image_cleanup_queue (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at) VALUES (?,?,?,'pending',7,?,?,?)",
  ).bind("cleanup-terminal", "emp-1", objectKey, now.toISOString(), now.toISOString(), now.toISOString()).run();
  const bucket = {
    delete: async () => { throw new Error("R2Unavailable"); },
    head: async () => null,
  };

  const result = await processProfileImageCleanupQueue(
    { DB: DB as any, PROFILE_IMAGES: bucket as any },
    1,
    now,
    () => 0,
  );
  assert.equal(result.deadLettered, 1);
  const row = await DB.prepare(
    "SELECT status,attempts,last_error,lease_token,lease_until FROM profile_image_cleanup_queue WHERE id='cleanup-terminal'",
  ).first<any>();
  assert.equal(row.status, "dead_letter");
  assert.equal(row.attempts, 8);
  assert.equal(row.last_error, "MAX_ATTEMPTS_EXHAUSTED:Error");
  assert.equal(row.lease_token, null);
  assert.equal(row.lease_until, null);
  const status = await getProfileImageCleanupQueueStatus({ DB: DB as any }, now);
  assert.equal(status.deadLettered, 1);
});
