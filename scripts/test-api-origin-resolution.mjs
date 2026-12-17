import assert from "node:assert/strict";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
  createHadirDevApiProxyOptions,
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
  "http://localhost:5173",
  "localhost development must use the same-origin Vite proxy",
);
assert.equal(
  resolveHadirApiOrigin("127.0.0.1", "http://127.0.0.1:5173"),
  "http://127.0.0.1:5173",
  "loopback development must use the same-origin Vite proxy",
);


assert.equal(
  resolveHadirApiOrigin("localhost", ""),
  "http://localhost:8080",
  "local fallback must match the Vite development server port",
);
assert.equal(
  resolveHadirApiOrigin("127.0.0.1", ""),
  "http://127.0.0.1:8080",
  "loopback fallback must match the Vite development server port",
);

const proxy = createHadirDevApiProxyOptions();
assert.equal(proxy.target, HADIR_PRODUCTION_API_ORIGIN);
assert.equal(proxy.changeOrigin, true);
assert.equal(proxy.secure, true);
assert.equal(proxy.ws, true, "the local proxy must preserve realtime WebSocket upgrades");
assert.equal(
  proxy.headers.origin,
  HADIR_PRODUCTION_APP_ORIGIN,
  "the Worker must receive the configured trusted Pages origin from the dev proxy",
);

console.log("Hadir API origin resolution and local proxy: all cases passed.");
