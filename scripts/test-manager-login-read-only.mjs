import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const login = readFileSync(
  new URL("../src/pages/ManagerLogin.tsx", import.meta.url),
  "utf8",
);
const storage = readFileSync(
  new URL("../src/lib/storage.ts", import.meta.url),
  "utf8",
);
const backend = readFileSync(
  new URL("../src/lib/backend.ts", import.meta.url),
  "utf8",
);

const submitStart = login.indexOf("const submit = async");
const recoveryStart = login.indexOf("const recoverOwner = async");
assert.ok(
  submitStart >= 0 && recoveryStart > submitStart,
  "manager login submit handler must remain identifiable",
);
const submit = login.slice(submitStart, recoveryStart);

assert.match(
  login,
  /import\s*\{\s*setD1View\s*\}\s*from\s*"@\/lib\/d1View"/,
);
assert.doesNotMatch(
  login,
  /\bsaveEmployees\s*\(/,
  "manager login must never persist the full employee list",
);
assert.doesNotMatch(
  submit,
  /\b(updateBackendEmployee|createBackendEmployee|deleteBackendEmployee|syncEmployeesToCloud)\s*\(/,
  "login must not call employee mutation/sync APIs",
);
assert.match(
  submit,
  /const employees = await getBackendEmployees\(\);[\s\S]*?setD1View\(\{\s*employees\s*\}\);[\s\S]*?await hydrateLocalData\(\);/,
  "login must hydrate employee state in memory before loading related cloud data",
);

const saveEmployees = storage.slice(
  storage.indexOf("export async function saveEmployees("),
  storage.indexOf("export function getAttendance("),
);
assert.match(
  saveEmployees,
  /syncEmployeesToCloud\(list, pins\)/,
  "explicit employee-save flow must retain its dedicated sync behavior",
);

const employeeReader = backend.slice(
  backend.indexOf("export async function getBackendEmployees()"),
  backend.indexOf("export async function createBackendEmployee("),
);
assert.match(
  employeeReader,
  /request<Employee\[]>\("\/api\/employees",\s*\{\},\s*"admin"\)/,
  "employee hydration must read employees through the admin GET request",
);
assert.doesNotMatch(
  employeeReader,
  /method:\s*"(POST|PUT|PATCH|DELETE)"/,
  "employee hydration must remain read-only",
);

console.log("Manager login read-only employee hydration regression checks passed.");
