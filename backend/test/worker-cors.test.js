import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Worker CORS preflight allows the owner reset idempotency header", async () => {
  const source = await readFile(
    new URL("../src/worker-entry.ts", import.meta.url),
    "utf8",
  );
  const allowHeaders = source.match(
    /["']access-control-allow-headers["']:\s*["']([^"']+)["']/i,
  )?.[1];

  assert.ok(allowHeaders, "Worker must define an explicit CORS allow-header list");
  const allowed = new Set(
    allowHeaders.split(",").map((header) => header.trim().toLowerCase()),
  );

  assert.ok(allowed.has("authorization"));
  assert.ok(allowed.has("content-type"));
  assert.ok(
    allowed.has("x-idempotency-key"),
    "owner reset sends x-idempotency-key; browsers must allow it during preflight",
  );
  assert.ok(allowed.has("x-request-id"));
});
