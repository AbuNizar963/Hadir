import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { handleEnterpriseApi } from "../../src/enterprise/api";

const owner = { id: "owner-1", name: "Owner", role: "owner" as const };

test("enterprise attendance API reports missing migration tables as 503", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE raw_time_events;");
  const response = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ employeeId: "employee-1", eventType: "CHECK_IN" }),
    }),
    { DB: DB as any },
    owner,
    "*",
  );
  assert.equal(response?.status, 503);
  const payload = (await response!.json()) as any;
  assert.equal(payload.error, "ENTERPRISE_SCHEMA_NOT_READY");
  assert.deepEqual(payload.missingTables, ["raw_time_events"]);
});

test("enterprise contract remains available while attendance migrations are pending", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE raw_time_events;");
  const response = await handleEnterpriseApi(
    new Request("https://hadir.test/api/enterprise/contract"),
    { DB: DB as any },
    owner,
    "*",
  );
  assert.equal(response?.status, 200);
  const payload = (await response!.json()) as any;
  assert.ok(payload.contractVersion);
  assert.ok(payload.engineVersion);
});
