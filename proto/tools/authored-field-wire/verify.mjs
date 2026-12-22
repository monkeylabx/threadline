import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS, PROFILE_ID } from "./constants.mjs";
import { assertWrapperBound } from "./errors.mjs";
import { validateJsonWrapper, validateOuterJson } from "./json-codec.mjs";
import { projectSubprojection, validateOffers, validatePairing, validateRollingPeer } from "./policy.mjs";
import { checkSchemaContracts } from "./schema-check.mjs";
import { encodeWrapper, validateBinaryWrapper } from "./wire-codec.mjs";

const fixtureDir = join(repositoryRoot, "test", "fixtures", "proto", "slice-a-authored-fields");
const baseCtx = { policyMode: "dev-authored", deploymentClass: "dedicated-dev", devEnabled: true };

export function loadFixtures() {
  return {
    encoding: JSON.parse(readFileSync(join(fixtureDir, "encoding-vectors.json"), "utf8")),
    wire: JSON.parse(readFileSync(join(fixtureDir, "wire-vectors.json"), "utf8")),
  };
}

function expectOutcome(fn, expected, label) {
  if (expected.status === "OK") return fn();
  let caught = null;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught, `${label}: expected failure ${expected.status}/${expected.code ?? ""}`);
  assert.equal(caught.status, expected.status, `${label}: status mismatch`);
  assert.equal(caught.code ?? null, expected.code ?? null, `${label}: code mismatch`);
  return null;
}

function buildBinaryInput(item) {
  if (item.hex !== undefined) return Buffer.from(item.hex, "hex");
  if (item.buildWrapper) {
    const w = item.buildWrapper;
    const fill = Buffer.from(w.repeatHex ?? "61", "hex");
    return encodeWrapper({
      profileId: w.profileId,
      formatVersion: w.formatVersion,
      kind: w.kind,
      opaquePayload: w.count === 0 ? Buffer.alloc(0) : Buffer.alloc(w.count, fill),
    });
  }
  return Buffer.alloc(item.rawBytes, 0x0a);
}

function buildJsonInput(item) {
  if (item.json !== undefined) return Buffer.from(item.json, "utf8");
  const base = `{"profile_id":"${PROFILE_ID}","format_version":1,"kind":2,"opaque_payload":"Z28="`;
  return Buffer.from(`${base}${" ".repeat(item.totalBytes - Buffer.byteLength(base, "utf8") - 1)}}`, "utf8");
}

function checkEncodingVectors(encoding, guards) {
  for (const vec of encoding.vectors) {
    if (!vec.present) {
      assert.equal(projectSubprojection(vec.slot, false, null).toString("hex"), vec.projectionHex, vec.id);
      continue;
    }
    const raw = encodeWrapper({ profileId: encoding.profileId, formatVersion: encoding.authoredFormatVersion, kind: vec.slot, opaquePayload: Buffer.from(vec.payloadHex, "hex") });
    const parsed = validateBinaryWrapper(raw, { ...baseCtx, slot: vec.slot }, guards);
    assert.equal(projectSubprojection(vec.slot, true, parsed).toString("hex"), vec.projectionHex, vec.id);
    const jsonBytes = Buffer.from(JSON.stringify({ profile_id: encoding.profileId, format_version: encoding.authoredFormatVersion, kind: vec.slot, opaque_payload: vec.payloadBase64 }), "utf8");
    const jsonParsed = validateJsonWrapper(jsonBytes, { ...baseCtx, slot: vec.slot }, guards);
    assert.equal(projectSubprojection(vec.slot, true, jsonParsed).toString("hex"), vec.projectionHex, `${vec.id}:json`);
  }
}

function checkTransportCases(wire, guards) {
  for (const item of wire.binaryCases) {
    const ctx = { ...baseCtx, ...(item.ctx ?? {}), slot: item.slot };
    const bytes = buildBinaryInput(item);
    const run = () => (item.boundOnly ? assertWrapperBound(bytes.length, "binary", guards) : validateBinaryWrapper(bytes, ctx, guards));
    const result = expectOutcome(run, item.expect, item.id);
    if (item.expect.projectionHex) assert.equal(projectSubprojection(item.slot, true, result).toString("hex"), item.expect.projectionHex, item.id);
  }
  for (const item of wire.jsonCases) {
    const ctx = { ...baseCtx, ...(item.ctx ?? {}), slot: item.slot };
    const bytes = buildJsonInput(item);
    const run = () => (item.boundOnly ? assertWrapperBound(bytes.length, "protojson", guards) : item.outer ? validateOuterJson(bytes, guards) : validateJsonWrapper(bytes, ctx, guards));
    const result = expectOutcome(run, item.expect, item.id);
    if (item.expect.payloadHex) assert.equal(result.opaquePayload.toString("hex"), item.expect.payloadHex, item.id);
    if (item.expect.canonicalBase64) assert.equal(result.opaquePayload.toString("base64"), item.expect.canonicalBase64, `${item.id}:canonical`);
  }
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, schemaRoot) {
  const guards = new Set(enabledGuards);
  checkSchemaContracts((ok, msg) => assert.ok(ok, msg), guards, schemaRoot);
  checkEncodingVectors(fixtures.encoding, guards);
  checkTransportCases(fixtures.wire, guards);
  for (const item of fixtures.wire.pairingCases) expectOutcome(() => validatePairing(item, guards), item.expect, item.id);
  for (const item of fixtures.wire.offerCases) expectOutcome(() => validateOffers(item.offers, item.policy, guards), item.expect, item.id);
  for (const item of fixtures.wire.rollingCases) expectOutcome(() => validateRollingPeer(item.peer, guards), item.expect, item.id);
  return {
    encodingVectors: fixtures.encoding.vectors.length,
    binaryCases: fixtures.wire.binaryCases.length,
    jsonCases: fixtures.wire.jsonCases.length,
    policyCases: fixtures.wire.pairingCases.length + fixtures.wire.offerCases.length + fixtures.wire.rollingCases.length,
    guards: ALL_GUARDS.length,
  };
}
