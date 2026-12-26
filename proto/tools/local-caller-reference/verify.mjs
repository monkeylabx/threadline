import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { protoRoot, repositoryRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS, FIXTURE_DIR } from "./constants.mjs";
import { evaluateScenario } from "./policy.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";
import { validateWireMessage } from "./validate.mjs";

const BUF_BIN = join(repositoryRoot, "node_modules", ".bin", "buf"), PKG = "threadline.identity.v1";
const mergeObj = (b, p) => (p === null ? null : { ...b, ...(p ?? {}) });

export function loadFixtures(dir = FIXTURE_DIR) {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const wire = JSON.parse(readFileSync(join(dir, "wire-vectors.json"), "utf8"));
  const scenarios = JSON.parse(readFileSync(join(dir, "scenarios.json"), "utf8"));
  return { dir, manifest, wire, scenarios };
}

function bufConvert(type, from, to, input) {
  const res = spawnSync(BUF_BIN, ["convert", "proto", `--type=${PKG}.${type}`, `--from=-#format=${from}`, `--to=-#format=${to}`], {
    cwd: repositoryRoot, input, maxBuffer: 1024 * 1024,
  });
  const detail = res.stderr?.toString("utf8").trim() || res.error?.message || `exit ${res.status}`;
  assert.equal(res.status, 0, `buf convert ${type} ${from}->${to} failed: ${detail}`);
  return res.stdout;
}

function expectWireError(fn, expected, label) {
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught, `${label}: expected ${expected.status}/${expected.code ?? ""}`);
  assert.equal(caught.status, expected.status, `${label}: status mismatch (${caught.message})`);
  assert.equal(caught.code ?? null, expected.code ?? null, `${label}: code mismatch (${caught.message})`);
}

function materializePayload(item) {
  if (item.rawBinaryBytes !== undefined) return Buffer.alloc(item.rawBinaryBytes, 0x0a);
  if (item.padJsonToBytes !== undefined) {
    const base = JSON.stringify(item.baseJson);
    return `${base.slice(0, -1)}${" ".repeat(item.padJsonToBytes - Buffer.byteLength(base, "utf8"))}}`;
  }
  return typeof item.payload === "string" || Buffer.isBuffer(item.payload) ? item.payload : JSON.stringify(item.payload);
}

function checkPositiveFrames(wireFile, guards, checkBuf) {
  const computed = new Map();
  for (const vec of wireFile.positiveFrames) {
    const principal = vec.principal === undefined ? wireFile.defaultPrincipal : vec.principal;
    const bin = validateWireMessage({ type: vec.type, transport: "binary", payload: vec.binaryHex, principal, guards });
    const json = validateWireMessage({ type: vec.type, transport: "protojson", payload: JSON.stringify(vec.protoJson), principal, guards });
    assert.equal(bin.frameSha256, vec.frameSha256, `${vec.id}: binary frameSha256`);
    assert.equal(json.frameSha256, vec.frameSha256, `${vec.id}: json frameSha256`);
    if (vec.projectionHex) for (const k of ["projectionHex", "projectionSha256", "namespaceHex"]) { assert.equal(bin[k], vec[k], `${vec.id}: ${k}`); assert.equal(json[k], vec[k], `${vec.id}: json ${k}`); }
    if (checkBuf) {
      assert.equal(bufConvert(vec.type, "json", "binpb", JSON.stringify(vec.protoJson)).toString("hex"), vec.binaryHex, `${vec.id}: buf json->binpb`);
      assert.deepEqual(JSON.parse(bufConvert(vec.type, "binpb", "json", Buffer.from(vec.binaryHex, "hex")).toString("utf8")), vec.protoJson, `${vec.id}: buf binpb->json`);
    }
    computed.set(vec.id, bin);
  }
  return computed;
}

function mergeScenario(defaults, raw) {
  const ov = raw.state ?? {}, base = defaults.state;
  const state = {
    ...base, ...ov,
    core: mergeObj(base.core, ov.core), hostAuth: mergeObj(base.hostAuth, ov.hostAuth),
    identity: mergeObj(base.identity, ov.identity), targetRuntime: mergeObj(base.targetRuntime, ov.targetRuntime),
    runtimeAuth: mergeObj(base.runtimeAuth, ov.runtimeAuth), limits: mergeObj(base.limits, ov.limits),
    receipts: mergeObj(base.receipts, ov.receipts),
    storedRecord: ov.storedRecord === null ? null : {
      ...base.storedRecord, ...(ov.storedRecord ?? {}),
      linkage: mergeObj(base.storedRecord.linkage, ov.storedRecord?.linkage),
    },
  };
  return { ...raw, state };
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, options = {}) {
  const guards = new Set(enabledGuards), schemaRoot = options.schemaRoot ?? protoRoot;
  const checkBuf = options.checkBufConvert ?? (schemaRoot === protoRoot && guards.has("schemaContract"));
  checkSchemaContracts(fixtures.manifest, assert.ok, guards, schemaRoot, fixtures.dir ?? FIXTURE_DIR);
  const computed = checkPositiveFrames(fixtures.wire, guards, checkBuf);
  for (const pair of fixtures.wire.comparisonPairs) {
    assert.equal(computed.get(pair.left).namespaceHex === computed.get(pair.right).namespaceHex, pair.sameNamespace, `${pair.id}: namespace`);
    assert.equal(computed.get(pair.left).projectionHex === computed.get(pair.right).projectionHex, pair.sameProjection, `${pair.id}: projection`);
  }
  for (const neg of fixtures.wire.negativeWireCases) {
    const payload = materializePayload(neg);
    expectWireError(() => validateWireMessage({ type: neg.type, transport: neg.transport, payload, principal: fixtures.wire.defaultPrincipal, guards }), neg.expect, neg.id);
  }
  for (const rawItem of fixtures.scenarios.scenarios) {
    const item = mergeScenario(fixtures.scenarios.defaults, rawItem);
    const result = evaluateScenario(item, guards);
    for (const [k, v] of Object.entries(item.expect)) assert.deepEqual(result[k], v, `${item.id}: ${k}`);
  }
  return {
    positiveFrames: fixtures.wire.positiveFrames.length, comparisonPairs: fixtures.wire.comparisonPairs.length,
    negativeWireCases: fixtures.wire.negativeWireCases.length, scenarios: fixtures.scenarios.scenarios.length, guards: ALL_GUARDS.length,
  };
}
