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
  /setD1View\(\{\s*attendance,\s*requests,\s*audit\s*\}\)/,
);
assert.ok(
  cloudSync.indexOf("setD1View({ attendance, requests, audit })") <
    cloudSync.indexOf('localStorage.setItem("hadir.attendance"'),
  "fresh server data must update the in-memory read model before optional cache persistence",
);
assert.match(
  cloudSync,
  /catch\s*\(storageError\)[\s\S]*?local cache persistence deferred/,
);
assert.match(d1View, /attendance:\s*AttendanceRecord\[\]/);
assert.match(d1View, /requests:\s*EmployeeRequest\[\]/);
assert.match(d1View, /audit:\s*AuditEntry\[\]/);
assert.match(storage, /getD1View\(\)\.attendance/);
assert.match(storage, /getD1View\(\)\.requests/);
assert.match(storage, /getD1View\(\)\.audit/);

console.log("Cloud hydration read-model regression checks passed.");
