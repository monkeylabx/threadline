import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { validateWireMessage } from "./validate.mjs";
import { loadFixtures, verify } from "./verify.mjs";

const fixtures = loadFixtures();
const withoutGuard = (disabled) => ALL_GUARDS.filter((id) => id !== disabled);

const SCHEMA_MUTATIONS = [
  ["LocalCallerReferenceService adds 3rd RPC", "threadline/identity/v1/local_caller_reference.proto", "rpc CheckLocalCallerReference(CheckLocalCallerReferenceRequest) returns (CheckLocalCallerReferenceResponse);", "rpc CheckLocalCallerReference(CheckLocalCallerReferenceRequest) returns (CheckLocalCallerReferenceResponse);\n  rpc Extra(CheckLocalCallerReferenceRequest) returns (CheckLocalCallerReferenceResponse);", /LocalCallerReferenceService must stay frozen at 2 RPCs/u],
  ["IssueRequest leaks session_token", "threadline/identity/v1/local_caller_reference.proto", "string expected_session_id = 7;", "string expected_session_id = 7;\n  string session_token = 9;", /must not contain forbidden token session_token/u],
  ["IssueRequest leaks private_key", "threadline/identity/v1/local_caller_reference.proto", "string expected_session_id = 7;", "string expected_session_id = 7;\n  bytes private_key = 9;", /must not contain forbidden token private_key/u],
  ["CheckResponse leaks run_id", "threadline/identity/v1/local_caller_reference.proto", "google.protobuf.Timestamp checked_at = 8;", "google.protobuf.Timestamp checked_at = 8;\n  string run_id = 9;", /must not contain forbidden token run_id/u],
  ["CheckResponse leaks can_observe", "threadline/identity/v1/local_caller_reference.proto", "google.protobuf.Timestamp checked_at = 8;", "google.protobuf.Timestamp checked_at = 8;\n  bool can_observe = 9;", /must not contain forbidden token can_observe/u],
  ["Canonical projection comment removed", "threadline/identity/v1/local_caller_reference.proto", "threadline.local-caller-ref-issue/1\\0", "threadline.legacy/0", /must document threadline\.local-caller-ref-issue\/1\\0/u],
  ["LocalCallerLinkage renames purpose", "threadline/identity/v1/local_caller_reference.proto", "string purpose = 9;", "string scope_kind = 9;", /LocalCallerLinkage missing string purpose = 9/u],
  ["IdentityService adds 5th RPC", "threadline/identity/v1/identity_service.proto", "rpc ListAgents(ListAgentsRequest) returns (ListAgentsResponse);", "rpc ListAgents(ListAgentsRequest) returns (ListAgentsResponse);\n  rpc Extra(ListAgentsRequest) returns (ListAgentsResponse);", /IdentityService must stay frozen at 4 RPCs/u],
  ["DeviceService adds 7th RPC", "threadline/identity/v1/identity_service.proto", "rpc RevokeSession(RevokeSessionRequest) returns (RevokeSessionResponse);", "rpc RevokeSession(RevokeSessionRequest) returns (RevokeSessionResponse);\n  rpc Extra(RevokeSessionRequest) returns (RevokeSessionResponse);", /DeviceService must stay frozen at 6 RPCs/u],
  ["LocalAgentService adds 4th RPC", "threadline/local_agent/v1/agent_service.proto", "rpc RequestRunStop(RequestRunStopRequest) returns (RequestRunStopResponse);", "rpc RequestRunStop(RequestRunStopRequest) returns (RequestRunStopResponse);\n  rpc Extra(RequestRunStopRequest) returns (RequestRunStopResponse);", /LocalAgentService must stay frozen at 3 RPCs/u],
  ["RuntimeGatewayService adds 14th RPC", "threadline/runtime/v1/runtime_service.proto", "rpc CompleteRun(CompleteRunRequest) returns (CompleteRunResponse);", "rpc CompleteRun(CompleteRunRequest) returns (CompleteRunResponse);\n  rpc Extra(CompleteRunRequest) returns (CompleteRunResponse);", /RuntimeGatewayService must stay frozen at 13 RPCs/u],
  ["CapabilityGrant adds tag 20", "threadline/capability/v1/capability.proto", "uint32 signed_projection_version = 19;\n}", "uint32 signed_projection_version = 19;\n  string extra = 20;\n}", /CapabilityGrant must stay frozen at tags 1,2,3/u],
  ["EncryptedField adds tag 6", "threadline/type/v1/common.proto", "uint32 envelope_version = 5;\n}", "uint32 envelope_version = 5;\n  string extra = 6;\n}", /EncryptedField must stay frozen at tags 1,2,3,4,5/u],
];

test("Local caller reference wire fixtures, buf convert parity, and schema contracts pass", () => {
  const result = verify(fixtures);
  assert.equal(result.positiveFrames, 16);
  assert.equal(result.comparisonPairs, 9);
  assert.equal(result.negativeWireCases, 70);
  assert.equal(result.scenarios, 56);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of withoutGuard("schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => {
    assert.throws(() => verify(fixtures, withoutGuard(guard), { checkBufConvert: false }), { name: "AssertionError" });
  });
}

test("wire frame size exact boundary accepts 16384 and rejects 16385", () => {
  const guards = new Set(ALL_GUARDS);
  const base = JSON.stringify(fixtures.wire.positiveFrames[13].protoJson);
  const exact = `${base.slice(0, -1)}${" ".repeat(16384 - Buffer.byteLength(base, "utf8"))}}`;
  assert.equal(Buffer.byteLength(exact, "utf8"), 16384);
  assert.equal(validateWireMessage({ type: "CheckLocalCallerReferenceRequest", transport: "protojson", payload: exact, guards }).frameSha256, fixtures.wire.positiveFrames[13].frameSha256);
  const over = `${base.slice(0, -1)}${" ".repeat(16385 - Buffer.byteLength(base, "utf8"))}}`;
  assert.throws(() => validateWireMessage({ type: "CheckLocalCallerReferenceRequest", transport: "protojson", payload: over, guards }), (e) => e.status === "RESOURCE_EXHAUSTED" && e.code === "PAYLOAD_TOO_LARGE");
});

test("manifest digest tampering fails schemaContract", () => {
  const badWire = { ...fixtures, manifest: { ...fixtures.manifest, wireVectorsSha256: "0".repeat(64) } };
  assert.throws(() => verify(badWire, ALL_GUARDS, { checkBufConvert: false }), /wire-vectors\.json SHA-256 differs from manifest/u);
  const badScen = { ...fixtures, manifest: { ...fixtures.manifest, scenariosSha256: "0".repeat(64) } };
  assert.throws(() => verify(badScen, ALL_GUARDS, { checkBufConvert: false }), /scenarios\.json SHA-256 differs from manifest/u);
});

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-local-caller-ref-"));
    try {
      cpSync(join(protoRoot, "threadline"), join(tempProto, "threadline"), { recursive: true });
      const target = join(tempProto, rel);
      writeFileSync(target, readFileSync(target, "utf8").replaceAll(from, to));
      assert.throws(() => verify(fixtures, ALL_GUARDS, { schemaRoot: tempProto, checkBufConvert: false }), pattern);
    } finally {
      rmSync(tempProto, { recursive: true, force: true });
    }
  });
}
