import assert from "node:assert/strict";
import { isCrossOriginProxyRequest } from "../shared/proxy-origin-guard.mjs";

const target = "https://hadir-9rq.pages.dev/api/auth/login";
const request = (headers = {}) =>
  new Request(target, { method: "POST", headers });

assert.equal(
  isCrossOriginProxyRequest(request({ origin: "https://hadir-9rq.pages.dev" })),
  false,
  "same-origin browser request must pass",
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

console.log("Pages API proxy origin guard: all cases passed.");
