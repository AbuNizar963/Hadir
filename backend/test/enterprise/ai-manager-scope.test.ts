import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildAIEmployeeScopeFilter } from "../../src/ai-context-scope";

const source = readFileSync(
  resolve(process.cwd(), "src/ai-entry.ts"),
  "utf8",
);
const managerStart = source.indexOf("  const managerScope =");
const managerEnd = source.indexOf(
  "\n}\n\n/**\n * Notification retention",
  managerStart,
);
assert.ok(managerStart >= 0 && managerEnd > managerStart);
const managerContext = source.slice(managerStart, managerEnd);

test("AI organization filter binds organization, branch and department IDs", () => {
  assert.deepEqual(
    buildAIEmployeeScopeFilter("employee", {
      organizationId: "org-1",
      branchId: "branch-2",
      departmentId: "department-3",
    }),
    {
      sql: " WHERE employee.organization_id=? AND employee.branch_id=? AND employee.department_id=?",
      bindings: ["org-1", "branch-2", "department-3"],
    },
  );
});

test("AI organization filter keeps optional branch and department constraints optional", () => {
  assert.deepEqual(
    buildAIEmployeeScopeFilter("employee", {
      organizationId: "org-1",
      branchId: null,
      departmentId: null,
    }),
    {
      sql: " WHERE employee.organization_id=?",
      bindings: ["org-1"],
    },
  );
});

test("AI organization filter rejects unsafe SQL aliases", () => {
  assert.throws(
    () => buildAIEmployeeScopeFilter("employee; DROP TABLE employees", null),
    /Invalid SQL table alias/,
  );
});

test("non-owner AI context fails closed when persisted organization scope is missing", () => {
  assert.match(managerContext, /resolveOrganizationAssignment\(/);
  assert.match(managerContext, /actor\.role !== "owner" && !managerScope/);
  assert.match(managerContext, /if \(actor\.role !== "owner" && !managerScope\) return null/);
});

test("all manager AI datasets are filtered through the employee organization scope", () => {
  assert.match(managerContext, /FROM employees e\$\{employeeScope\.sql\}/);
  assert.match(
    managerContext,
    /FROM attendance a\s+INNER JOIN employees e ON e\.id=a\.employee_id\$\{attendanceScope\.sql\}/,
  );
  assert.match(
    managerContext,
    /FROM attendance_reporting_facts f\s+INNER JOIN employees e ON e\.id=f\.employee_id/,
  );
  assert.match(managerContext, /attendanceFactsScopeSql/);
  assert.match(
    managerContext,
    /FROM escape_events x\s+INNER JOIN employees e ON e\.id=x\.employee_id\$\{escapeScope\.sql\}/,
  );
  assert.match(
    managerContext,
    /FROM requests r\s+INNER JOIN employees e ON e\.id=r\.employee_id\$\{requestScope\.sql\}/,
  );
  assert.match(
    managerContext,
    /FROM leave_requests l\s+INNER JOIN employees e ON e\.id=l\.employee_id\$\{leaveScope\.sql\}/,
  );
  assert.doesNotMatch(
    managerContext,
    /listCentralAttendanceForManagement|listCentralAttendanceFactsForManagement/,
  );
});
