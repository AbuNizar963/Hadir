import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const baselinePath = resolve("typecheck-baseline.json");
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const command = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(
  command,
  ["--yes", "--package", "typescript@5.5.3", "tsc", "--noEmit", "-p", "tsconfig.json", "--pretty", "false"],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);
if (result.error) {
  process.stderr.write(result.error.message + "\n");
  process.exit(1);
}
const output = String(result.stdout || "") + String(result.stderr || "");
const diagnostics = output.split(/\r?\n/).flatMap((line) => {
  const match = line.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
  return match ? [{ path: match[1], line: Number(match[2]), column: Number(match[3]), code: match[4], message: match[5] }] : [];
});
const keyOf = (item) => [item.path, item.line, item.column, item.code, item.message].join("|");
const allowed = new Map(
  baseline.entries.map((item) => [keyOf(item), Number(item.count || 1)]),
);
const unexpected = [];
for (const diagnostic of diagnostics) {
  const key = keyOf(diagnostic);
  const remaining = allowed.get(key) || 0;
  if (remaining > 0) allowed.set(key, remaining - 1);
  else unexpected.push(diagnostic);
}
if (result.status !== 0 && diagnostics.length === 0) {
  process.stderr.write(output || "TypeScript compiler failed without diagnostics.\n");
  process.exit(result.status || 1);
}
if (unexpected.length) {
  process.stderr.write(
    "New Worker TypeScript diagnostics (not in the reviewed baseline):\n" +
      unexpected.map((item) => `- ${item.path}:${item.line}:${item.column}: ${item.code}: ${item.message}`).join("\n") +
      "\n",
  );
  process.exit(1);
}
const known = diagnostics.length;
const fixed = [...allowed.values()].reduce((sum, count) => sum + count, 0);
console.log(
  `Incremental Worker typecheck passed: ${known} known baseline diagnostics; ${fixed} previously recorded diagnostics no longer present; no new diagnostics.`,
);
