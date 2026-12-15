import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveAllowedOrigin } from "../../src/cors";

test("CORS accepts only explicitly configured origins", () => {
  const request = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://hadir-9rq.pages.dev" },
  });
  assert.equal(
    resolveAllowedOrigin(request, { APP_ORIGIN: "https://hadir-9rq.pages.dev/" }),
    "https://hadir-9rq.pages.dev",
  );
});

test("CORS rejects foreign origins even when the allowlist is empty", () => {
  const request = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://attacker.example" },
  });
  assert.equal(resolveAllowedOrigin(request, {}), "");
});

test("CORS supports an explicit comma-separated origin allowlist", () => {
  const request = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://stage.hadir.test" },
  });
  assert.equal(
    resolveAllowedOrigin(request, {
      APP_ORIGIN: "https://hadir-9rq.pages.dev",
      APP_ORIGINS: "https://stage.hadir.test, https://preview.hadir.test",
    }),
    "https://stage.hadir.test",
  );
});

test("requests without an Origin never fall back to a wildcard", () => {
  const request = new Request("https://api.hadir.test/resource");
  assert.equal(resolveAllowedOrigin(request, {}), "");
  assert.equal(
    resolveAllowedOrigin(request, { APP_ORIGIN: "https://hadir-9rq.pages.dev" }),
    "https://hadir-9rq.pages.dev",
  );
});

test("localhost exception is opt-in and limited to loopback hosts", () => {
  const local = new Request("https://api.hadir.test/resource", {
    headers: { origin: "http://localhost:5173" },
  });
  const external = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://attacker.example" },
  });
  assert.equal(resolveAllowedOrigin(local, {}), "");
  assert.equal(resolveAllowedOrigin(local, {}, true), "http://localhost:5173");
  assert.equal(resolveAllowedOrigin(external, {}, true), "");
});
