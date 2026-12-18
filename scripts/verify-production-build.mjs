import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const dist = new URL("../dist/", import.meta.url);
const configuredBasePath = process.env.VITE_BASE_PATH || "/";
const expectedBasePath = `/${configuredBasePath.replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
const requiredFiles = [
  "index.html",
  "manifest.webmanifest",
  "sw.js",
  "build-version.json",
  "_redirects",
];

for (const fileName of requiredFiles) {
  if (!existsSync(new URL(fileName, dist))) {
    throw new Error(`Production build validation failed: dist/${fileName} is missing.`);
  }
}

const redirects = readFileSync(new URL("_redirects", dist), "utf8");
if (!redirects.split(/\r?\n/).some((line) => line.trim() === "/* /index.html 200")) {
  throw new Error("Production build validation failed: Cloudflare Pages SPA deep-link fallback is missing.");
}

const indexHtml = readFileSync(new URL("index.html", dist), "utf8");
if (!indexHtml.includes('<div id="root"></div>')) {
  throw new Error("Production build validation failed: React root container is missing from dist/index.html.");
}

const responseHeaders = readFileSync(new URL("_headers", dist), "utf8");
const csp = responseHeaders.match(/^\s*Content-Security-Policy:\s*([^\r\n]+)$/m)?.[1];
if (!csp) {
  throw new Error("Production build validation failed: an enforcing Content-Security-Policy header is missing.");
}
const scriptDirective = csp.match(/(?:^|;\s*)script-src\s+([^;]+)/)?.[1] || "";
if (!scriptDirective || scriptDirective.includes("'unsafe-inline'")) {
  throw new Error("Production build validation failed: script-src must not allow unsafe inline scripts.");
}
const inlineScripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attributes, body]) => !/\bsrc\s*=/i.test(attributes) && body.length > 0)
  .map(([, , body]) => body);
if (inlineScripts.length === 0) {
  throw new Error("Production build validation failed: expected inline bootstrap script was not found.");
}
for (const inlineScript of inlineScripts) {
  const hash = createHash("sha256").update(inlineScript).digest("base64");
  if (!scriptDirective.includes(`'sha256-${hash}'`)) {
    throw new Error("Production build validation failed: an inline script is not authorized by the CSP hash.");
  }
}

const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", dist), "utf8"));
if (manifest.id !== expectedBasePath || manifest.start_url !== expectedBasePath || manifest.scope !== expectedBasePath || manifest.display !== "standalone") {
  throw new Error("Production build validation failed: PWA manifest identity/start/scope/display is invalid.");
}

const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
const hasIcon = (src, size, purpose) => icons.some((icon) =>
  String(icon.src || "").includes(src) &&
  String(icon.sizes || "").includes(size) &&
  String(icon.purpose || "").split(/\s+/).includes(purpose),
);
if (
  icons.length < 4 ||
  !hasIcon("pwa-icon-192.png", "192x192", "any") ||
  !hasIcon("pwa-icon-192.png", "192x192", "maskable") ||
  !hasIcon("pwa-icon-512.png", "512x512", "any") ||
  !hasIcon("pwa-icon-512.png", "512x512", "maskable") ||
  icons.some((icon) => String(icon.src || "").endsWith(".svg"))
) {
  throw new Error("Production build validation failed: required compact PNG PWA icons are missing from the manifest.");
}

const serviceWorker = readFileSync(new URL("sw.js", dist), "utf8");
for (const marker of ["BUILD_VERSION", "SKIP_WAITING", "notificationclick"]) {
  if (!serviceWorker.includes(marker)) {
    throw new Error(`Production build validation failed: service worker marker ${marker} is missing.`);
  }
}

const buildVersion = JSON.parse(readFileSync(new URL("build-version.json", dist), "utf8"));
if (!buildVersion.commitSha || buildVersion.commitSha === "unknown") {
  throw new Error("Production build validation failed: build-version.json does not contain a real commit SHA.");
}

console.log("Production build integrity verified: core assets, PWA metadata, service worker, and build identity are present.");
