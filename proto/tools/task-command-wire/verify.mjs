import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { projectCommand } from "./project.mjs";
import { evaluateScenario } from "./reconcile.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";

const fixtureDir = join(repositoryRoot, "test", "fixtures", "proto", "task-command-wire");
const readJson = (file) => JSON.parse(readFileSync(join(fixtureDir, file), "utf8"));
export const loadFixtures = () => ({ manifest: readJson("manifest.json"), commands: readJson("command-vectors.json"), scenarios: readJson("reconciliation-scenarios.json") });

function expectOutcome(fn, expected, label) {
  if (expected.status === "OK") return fn();
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught, `${label}: expected ${expected.status}/${expected.code ?? ""}`);
  assert.equal(caught.status, expected.status, `${label}: status mismatch (${caught.message})`);
  assert.equal(caught.code ?? null, expected.code ?? null, `${label}: code mismatch (${caught.message})`);
  return null;
}

function checkPositiveVector(vec, defaults, guards) {
  const ctx = { ...defaults, ...(vec.ctx ?? {}) };
  const bin = projectCommand({ rpc: vec.rpc, transport: "binary", payload: vec.binaryHex, ctx, guards });
  const json = projectCommand({ rpc: vec.rpc, transport: "protojson", payload: JSON.stringify(vec.protoJson), ctx, guards });
  assert.equal(bin.projectionHex, vec.projectionHex, `${vec.id}: binary projectionHex`);
  assert.equal(json.projectionHex, vec.projectionHex, `${vec.id}: json projectionHex`);
  assert.equal(bin.projectionSha256, vec.projectionSha256, `${vec.id}: projectionSha256`);
  assert.equal(bin.namespaceHex, vec.namespaceHex, `${vec.id}: binary namespaceHex`);
  assert.equal(json.namespaceHex, vec.namespaceHex, `${vec.id}: json namespaceHex`);
  return bin;
}

function mergeScenarioContext(defaults, override) {
  if (!override) return defaults;
  const disclosure = override.disclosure === null ? null : { ...defaults.disclosure, ...(override.disclosure ?? {}) };
  return { ...defaults, ...override, disclosure };
}

function checkReconciliationScenarios(scenariosFile, guards) {
  for (const item of scenariosFile.scenarios) {
    const ctx = mergeScenarioContext(scenariosFile.defaultCtx, item.ctx);
    const payload = typeof item.payload === "string" ? item.payload : JSON.stringify(item.payload);
    const result = expectOutcome(() => evaluateScenario({ ...item, ctx, payload }, guards), item.expect, item.id);
    if (!result) continue;
    for (const [key, val] of Object.entries(item.expect)) {
      if (key !== "status" && key !== "code") assert.deepEqual(result[key], val, `${item.id}: ${key}`);
    }
  }
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, schemaRoot) {
  const guards = new Set(enabledGuards), defaults = fixtures.commands.defaultCtx, computed = new Map();
  checkSchemaContracts(fixtures.manifest, (ok, msg) => assert.ok(ok, msg), guards, schemaRoot);
  for (const vec of fixtures.commands.positiveVectors) computed.set(vec.id, checkPositiveVector(vec, defaults, guards));
  for (const pair of fixtures.commands.comparisonPairs) {
    assert.equal(computed.get(pair.left).namespaceHex === computed.get(pair.right).namespaceHex, pair.sameNamespace, `${pair.id}: namespace`);
    assert.equal(computed.get(pair.left).projectionHex === computed.get(pair.right).projectionHex, pair.sameProjection, `${pair.id}: projection`);
  }
  for (const neg of fixtures.commands.negativeWireCases) {
    const ctx = { ...defaults, ...(neg.ctx ?? {}) }, payload = typeof neg.payload === "string" ? neg.payload : JSON.stringify(neg.payload);
    expectOutcome(() => projectCommand({ rpc: neg.rpc, transport: neg.transport, payload, ctx, guards }), neg.expect, neg.id);
  }
  checkReconciliationScenarios(fixtures.scenarios, guards);
  return { positiveVectors: fixtures.commands.positiveVectors.length, comparisonPairs: fixtures.commands.comparisonPairs.length, negativeWireCases: fixtures.commands.negativeWireCases.length, scenarios: fixtures.scenarios.scenarios.length, guards: ALL_GUARDS.length };
}
