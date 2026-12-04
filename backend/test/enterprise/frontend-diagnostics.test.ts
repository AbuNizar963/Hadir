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

test("diagnostics retain standard and non-standard errors with React metadata", () => {
  clearDiagnostics();
  const error = new Error("render failed");
  error.name = "RenderError";
  const entry = recordDiagnostic("error", "APP_RENDER_ERROR", "تعذر العرض", error, {
    componentStack: " at BrokenWidget (Widget.tsx:10:2)",
    route: "/manager/settings",
    operation: "AppErrorBoundary.render",
  });
  assert.equal(entry.name, "RenderError");
  assert.equal(entry.message, "تعذر العرض");
  assert.equal(entry.stack, error.stack);
  assert.equal(entry.componentStack, " at BrokenWidget (Widget.tsx:10:2)");
  assert.equal(getDiagnostics()[0]?.code, "APP_RENDER_ERROR");

  const text = recordDiagnostic("error", "UNHANDLED_PROMISE", "Promise failed", "plain rejection");
  assert.equal(text.message, "Promise failed");
  assert.equal(text.context, undefined);

  const object = recordDiagnostic("error", "OBJECT_THROW", "object thrown", { reason: "bad", password: "do-not-store" });
  assert.match(object.errorMessage || "", /reason/);
  assert.doesNotMatch(JSON.stringify(object), /do-not-store/);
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
