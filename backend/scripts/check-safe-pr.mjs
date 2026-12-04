import { execFileSync } from "node:child_process";

const base = process.argv[2];
if (!base) {
  console.error("Usage: node scripts/check-safe-pr.mjs <base-ref>");
  process.exit(2);
}

const range = base + "...HEAD";
const changed = execFileSync("git", ["diff", "--name-only", range], { encoding: "utf8" })
  .split("\n").filter(Boolean);

const productionMigrations = changed.filter((path) => path.startsWith("backend/migrations/") && path.endsWith(".sql"));
const stageMigrations = changed.filter((path) => path.startsWith("backend/migrations-stage/") && path.endsWith(".sql"));
const findings = [];

if (productionMigrations.length || stageMigrations.length) {
  if (productionMigrations.length !== 1 || stageMigrations.length !== 1) {
    findings.push("schema migration must add exactly one production/stage migration pair");
  } else {
    const productionPath = productionMigrations[0];
    const stagePath = stageMigrations[0];
    const productionName = productionPath.split("/").pop();
    const stageName = stagePath.split("/").pop();
    if (productionName !== stageName) {
      findings.push("production/stage migration filenames do not match");
    } else {
      const baseFiles = execFileSync(
        "git",
        ["ls-tree", "-r", "--name-only", base, "--", "backend/migrations"],
        { encoding: "utf8" },
      ).split("\\n").filter((path) => /^backend\\/migrations\\/\\d{4}_.+\\.sql$/.test(path));
      const versions = baseFiles.map((path) => Number(path.split("/").pop().slice(0, 4)));
      const expectedVersion = String(Math.max(0, ...versions) + 1).padStart(4, "0");
      if (!productionName.startsWith(expectedVersion + "_"))
        findings.push("schema migration must use the next sequential version " + expectedVersion);

      const productionSql = execFileSync("git", ["show", "HEAD:" + productionPath], { encoding: "utf8" });
      const stageSql = execFileSync("git", ["show", "HEAD:" + stagePath], { encoding: "utf8" });
      if (productionSql !== stageSql)
        findings.push("production/stage migration SQL must be byte-identical");

      const statements = productionSql
        .replace(/^\\s*--.*$/gm, "")
        .split(";")
        .map((statement) => statement.trim())
        .filter(Boolean);
      if (!statements.length || statements.some((statement) =>
        !/^CREATE\\s+(?:TABLE|INDEX)\\s+IF\\s+NOT\\s+EXISTS\\b/i.test(statement)
      )) {
        findings.push("schema migration must contain only additive CREATE TABLE/INDEX IF NOT EXISTS statements");
      }
    }
  }
}

const forbiddenCommand = /\bwrangler\s+(?:deploy|d1\s+[^\n]*--remote)|\bwrangler\s+d1\s+migrations\s+apply\s+--remote/i;
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/i,
  /\b(?:client_secret|api[_-]?key|password)\s*[:=]\s*["'][^"'\s]{12,}["']/i,
];

for (const path of changed) {
  if (path === "backend/scripts/check-safe-pr.mjs") continue;
  const diff = execFileSync("git", ["diff", "--unified=0", range, "--", path], { encoding: "utf8" });
  const addedLines = diff.split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1));

  for (const [index, line] of addedLines.entries()) {
    if (forbiddenCommand.test(line)) findings.push(path + ":added-line-" + (index + 1) + ": remote deploy/migration command");
    if (secretPatterns.some((pattern) => pattern.test(line))) findings.push(path + ":added-line-" + (index + 1) + ": possible secret pattern");
  }
}
if (findings.length) {
  console.error("Safe-PR guard failed:");
  for (const finding of findings) console.error(" - " + finding);
  process.exit(1);
}

console.log("Safe-PR guard passed: " + changed.length + " changed files; no new migrations, remote operations, or recognized secret patterns.");
