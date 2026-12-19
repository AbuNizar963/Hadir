import assert from "node:assert/strict";
import test from "node:test";
import {
  clearDiagnostics,
  getDiagnostics,
  recordDiagnostic,
} from "../../../src/lib/systemDiagnostics.ts";

const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
});

test("diagnostics retain safe error metadata without persisting stack traces", () => {
  clearDiagnostics();
  const error = new Error("render failed");
  error.name = "RenderError";
  const entry = recordDiagnostic("error", "APP_RENDER_ERROR", "تعذر العرض", error, {
    componentStack: " at BrokenWidget (Widget.tsx:10:2)",
    route: "/manager/settings",
    operation: "AppErrorBoundary.render",
  });
  assert.equal(entry.schemaVersion, 1);
  assert.equal(entry.service, "frontend");
  assert.equal(entry.outcome, "failed");
  assert.equal(entry.name, "RenderError");
  assert.equal(entry.message, "تعذر العرض");
  assert.equal("stack" in entry, false);
  assert.equal("componentStack" in entry, false);
  assert.equal("componentStack" in (entry.context || {}), false);
  assert.equal(getDiagnostics()[0]?.code, "APP_RENDER_ERROR");

  const text = recordDiagnostic("error", "UNHANDLED_PROMISE", "Promise failed", "plain rejection");
  assert.equal(text.message, "Promise failed");
  assert.equal(text.context, undefined);

  const object = recordDiagnostic("error", "OBJECT_THROW", "object thrown", { reason: "bad", password: "x" });
  assert.match(object.errorMessage || "", /reason/);
  assert.doesNotMatch(JSON.stringify(object), /"password":"x"/);
});

test("diagnostic persistence failures do not throw and reads remain safe", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => "not-json",
      setItem: () => { throw new Error("quota exceeded"); },
      removeItem: () => { throw new Error("storage unavailable"); },
    },
  });
  assert.doesNotThrow(() => recordDiagnostic("error", "STORAGE_FAILURE", "still safe", null));
  assert.deepEqual(getDiagnostics(), []);
  assert.doesNotThrow(() => clearDiagnostics());
});


test("repeated frontend errors are aggregated without dropping first or last occurrence", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  clearDiagnostics();
  recordDiagnostic("error", "NETWORK_UNAVAILABLE", "تعذر الاتصال", new Error("Failed to fetch"), {
    operation: "backend.request",
    requestId: "req_12345678",
  });
  const latest = recordDiagnostic("error", "NETWORK_UNAVAILABLE", "تعذر الاتصال", new Error("Failed to fetch"), {
    operation: "backend.request",
    requestId: "req_abcdefgh",
  });
  const entries = getDiagnostics();
  assert.equal(entries.length, 1);
  assert.equal(latest.count, 2);
  assert.ok(latest.firstSeen);
  assert.ok(latest.lastSeen);
  assert.equal(latest.lastRequestId, "req_abcdefgh");
});


test("frontend diagnostic text redacts cookie and API key header values", () => {
  clearDiagnostics();
  const entry = recordDiagnostic(
    "error",
    "HEADER_REDACTION",
    "request failed",
    new Error("Cookie: session=private-cookie x-api-key: key-value-123456"),
  );
  const serialized = JSON.stringify(entry);
  assert.doesNotMatch(serialized, /private-cookie|key-value-123456/);
});


test("frontend errors extract only the bounded request correlation ID", () => {
  clearDiagnostics();
  const entry = recordDiagnostic(
    "error",
    "BACKEND_FAILURE",
    "فشل الطلب",
    new Error("فشل الطلب. رمز المتابعة: req_12345678"),
  );
  assert.equal(entry.requestId, "req_12345678");
});
