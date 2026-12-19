import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const root = process.cwd();
const documentHtml = await readFile(join(root, "index.html"), "utf8");
const viewportContent = documentHtml.match(/<meta\s+name=["\']viewport["\']\s+content=["\']([^"\']+)["\']/i)?.[1];
assert.ok(viewportContent, "The document must declare a responsive viewport.");
assert.ok(
  !/\bmaximum-scale\s*=|\buser-scalable\s*=\s*(?:no|0)\b/i.test(viewportContent),
  "The mobile viewport must not disable or restrict user zoom.",
);

const employeeLoginSource = await readFile(
  join(root, "src/features/auth/employee/EmployeeLogin.tsx"),
  "utf8",
);
assert.ok(
  !employeeLoginSource.includes("text-semibold"),
  "Employee login must use a valid Tailwind font-weight utility.",
);
const statusCopyFiles = [
  "src/components/ProtectedEmployee.tsx",
  "src/components/ProtectedManager.tsx",
  "src/features/auth/employee/EmployeeLogin.tsx",
  "src/pages/ManagerLogin.tsx",
  "src/pages/EmployeeProfile.tsx",
];
for (const relativePath of statusCopyFiles) {
  const source = await readFile(join(root, relativePath), "utf8");
  assert.ok(
    !/جاري\s+(?:التحقق|التحميل)/u.test(source),
    "Use the formal Arabic status wording in " + relativePath + ".",
  );
}
const routeSource = await readFile(join(root, "src/App.tsx"), "utf8");
const declaredRoutes = [...routeSource.matchAll(/<Route\s+path=["']([^"']+)["']/g)].map((match) => match[1]);
assert.ok(declaredRoutes.includes("*"), "React Router must declare a not-found route.");
assert.ok(declaredRoutes.includes("/"), "React Router must declare the root route.");

const lazyModules = [...routeSource.matchAll(/import\(["']@\/([^"']+)["']\)/g)].map((match) => match[1]);
for (const modulePath of lazyModules) {
  const candidates = [
    join(root, "src", modulePath + ".tsx"),
    join(root, "src", modulePath + ".ts"),
    join(root, "src", modulePath, "index.tsx"),
    join(root, "src", modulePath, "index.ts"),
  ];
  let found = false;
  for (const candidate of candidates) {
    try {
      await access(candidate);
      found = true;
      break;
    } catch {
      // This candidate path is optional; continue probing the remaining candidates.
      continue;
    }
  }
  assert.ok(found, "Lazy route module does not exist: @/" + modulePath);
}

// This project deploys a React Router Pages Function. Cloudflare does not
// apply _redirects rules to requests handled by Pages Functions, and the
// catch-all 200 rewrite loops back to /index.html. Keep the static redirect
// file absent and let the framework Worker resolve application routes.
await assert.rejects(
  access(join(root, "public/_redirects")),
  (error) => error?.code === "ENOENT",
  "Remove the ineffective Cloudflare _redirects catch-all; React Router handles application routing.",
);

function routeMatches(route, target) {
  // A catch-all route renders NotFound; it must never validate a navigation target.
  if (route === "*") return false;
  if (route.endsWith("/*")) {
    const prefix = route.slice(0, -2);
    return target === prefix || target.startsWith(prefix + "/");
  }
  const pattern = route
    .split("/")
    .map((part) => part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^\$\{\}()|[\]\\\\]/g, "\\$&"))
    .join("/");
  return new RegExp("^" + pattern + "/?$").test(target);
}

function normaliseTarget(target) {
  return target.replace(/\$\{[^}]+\}/g, ":dynamic");
}

assert.equal(
  routeMatches("*", "/definitely-missing-route"),
  false,
  "The not-found route must not make unknown navigation targets appear valid.",
);
assert.equal(
  routeMatches("/employee/verify/:employeeId", "/employee/verify/:dynamic"),
  true,
  "Dynamic React Router parameters must match generated navigation targets.",
);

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
const targetPatterns = [
  /(?:to|href)\s*=\s*["'](\/[^"'#?]*)["']/g,
  /\b(?:to|href)\s*:\s*["'](\/[^"'#?]*)["']/g,
  /(?:to|href)\s*=\s*\{\s*`(\/[^\`#?]*)`/g,
  /(?:navigate|push|replace|go)\s*\(\s*["'](\/[^"'#?]*)["']/g,
  /(?:navigate|push|replace|go)\s*\(\s*`(\/[^\`#?]*)`/g,
  /(?:window\.)?location(?:\.href)?\s*=\s*["'](\/[^"'#?]*)["']/g,
  /(?:window\.)?location\.(?:assign|replace)\s*\(\s*["'](\/[^"'#?]*)["']/g,
];
const failures = [];
for (const file of sources) {
  const source = await readFile(file, "utf8");
  for (const pattern of targetPatterns) {
    for (const match of source.matchAll(pattern)) {
      const rawTarget = match.slice(1).find(Boolean);
      if (!rawTarget) continue;
      const target = normaliseTarget(rawTarget);
      if (target.startsWith("/api/") || target.startsWith("/assets/")) continue;
      if (!declaredRoutes.some((route) => routeMatches(route, target))) {
        failures.push({ file: relative(root, file), target });
      }
    }
  }
}
assert.deepEqual(failures, [], "Navigation targets without React Router destinations were found.");
console.log("SPA fallback and static/dynamic navigation route checks passed.");
