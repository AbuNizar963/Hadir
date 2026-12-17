import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const guardPath = path.join(scriptDirectory, "check-safe-pr.mjs");
const migrationPath = path.join(scriptDirectory, "../migrations/0057_employee_job_role_backfill.sql");
const stageMigrationPath = path.join(scriptDirectory, "../migrations-stage/0057_employee_job_role_backfill.sql");
const reviewedSql = readFileSync(migrationPath, "utf8");
assert.equal(readFileSync(stageMigrationPath, "utf8"), reviewedSql, "production and stage migration SQL must match");

const temporaryRepository = mkdtempSync(path.join(os.tmpdir(), "hadir-safe-pr-backfill-"));

function git(args) {
  execFileSync("git", args, { cwd: temporaryRepository, stdio: "ignore" });
}

try {
  git(["init", "-b", "main"]);
  git(["config", "user.name", "Hadir Safe PR Test"]);
  git(["config", "user.email", "safe-pr-test@example.invalid"]);
  git(["commit", "--allow-empty", "-m", "base"]);
  const base = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: temporaryRepository,
    encoding: "utf8",
  }).trim();

  const productionPath = path.join(temporaryRepository, "backend/migrations/0057_employee_job_role_backfill.sql");
  const stagePath = path.join(temporaryRepository, "backend/migrations-stage/0057_employee_job_role_backfill.sql");
  mkdirSync(path.dirname(productionPath), { recursive: true });
  mkdirSync(path.dirname(stagePath), { recursive: true });
  writeFileSync(productionPath, reviewedSql, "utf8");
  writeFileSync(stagePath, reviewedSql, "utf8");
  git(["add", "."]);
  git(["commit", "-m", "add reviewed rank backfill"]);

  const allowed = spawnSync(process.execPath, [guardPath, base], {
    cwd: temporaryRepository,
    encoding: "utf8",
  });
  assert.equal(
    allowed.status,
    0,
    "the exact reviewed production/stage backfill pair must pass the safe-PR guard: " + allowed.stderr,
  );

  writeFileSync(productionPath, reviewedSql + "\nUPDATE employees SET role = 'owner';\n", "utf8");
  git(["add", "."]);
  git(["commit", "-m", "attempt unrelated data mutation"]);
  const rejected = spawnSync(process.execPath, [guardPath, base], {
    cwd: temporaryRepository,
    encoding: "utf8",
  });
  assert.notEqual(rejected.status, 0, "the safe-PR guard must reject any deviation from the exact allowlisted SQL");
  assert.match(
    rejected.stderr,
    /0057 employee rank\/role backfill must match the exact reviewed job_role-only SQL/,
  );
  console.log("Safe-PR guard verified: exact employee rank backfill allowed; altered or unrelated DML rejected.");
} finally {
  rmSync(temporaryRepository, { recursive: true, force: true });
}
