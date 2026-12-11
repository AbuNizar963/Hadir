import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));
const canonicalResolver = "lib/apiUrl.ts";
const markers = [
  "VITE_API_URL",
  "https://hadir-api.abunizar963.workers.dev",
];

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const violations = [];
const files = sourceFiles(sourceRoot);

for (const path of files) {
  const relativePath = relative(sourceRoot, path).replace(/\\/g, "/");
  const content = readFileSync(path, "utf8");
  if (relativePath === canonicalResolver) continue;
  for (const marker of markers) {
    if (content.includes(marker)) {
      violations.push(`${relativePath} duplicates centralized API configuration: ${marker}`);
    }
  }
}

const resolver = readFileSync(join(sourceRoot, canonicalResolver), "utf8");
assert.ok(resolver.includes("VITE_API_URL"), "canonical API resolver must read VITE_API_URL");
assert.ok(
  resolver.includes("https://hadir-api.abunizar963.workers.dev"),
  "canonical API resolver must provide the production Worker fallback",
);
assert.ok(resolver.includes("export function getBackendApiUrl"), "canonical API URL helper is missing");

if (violations.length) {
  throw new Error(`Frontend API origin is not centralized:\\n${violations.join("\\n")}`);
}

console.log(`Frontend API origin is centralized across ${files.length} TypeScript files.`);
