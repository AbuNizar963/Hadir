import assert from "node:assert/strict";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
} from "../shared/deployment-origins.mjs";

const pageResponse = await fetch(HADIR_PRODUCTION_APP_ORIGIN + "/", {
  headers: { accept: "text/html" },
});
assert.equal(pageResponse.status, 200, "production Pages home route must return 200");
for (const [header, expected] of [
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
]) {
  assert.equal(pageResponse.headers.get(header)?.toLowerCase(), expected.toLowerCase(), "missing or incorrect " + header);
}
assert.ok(pageResponse.headers.get("permissions-policy"), "Pages must publish a restrictive Permissions-Policy");

const healthResponse = await fetch(HADIR_PRODUCTION_API_ORIGIN + "/api/health", {
  headers: { accept: "application/json" },
});
assert.equal(healthResponse.status, 200, "production API health endpoint must return 200");
const health = await healthResponse.json();
assert.equal(health.ok, true, "production Worker health must be healthy");
assert.equal(health.d1, true, "production D1 health must be healthy");

// This request is rejected at the Pages edge before it can reach the Worker.
// It uses no credentials and cannot modify attendance or employee records.
const crossOriginResponse = await fetch(HADIR_PRODUCTION_APP_ORIGIN + "/api/auth/login", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: "https://security-probe.invalid",
    "sec-fetch-site": "cross-site",
  },
  body: "{}",
});
assert.equal(crossOriginResponse.status, 403, "cross-origin API proxy request must be rejected");

// Management report data must never be available to an unauthenticated caller.
const protectedResponse = await fetch(
  HADIR_PRODUCTION_APP_ORIGIN +
    "/api/reports/professional-attendance?from=2026-12-10&to=2026-12-10",
  { headers: { accept: "application/json" } },
);
assert.ok(
  protectedResponse.status === 401 || protectedResponse.status === 403,
  "professional attendance report must reject unauthenticated access",
);

console.log("Production security smoke checks passed: API/D1 health, cross-origin rejection, and unauthenticated report denial.");
