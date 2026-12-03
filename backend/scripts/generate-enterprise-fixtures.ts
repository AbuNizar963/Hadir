/**
 * Regenerate contracts/attendance/v1/expected.json from the TypeScript engine.
 *
 * The generated file is reviewed and committed; the Dart mirror must produce
 * the same values. Run with:
 *   node --import tsx scripts/generate-enterprise-fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadContract, runScenario } from "../test/enterprise/harness";

const scenariosPath = resolve(process.cwd(), "../contracts/attendance/v1/scenarios.json");
const expectedPath = resolve(process.cwd(), "../contracts/attendance/v1/expected.json");

const contract = loadContract(scenariosPath);
const scenarios: Record<string, unknown> = {};
for (const scenario of contract.scenarios) {
  scenarios[scenario.name] = runScenario(scenario, contract.policy);
}
const output = {
  contractVersion: contract.contractVersion,
  engineVersion: contract.engineVersion,
  policyVersion: contract.policy.version,
  scenarios,
};
writeFileSync(expectedPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(`Wrote ${Object.keys(scenarios).length} scenarios to ${expectedPath}`);
