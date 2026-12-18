import assert from "node:assert/strict";
import test from "node:test";
import { workforceControls } from "../../src/automaticAttendance";
import { TestD1 } from "./d1";

const actor = { id: "manager-1", role: "manager", name: "مدير الاختبار" };

function request(path: string) {
  return new Request(`https://hadir.local${path}`, { method: "GET" });
}

async function seedEmployees(db: TestD1, count: number) {
  for (let index = 0; index < count; index += 1) {
    const id = `employee-${String(index + 1).padStart(3, "0")}`;
    await db
      .prepare(
        "INSERT INTO employees(id,job_number,name,status) VALUES(?,?,?,'active')",
      )
      .bind(id, `job-${index + 1}`, `موظف ${String(index + 1).padStart(3, "0")}`)
      .run();
  }
}

test("workforce controls pagination returns stable first and later pages", async () => {
  const db = new TestD1();
  await seedEmployees(db, 45);

  const first = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=20"),
    { DB: db as any },
    actor,
    "*",
  );
  assert.ok(first);
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as any;
  assert.equal(firstBody.employees.length, 20);
  assert.deepEqual(firstBody.pagination, {
    page: 1,
    pageSize: 20,
    total: 45,
    totalPages: 3,
  });
  assert.equal(firstBody.employees[0].id, "employee-001");

  const later = await workforceControls(
    request("/api/manager/workforce-controls?page=2&pageSize=20"),
    { DB: db as any },
    actor,
    "*",
  );
  assert.ok(later);
  const laterBody = (await later.json()) as any;
  assert.equal(laterBody.employees.length, 20);
  assert.equal(laterBody.employees[0].id, "employee-021");
  assert.equal(laterBody.employees.at(-1).id, "employee-040");
});

test("workforce controls pagination reports an empty final page without hiding totals", async () => {
  const db = new TestD1();
  await seedEmployees(db, 3);

  const response = await workforceControls(
    request("/api/manager/workforce-controls?page=2&pageSize=20"),
    { DB: db as any },
    actor,
    "*",
  );
  assert.ok(response);
  const body = (await response.json()) as any;
  assert.deepEqual(body.employees, []);
  assert.deepEqual(body.pagination, {
    page: 2,
    pageSize: 20,
    total: 3,
    totalPages: 1,
  });
});

test("workforce controls pagination rejects unsafe page sizes and preserves legacy array responses", async () => {
  const db = new TestD1();
  await seedEmployees(db, 2);

  const invalid = await workforceControls(
    request("/api/manager/workforce-controls?page=1&pageSize=101"),
    { DB: db as any },
    actor,
    "*",
  );
  assert.ok(invalid);
  assert.equal(invalid.status, 400);

  const legacy = await workforceControls(
    request("/api/manager/workforce-controls"),
    { DB: db as any },
    actor,
    "*",
  );
  assert.ok(legacy);
  assert.equal(legacy.status, 200);
  const legacyBody = (await legacy.json()) as any;
  assert.ok(Array.isArray(legacyBody));
  assert.equal(legacyBody.length, 2);
});
