import assert from "node:assert/strict";
import test from "node:test";
import { safeJsonStringify } from "../../src/enterprise/safe-json";

test("safe JSON serialization removes stack fields at every depth", () => {
  const serialized = safeJsonStringify({
    ok: true,
    details: {
      message: "request failed",
      stack: "private stack trace",
      componentStack: "private component trace",
    },
  });

  assert.deepEqual(JSON.parse(serialized), {
    ok: true,
    details: {
      message: "request failed",
    },
  });
});

test("safe JSON serialization replaces Error instances with a generic summary", () => {
  const error = new Error("database password or internal query details");
  const serialized = safeJsonStringify({
    error,
    nested: { cause: new TypeError("private implementation detail") },
  });

  assert.deepEqual(JSON.parse(serialized), {
    error: {
      name: "Error",
      message: "حدث خطأ داخلي.",
    },
    nested: {
      cause: {
        name: "TypeError",
        message: "حدث خطأ داخلي.",
      },
    },
  });
  assert.equal(serialized.includes("private"), false);
});

test("safe JSON serialization preserves ordinary API payloads", () => {
  const payload = {
    ok: true,
    employee: { id: "employee-1", name: "Test", role: "staff" },
    count: 3,
  };

  assert.deepEqual(JSON.parse(safeJsonStringify(payload)), payload);
});
