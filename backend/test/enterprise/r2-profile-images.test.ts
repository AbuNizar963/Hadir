import assert from "node:assert/strict";
import { test } from "node:test";
import {
  handleProfileImageRequest,
  isProfileImageKeyForEmployee,
  hasValidWebpContainer,
} from "../../src/r2";
import { createTestDb } from "./d1";

function createProfileImageTestDb() {
  const database = createTestDb();
  database.d1.exec("ALTER TABLE employees ADD COLUMN avatar TEXT");
  return database;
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

test("profile image deletion clears the database reference before R2 cleanup", async () => {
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
  assert.deepEqual(deletedKeys, [storedKey]);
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
