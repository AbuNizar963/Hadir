import assert from "node:assert/strict";
import {
  isCrossOriginProxyRequest,
  resolveProxyApiOrigin,
} from "../shared/proxy-origin-guard.mjs";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
  HADIR_STAGING_APP_ORIGIN,
  HADIR_STAGING_API_ORIGIN,
} from "../shared/deployment-origins.mjs";

const target = "https://hadir-9rq.pages.dev/api/auth/login";
const request = (headers = {}) =>
  new Request(target, { method: "POST", headers });

assert.equal(
  isCrossOriginProxyRequest(request({ origin: "https://hadir-9rq.pages.dev" })),
  false,
  "same-origin browser request must pass",
);
assert.equal(
  isCrossOriginProxyRequest(
    new Request(`${HADIR_STAGING_APP_ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { origin: HADIR_STAGING_APP_ORIGIN },
    }),
  ),
  false,
  "same-origin browser request from the dedicated staging Pages origin must pass",
);
assert.equal(
  isCrossOriginProxyRequest(request({ origin: "https://evil.example" })),
  true,
  "cross-origin Origin must be rejected",
);
assert.equal(
  isCrossOriginProxyRequest(request({ "sec-fetch-site": "cross-site" })),
  true,
  "cross-site Fetch Metadata must be rejected even without Origin",
);
assert.equal(
  isCrossOriginProxyRequest(request({ origin: "https://attacker.hadir.pages.dev", "sec-fetch-site": "same-site" })),
  true,
  "a sibling Pages origin must not be treated as same-origin",
);
assert.equal(
  isCrossOriginProxyRequest(request()),
  false,
  "non-browser clients without Origin or Fetch Metadata remain supported",
);

const previewOrigin = "https://pr-123.hadir-9rq.pages.dev";

assert.equal(
  resolveProxyApiOrigin(HADIR_PRODUCTION_APP_ORIGIN),
  HADIR_PRODUCTION_API_ORIGIN,
  "the production Pages origin must always use the canonical production API",
);
assert.equal(
  resolveProxyApiOrigin(HADIR_PRODUCTION_APP_ORIGIN, HADIR_STAGING_API_ORIGIN),
  HADIR_PRODUCTION_API_ORIGIN,
  "preview configuration must never redirect the production Pages origin to staging",
);
assert.equal(
  resolveProxyApiOrigin(HADIR_STAGING_APP_ORIGIN),
  HADIR_STAGING_API_ORIGIN,
  "the dedicated staging Pages origin must always use the staging Worker without environment configuration",
);
assert.equal(
  resolveProxyApiOrigin(HADIR_STAGING_APP_ORIGIN, HADIR_PRODUCTION_API_ORIGIN),
  HADIR_STAGING_API_ORIGIN,
  "Pages environment configuration must never redirect the staging Pages origin to production",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin),
  null,
  "a Pages preview without an explicitly configured isolated API must fail closed",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, HADIR_STAGING_API_ORIGIN),
  HADIR_STAGING_API_ORIGIN,
  "a Pages preview may use only the dedicated staging Worker",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, HADIR_PRODUCTION_API_ORIGIN),
  null,
  "a Pages preview must never be allowed to proxy to the production Worker",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, "http://hadir-api-rollout-stage.abunizar963.workers.dev"),
  null,
  "staging API origin must use HTTPS",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, HADIR_STAGING_API_ORIGIN + "/api"),
  null,
  "staging API configuration must be an origin without a path",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, "https://hadir-api-rollout-stage.abunizar963.workers.dev:8443"),
  null,
  "staging API configuration must use the standard HTTPS port",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, "https://user:pass@hadir-api-rollout-stage.abunizar963.workers.dev"),
  null,
  "staging API configuration must not contain credentials",
);
assert.equal(
  resolveProxyApiOrigin(previewOrigin, "https://hadir-api-rollout-stage.abunizar963.workers.dev.attacker.invalid"),
  null,
  "staging API hostname must match exactly",
);
assert.equal(
  resolveProxyApiOrigin("http://pr-123.hadir-9rq.pages.dev", HADIR_STAGING_API_ORIGIN),
  null,
  "Pages proxy must reject non-HTTPS request origins",
);

console.log("Pages API proxy origin guard: all cases passed.");
