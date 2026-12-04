import { execFileSync } from "node:child_process";

const base = process.argv[2];
if (!base) {
  console.error("Usage: node scripts/check-safe-pr.mjs <base-ref>");
  process.exit(2);
}

const range = base + "...HEAD";
const changed = execFileSync("git", ["diff", "--name-only", range], { encoding: "utf8" })
  .split("\n").filter(Boolean);

const migrationFiles = changed.filter((path) => path.startsWith("backend/migrations/"));
if (migrationFiles.length) {
  console.error("Repair PRs must not modify database migrations:", migrationFiles.join(", "));
  process.exit(1);
}

const forbiddenCommand = /\bwrangler\s+(?:deploy|d1\s+[^\n]*--remote)|\bwrangler\s+d1\s+migrations\s+apply\s+--remote/i;
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/i,
  /\b(?:client_secret|api[_-]?key|password)\s*[:=]\s*["'][^"'\s]{12,}["']/i,
];

const findings = [];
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
