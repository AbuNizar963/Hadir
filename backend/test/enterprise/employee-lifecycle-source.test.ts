import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeRotationDaysOff } from "../../../src/lib/employee-schedule";
import {
  validateEmployeeArrayFields,
  validateEmployeeBooleanFields,
} from "../../src/employee-input-validation";

const source = readFileSync(resolve(process.cwd(), "src/index.ts"), "utf8");

function splitTopLevelArguments(value: string): string[] {
  const result: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (char === "," && depth === 0) {
      result.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  const last = value.slice(start).trim();
  if (last) result.push(last);
  return result;
}

test("new employees receive hire and start events when lifecycle schema is ready", () => {
  const routeStart = source.indexOf('if (path === "/api/employees" && req.method === "POST")');
  const routeEnd = source.indexOf('path.startsWith("/api/employees/")', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = source.slice(routeStart, routeEnd);
  assert.match(route, /employee_lifecycle_events/);
  assert.match(route, /"HIRE"/);
  assert.match(route, /"START"/);
  assert.match(route, /env\.DB\.batch\(statements\)/);
  assert.match(route, /employee_lifecycle_immutable_delete/);
});

test("employee creation SQL columns, placeholders and bound values stay aligned", () => {
  const match = source.match(
    /INSERT INTO employees\s*\(([\s\S]*?)\)\s*VALUES\s*\(([\s\S]*?)\)["\x60][\s\S]*?\.bind\(([\s\S]*?)\),\s*\];/,
  );
  assert.ok(match, "employee INSERT statement and bind call must exist");

  const columns = match[1].split(",").map((value) => value.trim());
  const placeholders = (match[2].match(/\?/g) || []).length;
  const values = splitTopLevelArguments(match[3]);

  assert.equal(placeholders, columns.length, "one placeholder per column");
  assert.equal(values.length, columns.length, "one bound value per column");
  for (const column of ["organization_id", "branch_id", "department_id"]) {
    assert.ok(columns.includes(column), `missing ${column} in employee INSERT`);
  }
});

test("employee deletion endpoint archives and revokes sessions without deleting history", () => {
  const start = source.indexOf('path.startsWith("/api/employees/")');
  const deleteStart = source.indexOf('req.method === "DELETE"', start);
  const archiveMarker = source.indexOf('"employee-archived"', deleteStart);
  const nextRoute = source.indexOf('path.endsWith("/device")', archiveMarker);
  assert.ok(start >= 0 && deleteStart > start && nextRoute > deleteStart);

  const route = source.slice(deleteStart, nextRoute);
  assert.match(route, /archiveStatus/);
  assert.match(route, /UPDATE employees SET status=\?/);
  assert.match(route, /UPDATE auth_sessions SET revoked_at=/);
  assert.match(route, /device_fingerprint=NULL/);
  assert.match(route, /device_binding_reset_at=\?/);
  assert.match(route, /DELETE FROM device_rebind_authorizations/);
  assert.match(route, /DELETE FROM employee_passkeys/);
  assert.match(route, /DELETE FROM webauthn_challenges/);
  assert.match(route, /employee-archived/);
  assert.doesNotMatch(route, /DELETE FROM (?:employees|attendance|leave|payroll|reviews?)/i);
  assert.match(route, /administratorCanAccessEmployee/);
  assert.match(route, /employee_lifecycle_events/);
  assert.match(route, /"TERMINATE"/);
  assert.match(route, /employee_lifecycle_immutable_update/);
  assert.match(route, /enterprise_audit_log/);
});

test("scoped administrator employee directory resolves archived lifecycle status", () => {
  const routeStart = source.indexOf('if (path === "/api/employees" && req.method === "GET")');
  const routeEnd = source.indexOf('if (path === "/api/employees" && req.method === "POST")', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = source.slice(routeStart, routeEnd);
  assert.match(route, /resolveOrganizationAssignment\(\s*env\.DB,\s*actor,/);
  assert.match(route, /scopeWhere = " WHERE organization_id=\?"/);
  assert.match(route, /scopeWhere \+= " AND branch_id=\?"/);
  assert.match(route, /scopeWhere \+= " AND department_id=\?"/);
  assert.match(route, /SELECT COUNT\(\*\) AS count FROM employees\$\{scopeWhere\}/);
  assert.match(
    route,
    /SELECT id,profile_version,schedule_version,job_number,name,phone,status,device_id,device_label,created_at/,
  );
  assert.doesNotMatch(route, /SELECT \* FROM employees/);
  assert.match(
    route,
    /employeesOutWithLifecycle\(\s*env,\s*rows\.results \|\| \[\]\s*\)/,
  );
  assert.doesNotMatch(route, /rows\.results\.map\(employeeOut\)/);
});

test("legacy employee directory also resolves effective lifecycle status", () => {
  assert.match(source, /employeesOutWithLifecycle/);
  assert.match(source, /employeeStatusFromLifecycle/);
  assert.match(source, /listEmployeeLifecycleEventsForEmployees/);
});

test("employee directory response preserves the human-facing job role", () => {
  assert.match(source, /jobRole:\s*r\.job_role\s*\|\|\s*null/);
});

test("legacy employee and administrator reads are restricted to persisted scope", () => {
  assert.match(source, /scopeWhere = " WHERE organization_id=\?"/);
  assert.match(source, /scopeWhere \+= " AND branch_id=\?"/);
  assert.match(source, /scopeWhere \+= " AND department_id=\?"/);
  assert.match(
    source,
    /FROM admin_accounts WHERE organization_id=\? AND \(\? IS NULL OR branch_id=\?\)/,
  );
  assert.match(
    source,
    /FROM employees employee WHERE employee\.id=event\.employee_id AND employee\.organization_id=\?/,
  );
});

test("administrator removal archives the account instead of deleting its history", () => {
  assert.match(
    source,
    /UPDATE admin_accounts SET active=0 WHERE id=\? AND role!='owner'/,
  );
  assert.match(
    source,
    /UPDATE auth_sessions SET revoked_at=\? WHERE user_id=\? AND user_type='admin'/,
  );
  assert.doesNotMatch(source, /DELETE FROM admin_accounts/i);
});

const recoverySource = readFileSync(
  resolve(process.cwd(), "src/recovery.ts"),
  "utf8",
);
const entrySource = readFileSync(
  resolve(process.cwd(), "src/entry.ts"),
  "utf8",
);
const profileImageSource = readFileSync(
  resolve(process.cwd(), "src/r2.ts"),
  "utf8",
);

test("recovery, device reset and profile image routes enforce administrator scope", () => {
  assert.match(
    recoverySource,
    /administratorCanAccessEmployee\(env\.DB, actor, employeeId\)/,
  );
  assert.match(
    entrySource,
    /administratorCanAccessEmployee\(env\.DB, admin, employeeId\)/,
  );
  assert.match(
    profileImageSource,
    /administratorCanAccessEmployee\(env\.DB, actor, employeeId\)/,
  );
});

test("disabling an administrator revokes existing sessions immediately", () => {
  assert.match(
    source,
    /if \(b\.active === false\)[\s\S]*?UPDATE auth_sessions SET revoked_at=\?/,
  );
});

const employeeSaveSource = readFileSync(
  resolve(process.cwd(), "src/employee-save-production-gateway.ts"),
  "utf8",
);

test("employee lifecycle updates enforce source and destination organizational scope", () => {
  assert.match(employeeSaveSource, /administratorCanAccessEmployee\(env\.DB, a, id\)/);
  assert.match(employeeSaveSource, /resolveOrganizationAssignment\(env\.DB, a/);
  assert.match(employeeSaveSource, /لا يمكن نقل الموظف خارج النطاق المؤسسي المصرح به/);
});

test("employee status changes append effective-dated lifecycle events atomically", () => {
  assert.match(employeeSaveSource, /lifecycleEventType/);
  assert.match(employeeSaveSource, /"RESUME"/);
  assert.match(employeeSaveSource, /"REHIRE"/);
  assert.match(employeeSaveSource, /"SUSPEND"/);
  assert.match(employeeSaveSource, /"TERMINATE"/);
  assert.match(employeeSaveSource, /"TRANSFER"/);
  assert.match(employeeSaveSource, /transferChanges/);
  assert.match(employeeSaveSource, /INSERT INTO employee_lifecycle_events/);
  assert.match(employeeSaveSource, /employee_lifecycle_immutable_delete/);
  assert.match(employeeSaveSource, /env\.DB\.batch\(statements\)/);
});

test("rotation rest-day normalization preserves zero and defaults invalid values safely", () => {
  assert.equal(normalizeRotationDaysOff(0), 0);
  assert.equal(normalizeRotationDaysOff(7), 7);
  assert.equal(normalizeRotationDaysOff(-2), 0);
  assert.equal(normalizeRotationDaysOff(Number.NaN), 7);
  assert.equal(normalizeRotationDaysOff(Number.POSITIVE_INFINITY), 7);
});

test("employee array fields reject malformed payloads without clearing stored arrays", () => {
  assert.deepEqual(validateEmployeeArrayFields({ specialties: "general" }), {
    ok: false,
    error: "قائمة التخصصات غير صالحة",
  });
  assert.deepEqual(validateEmployeeArrayFields({ workDays: "0,1,2" }), {
    ok: false,
    error: "أيام الدوام يجب أن تكون أيام أسبوع صحيحة دون تكرار",
  });
  assert.equal(validateEmployeeArrayFields({ workDays: [0, 1, 1] }).ok, false);
  assert.equal(validateEmployeeArrayFields({ workDays: [0, 7] }).ok, false);
});

test("employee array fields preserve valid empty arrays and normalize specialties", () => {
  assert.deepEqual(
    validateEmployeeArrayFields({ specialties: [" general ", "", "nursing"], workDays: [] }),
    { ok: true, specialties: ["general", "nursing"], workDays: [] },
  );
  assert.deepEqual(validateEmployeeArrayFields({}), { ok: true });
});

test("rotation daily attendance changes are included in the workforce audit trail", () => {
  assert.match(
    employeeSaveSource,
    /body\\.rotationDailyAttendanceEnabled !== undefined \\|\\|[\\s\\S]*body\\.isVip !== undefined \\|\\|[\\s\\S]*body\\.autoCheckIn !== undefined/,
  );
});

test("employee boolean controls reject malformed values instead of coercing truthy strings", () => {
  for (const field of [
    "rotationDailyAttendanceEnabled",
    "isVip",
    "autoCheckIn",
    "autoCheckOut",
  ]) {
    assert.deepEqual(
      validateEmployeeBooleanFields({ [field]: "false" }),
      {
        ok: false,
        error: "إعدادات التفعيل يجب أن تكون قيماً منطقية صحيحة",
      },
    );
    assert.deepEqual(validateEmployeeBooleanFields({ [field]: false }), {
      ok: true,
    });
    assert.deepEqual(validateEmployeeBooleanFields({ [field]: true }), {
      ok: true,
    });
  }
  assert.deepEqual(validateEmployeeBooleanFields({}), { ok: true });
});


test("unexpected employee-save failures return a traceable request ID", () => {
  const routeStart = employeeSaveSource.indexOf(
    'if (match && req.method === "PATCH")',
  );
  const route = employeeSaveSource.slice(routeStart);
  assert.ok(routeStart >= 0);
  assert.match(route, /const requestId =\s*req\.headers\.get\("x-request-id"\)\?\.trim\(\) \|\| crypto\.randomUUID\(\)/);
  assert.match(route, /error: "تعذر حفظ بيانات الموظف",\s*requestId,/);
  assert.match(route, /console\.error\("employee save failed",\s*\{\s*requestId,/);
});
