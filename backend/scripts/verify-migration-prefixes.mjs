import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const MIGRATION_DIRECTORIES = [
  "backend/migrations",
  "backend/migrations-stage",
];
const MIGRATION_NAME = /^(\d{4})_[a-z0-9][a-z0-9_-]*\.sql$/;

function basename(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function prefixOf(path) {
  const match = MIGRATION_NAME.exec(basename(path));
  return match ? Number(match[1]) : null;
}

export function validateNewMigrationPrefixes(basePaths, addedPaths) {
  const errors = [];
  const existingPrefixes = basePaths
    .filter((path) => path.endsWith(".sql"))
    .map(prefixOf)
    .filter(Number.isInteger);
  const maxExistingPrefix = Math.max(0, ...existingPrefixes);

  for (const directory of MIGRATION_DIRECTORIES) {
    const addedFiles = addedPaths.filter(
      (path) => path.startsWith(directory + "/") && path.endsWith(".sql"),
    );
    if (addedFiles.length === 0) continue;

    const addedPrefixes = new Map();

    for (const path of addedFiles) {
      const prefix = prefixOf(path);
      if (prefix === null) {
        errors.push(
          `${path}: expected a four-digit prefix and lowercase migration name (NNNN_name.sql)`,
        );
        continue;
      }
      if (prefix <= maxExistingPrefix) {
        errors.push(
          `${path}: prefix ${String(prefix).padStart(4, "0")} must be greater than the existing maximum ${String(maxExistingPrefix).padStart(4, "0")} across production and stage migrations; historical duplicate prefixes are retained unchanged`,
        );
      }
      const previous = addedPrefixes.get(prefix);
      if (previous) {
        errors.push(
          `${path}: prefix ${String(prefix).padStart(4, "0")} is also used by ${previous} in this change`,
        );
      } else {
        addedPrefixes.set(prefix, path);
      }
    }
  }

  return errors;
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
}

function main() {
  const baseRef = process.argv[2];
  if (!baseRef) {
    console.error(
      "Usage: node scripts/verify-migration-prefixes.mjs <base-ref-or-sha>",
    );
    process.exit(2);
  }

  const repositoryRoot = resolve(process.cwd(), "..");
  execFileSync("git", ["rev-parse", "--verify", `${baseRef}^{commit}`], {
    cwd: repositoryRoot,
    stdio: "ignore",
  });

  const basePaths = git(
    ["ls-tree", "-r", "--name-only", baseRef, "--", ...MIGRATION_DIRECTORIES],
    repositoryRoot,
  );
  const changed = git(
    [
      "diff",
      "--name-status",
      `${baseRef}..HEAD`,
      "--",
      ...MIGRATION_DIRECTORIES,
    ],
    repositoryRoot,
  );
  const addedPaths = changed
    .filter((line) => line.startsWith("A\t"))
    .map((line) => line.slice(2));
  const errors = validateNewMigrationPrefixes(basePaths, addedPaths);

  if (errors.length > 0) {
    console.error("New migration prefix check failed:");
    for (const error of errors) console.error(` - ${error}`);
    process.exit(1);
  }

  console.log(
    `Migration prefix check passed: ${addedPaths.length} migration file(s) added; existing migration history was not renamed.`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
