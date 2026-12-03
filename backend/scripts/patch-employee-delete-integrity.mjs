import fs from "node:fs";
import path from "node:path";

const target = path.resolve("src/index.ts");
const source = fs.readFileSync(target, "utf8");

const requiredArchiveSafeguards = [
  'status=\'inactive\',device_id=NULL,device_label=NULL',
  "administratorCanAccessEmployee(env.DB, actor, employeeId)",
  "employee-archived",
  "UPDATE auth_sessions SET revoked_at=?",
];

const missing = requiredArchiveSafeguards.filter((token) => !source.includes(token));

if (missing.length > 0) {
  throw new Error(
    "Employee lifecycle safety check failed. The Worker must archive employees, enforce administrator scope, revoke sessions, and preserve historical records. Missing: " +
      missing.join(", "),
  );
}

if (/DELETE FROM (?:leave_requests|employee_requests|requests|violations|performance_reviews|payroll_entries)\b/i.test(source)) {
  throw new Error(
    "Employee lifecycle safety check failed: a destructive historical-record deletion remains in the Worker.",
  );
}

process.stdout.write(
  "employee lifecycle safety verified; no destructive patch was necessary\n",
);
