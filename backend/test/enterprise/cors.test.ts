import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isRequestOriginAllowed,
  resolveAllowedOrigin,
} from "../../src/cors";
import attendanceChallengeWorker from "../../src/attendance-challenge-gateway";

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


test("request origin guard rejects untrusted origins before route execution", () => {
  const trusted = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://hadir-9rq.pages.dev" },
  });
  const untrusted = new Request("https://api.hadir.test/resource", {
    headers: { origin: "https://attacker.example" },
  });
  const serverToServer = new Request("https://api.hadir.test/resource");

  assert.equal(
    isRequestOriginAllowed(trusted, {
      APP_ORIGIN: "https://hadir-9rq.pages.dev",
    }),
    true,
  );
  assert.equal(isRequestOriginAllowed(untrusted, {}), false);
  assert.equal(isRequestOriginAllowed(untrusted, {}, true), false);
  assert.equal(isRequestOriginAllowed(serverToServer, {}), true);
});

test("production entry allows loopback only as an explicit development exception", () => {
  const local = new Request("https://api.hadir.test/resource", {
    headers: { origin: "http://127.0.0.1:5173" },
  });

  assert.equal(isRequestOriginAllowed(local, {}), false);
  assert.equal(isRequestOriginAllowed(local, {}, true), true);
});


test("production Worker rejects an untrusted Origin before attendance challenge handling", async () => {
  const request = new Request(
    "https://api.hadir.test/api/attendance/challenge",
    {
      method: "POST",
      headers: {
        origin: "https://attacker.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );

  const response = await attendanceChallengeWorker.fetch(
    request,
    {
      APP_ORIGIN: "https://hadir-9rq.pages.dev",
    } as any,
    {} as ExecutionContext,
  );

  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);

  const preflightResponse = await attendanceChallengeWorker.fetch(
    new Request("https://api.hadir.test/api/attendance/challenge", {
      method: "OPTIONS",
      headers: {
        origin: "https://attacker.example",
        "access-control-request-method": "POST",
      },
    }),
    {
      APP_ORIGIN: "https://hadir-9rq.pages.dev",
    } as any,
    {} as ExecutionContext,
  );

  assert.equal(preflightResponse.status, 403);
  assert.equal(
    preflightResponse.headers.get("access-control-allow-origin"),
    null,
  );
});
