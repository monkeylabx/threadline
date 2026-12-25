import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeActionBinding } from "./action-binding.mjs";
import { ALL_GUARDS, FIXTURE_DIR } from "./constants.mjs";
import { evaluateAuthorityScenario } from "./policy-cleanup.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

const mergeGroup = (base, patch) => (patch === null ? null : { ...base, ...(patch ?? {}) });

export function loadFixtures(dir = FIXTURE_DIR) {
  const r = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  return { manifest: r("manifest.json"), actionBinding: r("action-binding-vectors.json"), wire: r("wire-vectors.json"), scenarios: r("scenarios.json") };
}

function expectErr(fn, expected, label) {
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught, `${label}: expected ${expected.status}/${expected.code ?? ""}`);
  assert.equal(caught.status, expected.status, `${label}: status (${caught.message})`);
  assert.equal(caught.code ?? null, expected.code ?? null, `${label}: code (${caught.message})`);
}

function materializePayload(item) {
  if (item.rawBinaryBytes !== undefined) return Buffer.alloc(item.rawBinaryBytes, 0x0a);
  if (item.padJsonToBytes !== undefined) { const b = JSON.stringify(item.baseJson); return `${b.slice(0, -1)}${" ".repeat(item.padJsonToBytes - Buffer.byteLength(b, "utf8"))}}`; }
  return typeof item.payload === "string" || Buffer.isBuffer(item.payload) ? item.payload : JSON.stringify(item.payload);
}

function checkActionBindingVectors(ab, guards) {
  const byId = new Map();
  for (const v of ab.positiveVectors) {
    const out = computeActionBinding({ ...v.input, verifyCommitmentHex: v.commitmentHex }, guards);
    for (const k of ["transcriptHex", "transcriptSha256", "commitmentHex", "commitmentBase64"]) assert.equal(out[k], v[k], `${v.id}: ${k}`);
    byId.set(v.id, v);
  }
  for (const m of ab.mutationCases) {
    const base = byId.get(m.baseId), out = computeActionBinding({ ...base.input, ...m.override, scope: mergeGroup(base.input.scope, m.override.scope) }, guards);
    assert.notEqual(out.commitmentHex, base.commitmentHex, `${m.id}: must alter commitment`);
    assert.equal(out.commitmentHex, m.commitmentHex, `${m.id}: mutated commitment`);
  }
  for (const neg of ab.negativeCases) expectErr(() => computeActionBinding(neg.input, guards), neg.expect, neg.id);
  return ab.positiveVectors.length + ab.mutationCases.length + ab.negativeCases.length;
}

function checkPositiveFrame(v, wire, guards) {
  const principal = v.principal === undefined ? wire.defaultPrincipals[v.principalKind ?? "runtime"] : v.principal;
  const jsonStr = v.padJsonToBytes !== undefined ? materializePayload({ baseJson: v.protoJson, padJsonToBytes: v.padJsonToBytes }) : JSON.stringify(v.protoJson);
  const bin = validateWireFrame({ type: v.type, transport: "binary", payload: v.binaryHex, principal, guards });
  const json = validateWireFrame({ type: v.type, transport: "protojson", payload: jsonStr, principal, guards });
  assert.equal(bin.frameSha256, v.frameSha256, `${v.id}: bin frameSha256`);
  assert.equal(json.frameSha256, v.frameSha256, `${v.id}: json frameSha256`);
  if (v.altProtoJson) assert.equal(validateWireFrame({ type: v.type, transport: "protojson", payload: JSON.stringify(v.altProtoJson), principal, guards }).frameSha256, v.frameSha256, `${v.id}: altProtoJson`);
  if (v.projectionHex) for (const k of ["projectionHex", "projectionSha256", "namespaceHex"]) { assert.equal(bin[k], v[k], `${v.id}: bin ${k}`); assert.equal(json[k], v[k], `${v.id}: json ${k}`); }
  return bin;
}

function checkWireVectors(wire, guards) {
  const computed = new Map();
  for (const v of wire.positiveFrames) computed.set(v.id, checkPositiveFrame(v, wire, guards));
  for (const p of wire.comparisonPairs) { assert.equal(computed.get(p.left).namespaceHex === computed.get(p.right).namespaceHex, p.sameNamespace, `${p.id}: ns`); assert.equal(computed.get(p.left).projectionHex === computed.get(p.right).projectionHex, p.sameProjection, `${p.id}: proj`); }
  for (const neg of wire.negativeWireCases) expectErr(() => validateWireFrame({ type: neg.type, transport: neg.transport, payload: materializePayload(neg), principal: wire.defaultPrincipals[neg.principalKind ?? "runtime"], guards }), neg.expect, neg.id);
}

function runScenarios(sc, guards) {
  for (const raw of sc.scenarios) {
    const baseP = raw.principalKind === "cleanup" ? sc.defaults.cleanupPrincipal : sc.defaults.runtimePrincipal;
    const s = raw.state ?? {}, state = { ...sc.defaults.state, ...s };
    for (const k of ["run", "dispatch", "authority", "action", "cleanup"]) state[k] = mergeGroup(sc.defaults.state[k], s[k]);
    const item = { ...raw, ctx: { principal: mergeGroup(baseP, raw.principal) }, state };
    if (item.expect.status !== "OK") { expectErr(() => evaluateAuthorityScenario(item, guards), item.expect, item.id); continue; }
    const out = evaluateAuthorityScenario(item, guards);
    for (const [k, v] of Object.entries(item.expect)) assert.deepEqual(out[k], v, `${item.id}: ${k}`);
  }
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, schemaRoot, fixtureRoot = FIXTURE_DIR) {
  const guards = new Set(enabledGuards);
  checkSchemaContracts(fixtures.manifest, assert.ok, guards, schemaRoot, fixtureRoot);
  const actionBindingCases = checkActionBindingVectors(fixtures.actionBinding, guards);
  checkWireVectors(fixtures.wire, guards);
  runScenarios(fixtures.scenarios, guards);
  return { actionBindingCases, positiveFrames: fixtures.wire.positiveFrames.length, comparisonPairs: fixtures.wire.comparisonPairs.length, negativeWireCases: fixtures.wire.negativeWireCases.length, scenarios: fixtures.scenarios.scenarios.length, guards: ALL_GUARDS.length };
}
