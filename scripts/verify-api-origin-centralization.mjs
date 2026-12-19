import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
  HADIR_STAGING_APP_ORIGIN,
} from "../shared/deployment-origins.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const sourceRoots = ["src", "functions", ".github/workflows"];
const files = sourceRoots.flatMap((directory) => {
  const walk = (current) => readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
    const path = join(current, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(ts|tsx|mjs|yml|yaml)$/.test(entry.name) ? [path] : [];
  });
  return walk(join(root, directory));
});
const violations = [];
for (const path of files) if (readFileSync(path, "utf8").includes(HADIR_PRODUCTION_API_ORIGIN)) violations.push(relative(root, path) + " duplicates the canonical API origin");
assert.deepEqual(violations, [], "API origin must exist only in shared/deployment-origins.mjs");
const frontendResolver = readFileSync(join(root, "src/lib/apiUrl.ts"), "utf8");
assert.ok(frontendResolver.includes("HADIR_PRODUCTION_API_ORIGIN"));
assert.ok(frontendResolver.includes("resolveHadirApiOrigin"));
assert.ok(frontendResolver.includes("window.location.origin"));
assert.ok(frontendResolver.includes("VITE_API_URL"));
const pagesProxy = readFileSync(join(root, "functions/api/[[path]].ts"), "utf8");
assert.ok(pagesProxy.includes("resolveProxyApiOrigin"));
assert.ok(pagesProxy.includes("isCrossOriginProxyRequest"));
assert.ok(pagesProxy.includes('headers.set("origin", requestOrigin)'));
assert.ok(pagesProxy.includes("response.status === 101"), "Pages proxy must preserve realtime WebSocket upgrades");
const proxyOriginGuard = readFileSync(join(root, "shared/proxy-origin-guard.mjs"), "utf8");
assert.ok(proxyOriginGuard.includes("HADIR_PRODUCTION_API_ORIGIN"));
assert.ok(proxyOriginGuard.includes("HADIR_PRODUCTION_APP_ORIGIN"));
assert.ok(proxyOriginGuard.includes("HADIR_STAGING_APP_ORIGIN"));
assert.ok(proxyOriginGuard.includes("HADIR_STAGING_API_ORIGIN"));
assert.ok(proxyOriginGuard.includes("pageOrigin === HADIR_STAGING_APP_ORIGIN"));
assert.ok(HADIR_STAGING_APP_ORIGIN === "https://hadir-stage.pages.dev");
for (const workflow of [".github/workflows/deploy-api.yml", ".github/workflows/deploy-frontend.yml", ".github/workflows/production-monitoring.yml"]) {
  assert.ok(readFileSync(join(root, workflow), "utf8").includes("shared/deployment-origins.mjs"), workflow + " must load canonical origins");
}
const viteConfig = readFileSync(join(root, "vite.config.ts"), "utf8");
assert.ok(viteConfig.includes("createHadirDevApiProxyOptions"));
assert.ok(viteConfig.includes('"/api": createHadirDevApiProxyOptions()'), "Vite must route local API and WebSocket requests through the trusted proxy");
const workerConfig = readFileSync(join(root, "backend/wrangler.jsonc"), "utf8");
const configuredAppOrigin = workerConfig.match(/"APP_ORIGIN"\s*:\s*"([^"]+)"/)?.[1];
assert.equal(configuredAppOrigin, HADIR_PRODUCTION_APP_ORIGIN, "Worker APP_ORIGIN must match shared Pages origin");
console.log("Production API origin centralized across " + files.length + " source/workflow files: " + HADIR_PRODUCTION_API_ORIGIN);
