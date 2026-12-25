import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { protoRoot, repositoryRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS, FIXTURE_DIR } from "./constants.mjs";
import { evaluateScenario } from "./scenarios.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";
import { validateControlFrame } from "./validate-frame.mjs";

const BUF_BIN = join(repositoryRoot, "node_modules", ".bin", "buf");
const FRAME_TYPE = "threadline.local_security.v1.BootstrapControlFrame";

export function loadFixtures(dir = FIXTURE_DIR) {
  const readJson = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  return { dir, manifest: readJson("manifest.json"), wire: readJson("wire-vectors.json"), scenarios: readJson("scenarios.json") };
}

function bufConvert(from, to, input) {
  const res = spawnSync(BUF_BIN, ["convert", "proto", `--type=${FRAME_TYPE}`, `--from=-#format=${from}`, `--to=-#format=${to}`], {
    cwd: repositoryRoot, input, maxBuffer: 1024 * 1024,
  });
  const detail = res.stderr?.toString("utf8").trim() || res.error?.message || `exit ${res.status}`;
  assert.equal(res.status, 0, `buf convert ${from}->${to} failed: ${detail}`);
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
  if (item.framedLengthHeader !== undefined) {
    const hdr = Buffer.alloc(4);
    hdr.writeUInt32BE(item.framedLengthHeader >>> 0, 0);
    return Buffer.concat([hdr, Buffer.alloc(item.framedBodyBytes ?? 0, 0x0a)]);
  }
  if (item.padJsonToBytes !== undefined) {
    const base = JSON.stringify(item.baseJson);
    return `${base.slice(0, -1)}${" ".repeat(item.padJsonToBytes - Buffer.byteLength(base, "utf8"))}}`;
  }
  return typeof item.payload === "string" || Buffer.isBuffer(item.payload) ? item.payload : JSON.stringify(item.payload);
}

function checkPositiveFrames(wireFile, guards, checkBuf) {
  const computed = new Map();
  for (const vec of wireFile.positiveFrames) {
    const bin = validateControlFrame({ transport: "binary", payload: vec.framedHex, guards });
    const json = validateControlFrame({ transport: "protojson", payload: JSON.stringify(vec.protoJson), guards });
    assert.equal(bin.frameSha256, vec.frameSha256, `${vec.id}: binary frameSha256`);
    assert.equal(json.frameSha256, vec.frameSha256, `${vec.id}: json frameSha256`);
    assert.equal(bin.projectionHex, vec.projectionHex, `${vec.id}: binary projectionHex`);
    assert.equal(json.projectionHex, vec.projectionHex, `${vec.id}: json projectionHex`);
    assert.equal(bin.projectionSha256, vec.projectionSha256, `${vec.id}: projectionSha256`);
    assert.equal(bin.namespaceHex, vec.namespaceHex, `${vec.id}: namespaceHex`);
    assert.equal(json.namespaceHex, vec.namespaceHex, `${vec.id}: json namespaceHex`);
    if (checkBuf) {
      const encoded = bufConvert("json", "binpb", JSON.stringify(vec.protoJson));
      assert.equal(encoded.toString("hex"), bin.rawPayloadHex, `${vec.id}: buf convert json->binpb mismatch`);
      const decoded = bufConvert("binpb", "json", Buffer.from(bin.rawPayloadHex, "hex"));
      assert.deepEqual(JSON.parse(decoded.toString("utf8")), vec.protoJson, `${vec.id}: buf convert binpb->json mismatch`);
    }
    computed.set(vec.id, bin);
  }
  return computed;
}

function mergeScenario(defaults, raw) {
  const base = defaults.state, over = raw.state ?? {};
  const state = {
    ...base, ...over,
    expectedSequence: { ...base.expectedSequence, ...(over.expectedSequence ?? {}) },
    receipts: { ...base.receipts, ...(over.receipts ?? {}) },
  };
  return { ...raw, state };
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, options = {}) {
  const guards = new Set(enabledGuards);
  const schemaRoot = options.schemaRoot ?? protoRoot;
  const checkBuf = options.checkBufConvert ?? (schemaRoot === protoRoot && guards.has("schemaContract"));
  checkSchemaContracts(fixtures.manifest, (ok, msg) => assert.ok(ok, msg), guards, schemaRoot, fixtures.dir ?? FIXTURE_DIR);
  const computed = checkPositiveFrames(fixtures.wire, guards, checkBuf);
  for (const pair of fixtures.wire.comparisonPairs) {
    assert.equal(computed.get(pair.left).namespaceHex === computed.get(pair.right).namespaceHex, pair.sameNamespace, `${pair.id}: namespace`);
    assert.equal(computed.get(pair.left).projectionHex === computed.get(pair.right).projectionHex, pair.sameProjection, `${pair.id}: projection`);
  }
  for (const neg of fixtures.wire.negativeWireCases) {
    const payload = materializePayload(neg);
    expectWireError(() => validateControlFrame({ transport: neg.transport, payload, guards }), neg.expect, neg.id);
  }
  for (const rawItem of fixtures.scenarios.scenarios) {
    const item = mergeScenario(fixtures.scenarios.defaults, rawItem);
    const result = evaluateScenario(item, guards);
    for (const [k, v] of Object.entries(item.expect)) assert.deepEqual(result[k], v, `${item.id}: ${k}`);
  }
  return {
    positiveFrames: fixtures.wire.positiveFrames.length,
    comparisonPairs: fixtures.wire.comparisonPairs.length,
    negativeWireCases: fixtures.wire.negativeWireCases.length,
    scenarios: fixtures.scenarios.scenarios.length,
    guards: ALL_GUARDS.length,
  };
}
