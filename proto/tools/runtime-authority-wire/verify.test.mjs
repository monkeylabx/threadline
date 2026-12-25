import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS, FIXTURE_DIR } from "./constants.mjs";
import { verifyRuntimePrincipal } from "./policy-admission.mjs";
import { verifyCleanupPrincipal } from "./policy-cleanup.mjs";
import { loadFixtures, verify } from "./verify.mjs";

const fixtures = loadFixtures();
const withoutGuard = (disabled) => ALL_GUARDS.filter((id) => id !== disabled);

const SCHEMA_MUTATIONS = [
  ["CapabilityGrant tag 20", "threadline/capability/v1/capability.proto", "  uint32 signed_projection_version = 19;\n}", "  uint32 signed_projection_version = 19;\n  string extra = 20;\n}", /CapabilityGrant tags must stay frozen/u],
  ["WorkspaceLease tag 9", "threadline/capability/v1/capability.proto", "  google.protobuf.Timestamp expires_at = 8;\n}", "  google.protobuf.Timestamp expires_at = 8;\n  string extra = 9;\n}", /WorkspaceLease tags must stay frozen/u],
  ["EncryptedField tag 6", "threadline/type/v1/common.proto", "  uint32 envelope_version = 5;\n}", "  uint32 envelope_version = 5;\n  string extra = 6;\n}", /EncryptedField tags must stay frozen/u],
  ["RuntimeGatewayService drops AdmitAction", "threadline/runtime/v1/runtime_service.proto", "rpc AdmitAction(AdmitActionRequest) returns (AdmitActionResponse);", "rpc LegacyAction(AdmitActionRequest) returns (AdmitActionResponse);", /RuntimeGatewayService missing rpc AdmitAction/u],
  ["runtime_authority embeds WorkspaceLease", "threadline/runtime/v1/runtime_authority.proto", "  string run_id = 4;", "  string run_id = 4;\n  threadline.capability.v1.WorkspaceLease wl = 99;", /must not embed WorkspaceLease/u],
  ["runtime_authority embeds CapabilityGrant", "threadline/runtime/v1/runtime_authority.proto", "  string capability_grant_id = 1;", "  string capability_grant_id = 1;\n  bytes CapabilityGrant = 99;", /must not embed CapabilityGrant/u],
  ["ReportCleanupRequest adds caller sealed bool", "threadline/runtime/v1/runtime_authority.proto", "  threadline.task.v1.RunCleanupEvidence cleanup_evidence = 14;", "  threadline.task.v1.RunCleanupEvidence cleanup_evidence = 14;\n  bool sealed = 99;", /must not declare field sealed/u],
  ["ModelRouteReference leaks route_grant_id", "threadline/runtime/v1/runtime_authority.proto", "  string data_policy = 6;", "  string data_policy = 6;\n  string route_grant_id = 99;", /must not declare field route_grant_id/u],
  ["runtime_authority embeds ModelRoute", "threadline/runtime/v1/runtime_authority.proto", "  ModelRouteReference model_route = 22;", "  ModelRouteReference model_route = 22;\n  ModelRoute raw_route = 99;", /must not embed ModelRoute/u],
];

test("Runtime authority wire, action-binding, and scenarios pass", () => {
  assert.deepEqual(verify(fixtures), { actionBindingCases: 40, positiveFrames: 27, comparisonPairs: 7, negativeWireCases: 44, scenarios: 60, guards: ALL_GUARDS.length });
});

for (const guard of withoutGuard("schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => assert.throws(() => verify(fixtures, withoutGuard(guard)), { name: "AssertionError" }));
}

test("null Runtime and Cleanup principals fail closed with UNAUTHENTICATED", () => {
  const g = new Set(ALL_GUARDS);
  assert.throws(() => verifyRuntimePrincipal(null, { runtimeId: "rt-1", deviceId: "d-1", runtimeGeneration: 1n }, g), { status: "UNAUTHENTICATED", code: null });
  assert.throws(() => verifyCleanupPrincipal(null, { reconciliation_assignment_id: "a-1", reconciliation_assignment_revision: 1n }, "2030-01-01T00:00:00Z", g), { status: "UNAUTHENTICATED", code: null });
});

test("tampered fixture digest fails schemaContract", () => {
  const tmpFix = mkdtempSync(join(tmpdir(), "threadline-rt-auth-fix-"));
  try { cpSync(FIXTURE_DIR, tmpFix, { recursive: true }); writeFileSync(join(tmpFix, "scenarios.json"), `${readFileSync(join(tmpFix, "scenarios.json"), "utf8")} `); assert.throws(() => verify(fixtures, ALL_GUARDS, protoRoot, tmpFix), /fixture digest mismatch/u); }
  finally { rmSync(tmpFix, { recursive: true, force: true }); }
});

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tmpProto = mkdtempSync(join(tmpdir(), "threadline-rt-auth-schema-"));
    try { cpSync(join(protoRoot, "threadline"), join(tmpProto, "threadline"), { recursive: true }); const target = join(tmpProto, rel); writeFileSync(target, readFileSync(target, "utf8").replaceAll(from, to)); assert.throws(() => verify(fixtures, ALL_GUARDS, tmpProto), pattern); }
    finally { rmSync(tmpProto, { recursive: true, force: true }); }
  });
}
