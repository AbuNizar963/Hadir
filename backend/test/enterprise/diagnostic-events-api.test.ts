import assert from "node:assert/strict";
import { test } from "node:test";
import { handleDiagnosticEvents } from "../../src/diagnostic-events-api";
import { DIAGNOSTIC_CODES } from "../../src/diagnostics";

const env = { DB: {} } as unknown as Parameters<typeof handleDiagnosticEvents>[1];
const manager = { id: "manager-test", role: "manager" };

function request(method: string, body?: string): Request {
  return new Request("https://hadir.test/api/diagnostics/events", {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body,
  });
}

test("diagnostic ingestion requires an authenticated actor", async () => {
  const response = await handleDiagnosticEvents(request("POST", "{}"), env, null);
  assert.equal(response?.status, 401);
});

test("diagnostic ingestion rejects unknown client-supplied codes before database access", async () => {
  const response = await handleDiagnosticEvents(
    request("POST", JSON.stringify({ code: "ARBITRARY_CLIENT_ERROR" })),
    env,
    manager,
  );
  assert.equal(response?.status, 400);
});

test("diagnostic ingestion enforces a bounded request body", async () => {
  const response = await handleDiagnosticEvents(request("POST", "x".repeat(8193)), env, manager);
  assert.equal(response?.status, 413);
});

test("diagnostic ingestion rejects unsupported methods", async () => {
  const response = await handleDiagnosticEvents(request("PUT"), env, manager);
  assert.equal(response?.status, 405);
});

test("API network failures are classified as actionable errors by the server catalog", () => {
  assert.equal(DIAGNOSTIC_CODES.API_NETWORK_UNAVAILABLE.level, "error");
  assert.equal(DIAGNOSTIC_CODES.API_NETWORK_UNAVAILABLE.action, "retry");
  assert.equal(DIAGNOSTIC_CODES.API_SERVER_ERROR.level, "error");
});
