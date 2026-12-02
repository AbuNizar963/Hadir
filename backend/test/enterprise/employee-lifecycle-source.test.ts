import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

test("employee creation SQL columns, placeholders and bound values stay aligned", () => {
  const match = source.match(
    /INSERT INTO employees\(([^)]*)\) VALUES\(([^)]*)\)"[\s\S]*?\.bind\(([\s\S]*?)\)\s*\.run\(\);/,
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
  assert.match(route, /status='inactive'/);
  assert.match(route, /UPDATE auth_sessions SET revoked_at=/);
  assert.match(route, /employee-archived/);
  assert.doesNotMatch(route, /DELETE FROM/i);
  assert.match(route, /administratorCanAccessEmployee/);
});
