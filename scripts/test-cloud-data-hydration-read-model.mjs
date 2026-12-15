import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const cloudSync = readFileSync(
  new URL("../src/lib/cloudDataSync.ts", import.meta.url),
  "utf8",
);
const d1View = readFileSync(
  new URL("../src/lib/d1View.ts", import.meta.url),
  "utf8",
);
const storage = readFileSync(
  new URL("../src/lib/storage.ts", import.meta.url),
  "utf8",
);
const protectedManager = readFileSync(
  new URL("../src/components/ProtectedManager.tsx", import.meta.url),
  "utf8",
);

assert.match(
  cloudSync,
  /import\s*\{\s*setD1View\s*\}\s*from\s*"@\/lib\/d1View"/,
);
assert.match(
  cloudSync,
  /Promise\.all\(\[\s*getBackendAttendance\(2000\),\s*getBackendRequests\(\),\s*getBackendAudit\(2000\),?\s*\]\)/,
);
assert.match(
  cloudSync,
  /const scopeAtStart = currentManagerCacheScope\(\);[\s\S]*?if \(!scopeAtStart\) return;/,
  "manager-only hydration must not run for employee or anonymous sessions",
);
assert.match(
  cloudSync,
  /scopeAtStart\.scopeId !== scopeAtCompletion\.scopeId[\s\S]*?scopeAtStart\.token !== scopeAtCompletion\.token/,
  "a response started under an earlier manager session must not overwrite the current read model",
);
assert.match(
  cloudSync,
  /setD1View\(\{\s*attendance,\s*requests,\s*audit\s*\}\)/,
);
assert.ok(
  cloudSync.indexOf("setD1View({ attendance, requests, audit })") <
    cloudSync.indexOf("saveCloudDataCache({"),
  "fresh server data must update the in-memory read model before optional cache persistence",
);
assert.doesNotMatch(
  cloudSync,
  /localStorage\.setItem\("hadir\.(attendance|requests|audit)"/,
  "cloud data must not be duplicated into unscoped legacy cache keys",
);
assert.match(
  protectedManager,
  /status === 401[\s\S]*?status === 403/,
  "revoked manager tokens must be detected by HTTP status even when the API appends a request ID to the error message",
);
assert.match(
  protectedManager,
  /clearLocalCloudDataCache\(\)[\s\S]*?clearD1View\(\)/,
  "an invalid manager token must clear the scoped offline cache and in-memory read model",
);
assert.match(
  protectedManager,
  /else \{[\s\S]*?localStorage\.removeItem\(ADMIN_TOKEN_KEY\)[\s\S]*?setManagerSession\(null\)[\s\S]*?clearLocalCloudDataCache\(\)[\s\S]*?clearD1View\(\)[\s\S]*?setState\("employee"\)/,
  "when the server identifies a non-admin identity, stale manager credentials and cached manager data must be cleared while preserving employee access",
);
assert.match(d1View, /attendance:\s*AttendanceRecord\[\]/);
assert.match(d1View, /requests:\s*EmployeeRequest\[\]/);
assert.match(d1View, /audit:\s*AuditEntry\[\]/);
assert.match(storage, /getD1View\(\)\.attendance/);
assert.match(storage, /getD1View\(\)\.requests/);
assert.match(storage, /getD1View\(\)\.audit/);
assert.doesNotMatch(
  storage,
  /localStorage\.setItem\([\s\S]{0,140}employeeId:/,
  "employee identifiers must remain in memory and be rehydrated from the backend",
);
assert.doesNotMatch(
  storage,
  /localStorage\.setItem\([\s\S]{0,140}accountId:/,
  "manager account identifiers must not be persisted in browser session storage",
);
assert.match(storage, /cacheScopeId/);

console.log("Cloud hydration read-model regression checks passed.");
