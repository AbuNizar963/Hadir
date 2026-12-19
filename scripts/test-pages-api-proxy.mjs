import assert from "node:assert/strict";
import { onRequest } from "../functions/api/[[path]].ts";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
  HADIR_STAGING_API_ORIGIN,
} from "../shared/deployment-origins.mjs";

const originalFetch = globalThis.fetch;
const forwarded = [];

globalThis.fetch = async (input, init = {}) => {
  forwarded.push({
    url: new URL(String(input)),
    method: init.method,
    headers: new Headers(init.headers),
  });

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-credentials": "true",
      "x-upstream-contract": "preserved",
    },
  });
};

function context(url, headers = {}, env = {}) {
  return {
    request: new Request(url, { headers }),
    params: { path: ["health"] },
    env,
  };
}

try {
  const production = await onRequest(
    context(
      HADIR_PRODUCTION_APP_ORIGIN + "/api/health?probe=1",
      { origin: HADIR_PRODUCTION_APP_ORIGIN },
      { HADIR_API_ORIGIN: HADIR_STAGING_API_ORIGIN },
    ),
  );

  assert.equal(production.status, 200);
  assert.equal(
    forwarded.at(-1).url.origin,
    HADIR_PRODUCTION_API_ORIGIN,
    "production Pages must stay pinned to the production Worker even if a staging variable is present",
  );
  assert.equal(
    forwarded.at(-1).url.pathname,
    "/api/health",
    "the Pages proxy must preserve the API route",
  );
  assert.equal(
    forwarded.at(-1).url.search,
    "?probe=1",
    "the Pages proxy must preserve the query string",
  );
  assert.equal(
    forwarded.at(-1).headers.get("origin"),
    HADIR_PRODUCTION_APP_ORIGIN,
    "the production Worker must receive the real Pages origin",
  );
  assert.equal(
    production.headers.get("access-control-allow-origin"),
    null,
    "upstream CORS headers must not leak through the same-origin Pages proxy",
  );
  assert.equal(production.headers.get("cache-control"), "no-store");
  assert.equal(production.headers.get("x-upstream-contract"), "preserved");

  const callsBeforeUnconfiguredPreview = forwarded.length;
  const unconfiguredPreview = await onRequest(
    context("https://pr-123.hadir-9rq.pages.dev/api/health"),
  );
  assert.equal(unconfiguredPreview.status, 503);
  assert.equal(
    forwarded.length,
    callsBeforeUnconfiguredPreview,
    "an unconfigured preview must not contact any Worker",
  );

  const productionTargetPreview = await onRequest(
    context(
      "https://pr-123.hadir-9rq.pages.dev/api/health",
      { origin: "https://pr-123.hadir-9rq.pages.dev" },
      { HADIR_API_ORIGIN: HADIR_PRODUCTION_API_ORIGIN },
    ),
  );
  assert.equal(productionTargetPreview.status, 503);
  assert.equal(
    forwarded.length,
    callsBeforeUnconfiguredPreview,
    "a preview configured with the production Worker must fail closed",
  );

  const stagingPreviewOrigin = "https://pr-123.hadir-9rq.pages.dev";
  const stagingPreview = await onRequest(
    context(
      stagingPreviewOrigin + "/api/health",
      { origin: stagingPreviewOrigin },
      { HADIR_API_ORIGIN: HADIR_STAGING_API_ORIGIN },
    ),
  );
  assert.equal(stagingPreview.status, 200);
  assert.equal(forwarded.at(-1).url.origin, HADIR_STAGING_API_ORIGIN);
  assert.equal(
    forwarded.at(-1).headers.get("origin"),
    stagingPreviewOrigin,
    "the staging Worker must receive the exact preview Pages origin for CORS validation",
  );

  const callsBeforeCrossOrigin = forwarded.length;
  const crossOrigin = await onRequest(
    context(
      stagingPreviewOrigin + "/api/health",
      {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      },
      { HADIR_API_ORIGIN: HADIR_STAGING_API_ORIGIN },
    ),
  );
  assert.equal(crossOrigin.status, 403);
  assert.equal(
    forwarded.length,
    callsBeforeCrossOrigin,
    "cross-origin browser requests must be rejected before forwarding",
  );

  console.log("Pages API proxy integration: all routing and isolation cases passed.");
} finally {
  globalThis.fetch = originalFetch;
}
