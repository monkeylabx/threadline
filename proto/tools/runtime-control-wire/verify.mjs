import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";
import { evaluateControlScenario } from "./ack-and-capacity.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

const fixtureDir = join(repositoryRoot, "test", "fixtures", "proto", "runtime-control-wire");
const readJson = (file) => JSON.parse(readFileSync(join(fixtureDir, file), "utf8"));
export const loadFixtures = () => ({ manifest: readJson("manifest.json"), wire: readJson("wire-vectors.json"), scenarios: readJson("stream-scenarios.json") });

function expectOutcome(fn, expected, label) {
  if (expected.status === "OK") return fn();
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught, `${label}: expected ${expected.status}/${expected.code ?? ""}`);
  assert.equal(caught.status, expected.status, `${label}: status mismatch (${caught.message})`);
  assert.equal(caught.code ?? null, expected.code ?? null, `${label}: code mismatch (${caught.message})`);
  return null;
}

function materializePayload(item) {
  if (item.rawBinaryBytes !== undefined) return Buffer.alloc(item.rawBinaryBytes, 0x0a);
  if (item.padJsonToBytes !== undefined) {
    const base = JSON.stringify(item.baseJson);
    return `${base.slice(0, -1)}${" ".repeat(item.padJsonToBytes - Buffer.byteLength(base, "utf8"))}}`;
  }
  return typeof item.payload === "string" || Buffer.isBuffer(item.payload) ? item.payload : JSON.stringify(item.payload);
}

function checkPositiveFrames(wireFile, guards) {
  const computed = new Map(), defaultPrincipal = wireFile.defaultPrincipal;
  for (const vec of wireFile.positiveFrames) {
    const principal = vec.principal === undefined ? defaultPrincipal : vec.principal;
    const jsonPayload = vec.padJsonToBytes !== undefined
      ? materializePayload({ baseJson: vec.protoJson, padJsonToBytes: vec.padJsonToBytes })
      : JSON.stringify(vec.protoJson);
    const bin = validateWireFrame({ type: vec.type, transport: "binary", payload: vec.binaryHex, principal, guards });
    const json = validateWireFrame({ type: vec.type, transport: "protojson", payload: jsonPayload, principal, guards });
    assert.equal(bin.frameSha256, vec.frameSha256, `${vec.id}: binary frameSha256`);
    assert.equal(json.frameSha256, vec.frameSha256, `${vec.id}: json frameSha256`);
    if (vec.altProtoJson) assert.equal(validateWireFrame({ type: vec.type, transport: "protojson", payload: JSON.stringify(vec.altProtoJson), principal, guards }).frameSha256, vec.frameSha256, `${vec.id}: altProtoJson`);
    if (vec.projectionHex) {
      assert.equal(bin.projectionHex, vec.projectionHex, `${vec.id}: binary projectionHex`);
      assert.equal(json.projectionHex, vec.projectionHex, `${vec.id}: json projectionHex`);
      assert.equal(bin.projectionSha256, vec.projectionSha256, `${vec.id}: projectionSha256`);
      assert.equal(bin.namespaceHex, vec.namespaceHex, `${vec.id}: binary namespaceHex`);
      assert.equal(json.namespaceHex, vec.namespaceHex, `${vec.id}: json namespaceHex`);
    }
    computed.set(vec.id, bin);
  }
  return computed;
}

function mergeScenarioItem(defaults, item) {
  const ctx = { principal: item.principal === null ? null : { ...defaults.principal, ...(item.principal ?? {}) } };
  const state = {
    ...defaults.state, ...(item.state ?? {}),
    connection: { ...defaults.state.connection, ...(item.state?.connection ?? {}) },
    queue: { ...defaults.state.queue, ...(item.state?.queue ?? {}) },
    run: { ...defaults.state.run, ...(item.state?.run ?? {}) },
  };
  return { ...item, ctx, state };
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, schemaRoot) {
  const guards = new Set(enabledGuards);
  checkSchemaContracts(fixtures.manifest, (ok, msg) => assert.ok(ok, msg), guards, schemaRoot);
  const computed = checkPositiveFrames(fixtures.wire, guards);
  for (const pair of fixtures.wire.ackComparisonPairs) {
    assert.equal(computed.get(pair.left).namespaceHex === computed.get(pair.right).namespaceHex, pair.sameNamespace, `${pair.id}: namespace`);
    assert.equal(computed.get(pair.left).projectionHex === computed.get(pair.right).projectionHex, pair.sameProjection, `${pair.id}: projection`);
  }
  for (const neg of fixtures.wire.negativeWireCases) {
    const payload = materializePayload(neg);
    expectOutcome(() => validateWireFrame({ type: neg.type, transport: neg.transport, payload, principal: fixtures.wire.defaultPrincipal, guards }), neg.expect, neg.id);
  }
  for (const rawItem of fixtures.scenarios.scenarios) {
    const item = mergeScenarioItem(fixtures.scenarios.defaults, rawItem);
    const shouldReturnObj = item.expect.status === "OK" || item.allowStopOnGap === true;
    const result = shouldReturnObj ? evaluateControlScenario(item, guards) : expectOutcome(() => evaluateControlScenario(item, guards), item.expect, item.id);
    if (!result) continue;
    for (const [k, v] of Object.entries(item.expect)) assert.deepEqual(result[k], v, `${item.id}: ${k}`);
  }
  return {
    positiveFrames: fixtures.wire.positiveFrames.length,
    ackPairs: fixtures.wire.ackComparisonPairs.length,
    negativeWireCases: fixtures.wire.negativeWireCases.length,
    scenarios: fixtures.scenarios.scenarios.length,
    guards: ALL_GUARDS.length,
  };
}
