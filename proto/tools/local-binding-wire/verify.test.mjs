import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { loadFixtures, verify } from "./verify.mjs";
import { unframeU32be } from "./wire-binary.mjs";

const fixtures = loadFixtures();

function withoutGuard(disabled) {
  return ALL_GUARDS.filter((id) => id !== disabled);
}

const SCHEMA_MUTATIONS = [
  ["bootstrap_control adds service", "threadline/local_security/v1/bootstrap_control.proto", "message PublicKeyPin {", "service ForbiddenService {}\nmessage PublicKeyPin {", /must not declare any service/u],
  ["PublicKeyPin leaks private_key", "threadline/local_security/v1/bootstrap_control.proto", "bytes leaf_certificate_der = 3;", "bytes leaf_certificate_der = 3;\n  bytes private_key = 4;", /must not contain forbidden token private_key/u],
  ["LocalTransportKind adds TCP", "threadline/local_security/v1/bootstrap_control.proto", "LOCAL_TRANSPORT_KIND_WINDOWS_NAMED_PIPE = 2;", "LOCAL_TRANSPORT_KIND_WINDOWS_NAMED_PIPE = 2;\n  LOCAL_TRANSPORT_KIND_TCP = 3;", /must not contain forbidden token LOCAL_TRANSPORT_KIND_TCP/u],
  ["Canonical projection comment removed", "threadline/local_security/v1/bootstrap_control.proto", "threadline.local-binding-control/1\\0", "threadline.legacy/0", /must document threadline\.local-binding-control\/1\\0/u],
  ["BootstrapControlFrame renames kind", "threadline/local_security/v1/bootstrap_control.proto", "BootstrapRecordKind kind = 7;", "BootstrapRecordKind record_type = 7;", /BootstrapControlFrame missing BootstrapRecordKind kind = 7/u],
  ["LocalAgentService adds 4th RPC", "threadline/local_agent/v1/agent_service.proto", "rpc RequestRunStop(RequestRunStopRequest) returns (RequestRunStopResponse);", "rpc RequestRunStop(RequestRunStopRequest) returns (RequestRunStopResponse);\n  rpc Extra(RequestRunStopRequest) returns (RequestRunStopResponse);", /LocalAgentService must stay frozen at exactly 3 RPCs/u],
  ["CapabilityGrant adds tag 20", "threadline/capability/v1/capability.proto", "uint32 signed_projection_version = 19;\n}", "uint32 signed_projection_version = 19;\n  string extra = 20;\n}", /CapabilityGrant must stay frozen at tags 1\.\.19/u],
];

test("Local binding wire fixtures, buf convert parity, and schema contracts pass", () => {
  const result = verify(fixtures);
  assert.equal(result.positiveFrames, 15);
  assert.equal(result.comparisonPairs, 5);
  assert.equal(result.negativeWireCases, 73);
  assert.equal(result.scenarios, 29);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of withoutGuard("schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => {
    assert.throws(() => verify(fixtures, withoutGuard(guard), { checkBufConvert: false }), { name: "AssertionError" });
  });
}

test("u32be framing exact boundaries accept 16384 and reject 0 and 16385", () => {
  const guards = new Set(ALL_GUARDS);
  const exact = Buffer.concat([Buffer.from([0x00, 0x00, 0x40, 0x00]), Buffer.alloc(16384, 0x2a)]);
  assert.equal(unframeU32be(exact, guards).length, 16384);
  assert.throws(() => unframeU32be(Buffer.from([0, 0, 0, 0]), guards), (e) => e.status === "INVALID_ARGUMENT");
  const over = Buffer.concat([Buffer.from([0x00, 0x00, 0x40, 0x01]), Buffer.alloc(16385, 0x2a)]);
  assert.throws(() => unframeU32be(over, guards), (e) => e.status === "RESOURCE_EXHAUSTED" && e.code === "PAYLOAD_TOO_LARGE");
});

test("manifest digest tampering fails schemaContract", () => {
  const bad = { ...fixtures, manifest: { ...fixtures.manifest, wireVectorsSha256: "0".repeat(64) } };
  assert.throws(() => verify(bad, ALL_GUARDS, { checkBufConvert: false }), /wire-vectors\.json SHA-256 differs from manifest/u);
});

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-local-bind-schema-"));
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
