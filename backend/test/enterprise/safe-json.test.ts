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
      stack_trace: "private snake-case trace",
      component_stack_trace: "private component trace",
      stackTrace: "private camel-case trace",
      backstackCount: 2,
    },
  });

  assert.deepEqual(JSON.parse(serialized), {
    ok: true,
    details: {
      message: "request failed",
      backstackCount: 2,
    },
  });
});

test("safe JSON serialization replaces Error instances with a generic summary", () => {
  const error = new Error("private database and query details");
  const nestedError = new TypeError("private implementation detail");

  const serialized = safeJsonStringify({
    error,
    nested: { cause: nestedError },
  });

  assert.deepEqual(JSON.parse(serialized), {
    error: {
      name: "Error",
      message: "حدث خطأ داخلي.",
    },
    nested: {
      cause: {
        name: "Error",
        message: "حدث خطأ داخلي.",
      },
    },
  });
  assert.equal(serialized.includes("private"), false);
  assert.equal(serialized.includes("stack"), false);
});

test("safe JSON serialization preserves ordinary API values without mutating input", () => {
  const payload = {
    ok: true,
    employee: { id: "employee-1", name: "Test", role: "staff" },
    count: 3,
    generatedAt: new Date("2026-12-18T00:00:00.000Z"),
    reportUrl: new URL("https://example.test/reports/1"),
  };
  const original = {
    ...payload,
    employee: { ...payload.employee },
  };

  const serialized = safeJsonStringify(payload);

  assert.deepEqual(JSON.parse(serialized), {
    ok: true,
    employee: { id: "employee-1", name: "Test", role: "staff" },
    count: 3,
    generatedAt: "2026-12-18T00:00:00.000Z",
    reportUrl: "https://example.test/reports/1",
  });
  assert.deepEqual(payload, original);
});

test("safe JSON serialization handles circular references without exposing stack data", () => {
  const payload: { name: string; stack?: string; self?: unknown } = {
    name: "report",
    stack: "private stack trace",
  };
  payload.self = payload;

  assert.deepEqual(JSON.parse(safeJsonStringify(payload)), {
    name: "report",
    self: "[Circular]",
  });
});


test("safe JSON serialization does not execute custom toJSON hooks", () => {
  const payload = {
    message: "safe value",
    toJSON() {
      return {
        message: "overridden value",
        stack: "private stack trace",
      };
    },
    nested: {
      status: "ok",
      toJSON() {
        return { componentStack: "private component trace" };
      },
    },
  };

  assert.deepEqual(JSON.parse(safeJsonStringify(payload)), {
    message: "safe value",
    nested: { status: "ok" },
  });
});


test("safe JSON serialization skips stack getters without invoking them", () => {
  let stackWasRead = false;
  const payload = Object.defineProperty(
    { message: "safe value" },
    "stack",
    {
      enumerable: true,
      get() {
        stackWasRead = true;
        throw new Error("stack getter must not execute");
      },
    },
  );

  assert.deepEqual(JSON.parse(safeJsonStringify(payload)), {
    message: "safe value",
  });
  assert.equal(stackWasRead, false);
});
