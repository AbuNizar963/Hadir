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
  backend.indexOf("type EmployeeDirectoryPage"),
  backend.indexOf("export async function createBackendEmployee("),
);
assert.match(
  employeeReader,
  /const EMPLOYEE_DIRECTORY_PAGE_SIZE = 20;/,
  "employee hydration must use a bounded page size",
);
assert.match(
  employeeReader,
  /const EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY = 2;/,
  "employee hydration must keep concurrent directory reads bounded",
);
assert.match(
  employeeReader,
  /`\/api\/employees\?page=1&pageSize=\$\{EMPLOYEE_DIRECTORY_PAGE_SIZE\}`/,
  "employee hydration must start with the authenticated admin paginated GET request",
);
assert.match(
  employeeReader,
  /requestWithRetry<EmployeeDirectoryPage>/,
  "subsequent employee pages must use the authenticated retry-safe GET helper",
);
assert.match(
  employeeReader,
  /result\.pagination\?\.total !== pagination\.total/,
  "employee hydration must reject inconsistent page snapshots",
);
assert.match(
  employeeReader,
  /if \(Array\.isArray\(first\)\)/,
  "employee hydration must preserve compatibility with older Worker array responses",
);
assert.match(
  employeeReader,
  /\/api\/manager\/workforce-controls/,
  "older Worker responses must retain employee-control enrichment",
);
assert.doesNotMatch(
  employeeReader,
  /method:\s*"(POST|PUT|PATCH|DELETE)"/,
  "employee hydration must remain read-only",
);

console.log("Manager login read-only employee hydration regression checks passed.");
