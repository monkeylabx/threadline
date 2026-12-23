import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { verifyRuntimePrincipal } from "./stream-policy.mjs";
import { loadFixtures, verify } from "./verify.mjs";

const fixtures = loadFixtures();

function withoutGuard(disabled) {
  const active = [];
  for (const id of ALL_GUARDS) {
    if (id !== disabled) active.push(id);
  }
  return active;
}

const SCHEMA_MUTATIONS = [
  ["ReceiveDispatchRequest tag 3", "threadline/runtime/v1/runtime_service.proto", "  repeated string known_dispatch_ids = 2;\n}", "  repeated string known_dispatch_ids = 2;\n  uint64 checkpoint = 3;\n}", /ReceiveDispatchRequest must stay frozen at tags 1,2/u],
  ["Dual-consumer prohibition comment removed", "threadline/runtime/v1/runtime_service.proto", "prohibited and rejected", "allowed concurrently", /must document ReceiveDispatch compatibility and dual-consumer prohibition/u],
  ["RuntimeGatewayService drops ReceiveControl", "threadline/runtime/v1/runtime_service.proto", "rpc ReceiveControl(ReceiveControlRequest) returns (stream ReceiveControlResponse);", "rpc LegacyControl(ReceiveControlRequest) returns (stream ReceiveControlResponse);", /RuntimeGatewayService missing rpc ReceiveControl/u],
  ["ControlEnvelope leaks C3/C4 CapabilityGrant", "threadline/runtime/v1/runtime_control.proto", "  string device_id = 10;", "  string device_id = 10;\n  bytes CapabilityGrant = 99;", /must not embed C3\/C4 or #361 type CapabilityGrant/u],
  ["runtime_control.proto leaks #361 AdmitRun", "threadline/runtime/v1/runtime_control.proto", "message ControlCheckpoint {", "message AdmitRun {}\nmessage ControlCheckpoint {", /must not embed C3\/C4 or #361 type AdmitRun/u],
  ["ControlEnvelope drops control_revision", "threadline/runtime/v1/runtime_control.proto", "uint64 control_revision = 13;", "uint64 wrong_revision = 13;", /ControlEnvelope missing uint64 control_revision = 13/u],
  ["CapabilityGrant tag 20", "threadline/capability/v1/capability.proto", "  uint32 signed_projection_version = 19;\n}", "  uint32 signed_projection_version = 19;\n  string extra = 20;\n}", /CapabilityGrant signed projection must stay frozen at tags 1\.\.19/u],
];

test("Runtime control wire fixtures, binary/ProtoJSON parity, and schema contracts pass", () => {
  const result = verify(fixtures);
  assert.equal(result.positiveFrames, 27);
  assert.equal(result.ackPairs, 6);
  assert.equal(result.negativeWireCases, 38);
  assert.equal(result.scenarios, 51);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of withoutGuard("schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => {
    assert.throws(() => verify(fixtures, withoutGuard(guard)), { name: "AssertionError" });
  });
}

test("missing runtime principal context fails closed with UNAUTHENTICATED", () => {
  assert.throws(
    () => verifyRuntimePrincipal(null, { runtimeId: "rt-1", deviceId: "dev-1" }, null, new Set(ALL_GUARDS)),
    (err) => err.status === "UNAUTHENTICATED" && (err.code ?? null) === null,
  );
});

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-rt-ctrl-schema-"));
    try {
      cpSync(join(protoRoot, "threadline"), join(tempProto, "threadline"), { recursive: true });
      const target = join(tempProto, rel);
      writeFileSync(target, readFileSync(target, "utf8").replaceAll(from, to));
      assert.throws(() => verify(fixtures, ALL_GUARDS, tempProto), pattern);
    } finally {
      rmSync(tempProto, { recursive: true, force: true });
    }
  });
}
