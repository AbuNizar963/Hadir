import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const root = process.cwd();
const routeSource = await readFile(join(root, "src/App.tsx"), "utf8");
const declaredRoutes = [...routeSource.matchAll(/<Route\s+path=["']([^"']+)["']/g)].map((match) => match[1]);
assert.ok(declaredRoutes.includes("*"), "React Router must declare a not-found route.");
assert.ok(declaredRoutes.includes("/"), "React Router must declare the root route.");

const redirectSource = await readFile(join(root, "public/_redirects"), "utf8");
assert.ok(redirectSource.split(/\r?\n/).some((line) => line.trim() === "/* /index.html 200"),
  "Cloudflare Pages must rewrite deep links to /index.html.");

function routeMatches(route, target) {
  if (route === "*") return true;
  const pattern = route.split("/").map((part) => part.startsWith(":") ? "[^/]+" : part).join("/");
  return new RegExp("^" + pattern + "/?$").test(target);
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (/\.(?:tsx|ts)$/.test(entry.name)) files.push(path);
  }
  return files;
}

const sources = await walk(join(root, "src"));
const targetPattern = /(?:to|href)\s*=\s*["'](\/[^"'#?]*)["']|(?:navigate|push|replace|go)\s*\(\s*["'](\/[^"'#?]*)["']/g;
const failures = [];
for (const file of sources) {
  const source = await readFile(file, "utf8");
  for (const match of source.matchAll(targetPattern)) {
    const target = match[1] || match[2];
    if (!target || target.startsWith("/api/") || target.startsWith("/assets/")) continue;
    if (!declaredRoutes.some((route) => routeMatches(route, target))) failures.push({ file: relative(root, file), target });
  }
}
assert.deepEqual(failures, [], "Navigation targets without React Router destinations were found.");
console.log("SPA fallback and static navigation route checks passed.");
