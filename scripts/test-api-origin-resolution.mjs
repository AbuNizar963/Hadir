import assert from "node:assert/strict";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  resolveHadirApiOrigin,
} from "../shared/deployment-origins.mjs";

assert.equal(
  resolveHadirApiOrigin("hadir-9rq.pages.dev", "https://hadir-9rq.pages.dev"),
  "https://hadir-9rq.pages.dev",
  "production browser calls must use the Pages same-origin proxy",
);
assert.equal(
  resolveHadirApiOrigin("pr-262.hadir-9rq.pages.dev", "https://pr-262.hadir-9rq.pages.dev"),
  "https://pr-262.hadir-9rq.pages.dev",
  "preview browser calls must remain same-origin",
);
assert.equal(
  resolveHadirApiOrigin("app.example.com", "https://app.example.com"),
  "https://app.example.com",
  "custom domains must remain same-origin",
);
assert.equal(
  resolveHadirApiOrigin("localhost", "http://localhost:5173"),
  HADIR_PRODUCTION_API_ORIGIN,
  "local development must retain the direct Worker fallback",
);
assert.equal(
  resolveHadirApiOrigin("127.0.0.1", "http://127.0.0.1:5173"),
  HADIR_PRODUCTION_API_ORIGIN,
  "loopback development must retain the direct Worker fallback",
);

console.log("Hadir API origin resolution: all cases passed.");
