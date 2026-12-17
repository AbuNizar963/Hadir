import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const baselinePath = resolve("typecheck-baseline.json");
const compilerPath = resolve("node_modules/typescript/bin/tsc");
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));

if (
  !Number.isInteger(baseline.diagnosticCount) ||
  baseline.diagnosticCount < 0 ||
  !Array.isArray(baseline.entries)
) {
  throw new Error("Typecheck baseline has an invalid structure.");
}

const keyOf = (item) =>
  [item.path, item.line, item.column, item.code, item.message].join("|");
const allowed = new Map();
let baselineCount = 0;

for (const item of baseline.entries) {
  if (
    typeof item.path !== "string" ||
    !item.path ||
    !Number.isInteger(item.line) ||
    item.line < 1 ||
    !Number.isInteger(item.column) ||
    item.column < 1 ||
    typeof item.code !== "string" ||
    !/^TS\d+$/.test(item.code) ||
    typeof item.message !== "string" ||
    !item.message.trim() ||
    item.message !== item.message.trim() ||
    (item.count !== undefined &&
      (!Number.isInteger(item.count) || item.count < 1))
  ) {
    throw new Error("Typecheck baseline contains an invalid diagnostic entry.");
  }

  const key = keyOf(item);
  if (allowed.has(key)) {
    throw new Error("Typecheck baseline contains a duplicate diagnostic key: " + key);
  }

  const count = item.count ?? 1;
  allowed.set(key, count);
  baselineCount += count;
}

if (baselineCount !== baseline.diagnosticCount) {
  throw new Error(
    "Typecheck baseline count mismatch: declared " +
      baseline.diagnosticCount +
      ", entries total " +
      baselineCount +
      ".",
  );
}

const result = spawnSync(
  process.execPath,
  [compilerPath, "--noEmit", "-p", "tsconfig.json", "--pretty", "false"],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);
if (result.error) {
  process.stderr.write(result.error.message + "\n");
  process.exit(1);
}

const output = String(result.stdout || "") + String(result.stderr || "");
const diagnostics = [];
const unparsedOutput = [];

for (const line of output.split(/\r?\n/)) {
  if (!line.trim()) continue;
  if (/^\s/.test(line)) continue;

  const match = line.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
  if (match) {
    diagnostics.push({
      path: match[1],
      line: Number(match[2]),
      column: Number(match[3]),
      code: match[4],
      message: match[5],
    });
    continue;
  }

  if (/^Found \d+ errors? in \d+ files?\.?$/.test(line.trim())) {
    continue;
  }

  unparsedOutput.push(line);
}

if (unparsedOutput.length) {
  process.stderr.write(
    "Unrecognized TypeScript compiler output; failing closed:\n" +
      unparsedOutput.join("\n") +
      "\n",
  );
  process.exit(1);
}

if (result.status !== 0 && diagnostics.length === 0) {
  process.stderr.write(output || "TypeScript compiler failed without diagnostics.\n");
  process.exit(result.status || 1);
}

if (result.status === 0 && diagnostics.length > 0) {
  process.stderr.write("TypeScript returned diagnostics with a successful exit status.\n");
  process.exit(1);
}

const unexpected = [];
for (const diagnostic of diagnostics) {
  const key = keyOf(diagnostic);
  const remaining = allowed.get(key) || 0;
  if (remaining > 0) allowed.set(key, remaining - 1);
  else unexpected.push(diagnostic);
}

if (unexpected.length) {
  process.stderr.write(
    "New Worker TypeScript diagnostics (not in the reviewed baseline):\n" +
      unexpected
        .map(
          (item) =>
            "- " +
            item.path +
            ":" +
            item.line +
            ":" +
            item.column +
            ": " +
            item.code +
            ": " +
            item.message,
        )
        .join("\n") +
      "\n",
  );
  process.exit(1);
}

const known = diagnostics.length;
const noLongerPresent = [...allowed.values()].reduce((sum, count) => sum + count, 0);
console.log(
  "Incremental Worker typecheck passed: " +
    known +
    " known baseline diagnostics; " +
    noLongerPresent +
    " baseline diagnostics no longer present; no new diagnostics.",
);
