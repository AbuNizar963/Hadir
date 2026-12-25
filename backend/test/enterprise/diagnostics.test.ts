import assert from "node:assert/strict";
import test from "node:test";
import {
  createDiagnosticEvent,
  normalizeRequestId,
  redactDiagnosticValue,
  resetErrorCode,
  safeErrorSummary,
} from "../../src/diagnostics.ts";

test("request IDs accept only bounded safe identifiers and replace invalid input", () => {
  assert.equal(normalizeRequestId("req_12345678"), "req_12345678");
  for (const invalid of ["", "Bearer secret", "req_short", "req_" + "a".repeat(80), "req_abc;token=secret"]) {
    assert.match(normalizeRequestId(invalid), /^req_[a-f0-9]{32}$/);
  }
});

test("redaction removes sensitive nested fields and secret-like values", () => {
  const value = redactDiagnosticValue({
    actorRole: "owner",
    authorization: "Bearer abc123",
    nested: { client_secret: "dont-log", note: "token=abc123" },
    cookieHeader: "session=private",
    headerText: "Cookie: session=private123",
    apiHeader: "x-api-key: key-12345",
  });
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(serialized, /abc123|dont-log|private|private123|key-12345/);
  assert.match(serialized, /owner/);
  assert.match(serialized, /REDACTED/);
});

test("reset errors map to stable diagnostic codes without exposing raw messages", () => {
  assert.equal(resetErrorCode(new Error("RESET_D1_BATCH_FAILED: SQLITE_AUTH")), "RESET_D1_BATCH_FAILED");
  assert.equal(resetErrorCode(new Error("RESET_R2_PREFLIGHT_FAILED: denied")), "RESET_R2_PREFLIGHT_FAILED");
  assert.equal(resetErrorCode(new Error("RESET_DATABASE_QUICK_CHECK_ERROR")), "RESET_DATABASE_CHECK_FAILED");
});

test("diagnostic events use the versioned schema and redact before returning", () => {
  const event = createDiagnosticEvent({
    level: "error",
    code: "RESET_D1_BATCH_FAILED",
    service: "d1",
    phase: "d1.batch",
    operation: "batch",
    requestId: "req_12345678",
    actorRole: "owner",
    outcome: "failed",
    errorMessage: "Bearer super-secret",
  });
  assert.equal(event.schemaVersion, 1);
  assert.equal(event.actorRole, "owner");
  assert.doesNotMatch(JSON.stringify(event), /super-secret/);
});

test("provider diagnostics retain only known safe error markers", () => {
  assert.equal(safeErrorSummary(new Error("D1_ERROR: not authorized: SQLITE_AUTH")), "SQLITE_AUTH");
  assert.equal(safeErrorSummary(new Error("failed SQL: INSERT INTO users VALUES('private')")), "PROVIDER_OPERATION_FAILED");
});


test("backend diagnostics redact personal identifiers as well as credentials", () => {
  const event = createDiagnosticEvent({
    level: "error",
    code: "REQUEST_FAILED",
    service: "worker",
    phase: "api.request",
    operation: "create-request",
    requestId: "req_12345678",
    actorRole: "owner",
    outcome: "failed",
    errorMessage: "Contact person@example.com at 192.168.1.20 or +90 532 123 45 67 or ٠٥٣٢١٢٣٤٥٦",
  });
  const serialized = JSON.stringify(event);
  assert.doesNotMatch(serialized, /person@example.com|192\\.168\\.1\\.20|532 123 45 67|٠٥٣٢١٢٣٤٥٦/);
  assert.match(serialized, /REDACTED/);
  assert.equal(event.requestId, "req_12345678");
});

test("backend diagnostic context redacts employee and device identifiers by key", () => {
  const value = redactDiagnosticValue({
    employeeId: "employee-private",
    employeeName: "اسم موظف",
    deviceFingerprint: "fingerprint-private",
    operation: "attendance.evaluate",
  });
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(serialized, /employee-private|اسم موظف|fingerprint-private/);
  assert.match(serialized, /attendance.evaluate/);
});
