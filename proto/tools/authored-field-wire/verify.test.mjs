import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { loadFixtures, verify } from "./verify.mjs";
import { validateWrapperSemantics } from "./policy.mjs";

const fixtures = loadFixtures();

const SCHEMA_MUTATIONS = [
  ["UpdateTaskRequest dev sibling", "threadline/task/v1/task_service.proto", "  TaskState state = 5;\n}", "  TaskState state = 5;\n  threadline.type.v1.DevAuthoredField dev_title = 6;\n}", /UpdateTaskRequest must not gain dev siblings/u],
  ["EncryptedField tag 10", "threadline/type/v1/common.proto", "  uint32 envelope_version = 5;\n}", "  uint32 envelope_version = 5;\n  string extra = 10;\n}", /EncryptedField must stay frozen at tags 1\.\.5/u],
  ["Task legacy title moved into oneof", "threadline/task/v1/task.proto", "  threadline.type.v1.EncryptedField title = 6;", "  oneof legacy_title { threadline.type.v1.EncryptedField title = 6; }", /Task legacy field title = 6 must stay outside oneof/u],
  ["AuthoredProfileBinding drops principal_binding", "threadline/type/v1/authored_field.proto", "oneof principal_binding", "oneof other_binding", /missing oneof principal_binding/u],
  ["AuthoredProfileService drops RPC", "threadline/task/v1/authored_profile_service.proto", "rpc NegotiateAuthoredProfile(", "rpc OtherRpc(", /missing negotiation RPC/u],
  ["AuthoredProfileService drops binding header", "threadline/task/v1/authored_profile_service.proto", "x-threadline-authored-profile-binding", "x-other-header", /must freeze x-threadline-authored-profile-binding/u],
];

test("authored-field wire fixtures, subprojections, and schema contracts pass", () => {
  const result = verify(fixtures);
  assert.equal(result.encodingVectors, 10);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of ALL_GUARDS.filter((id) => id !== "schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => {
    assert.throws(() => verify(fixtures, ALL_GUARDS.filter((id) => id !== guard)), { name: "AssertionError" });
  });
}

test("missing policy context fails closed instead of defaulting to dev", () => {
  assert.throws(
    () => validateWrapperSemantics({ profileId: "tl-slice-a-dev-authored", formatVersion: 1, kind: 2, opaquePayload: Buffer.from("go") }, { slot: 2 }, new Set(ALL_GUARDS)),
    (err) => err.status === "FAILED_PRECONDITION" && err.code === "CRYPTO_PROFILE_UNSUPPORTED",
  );
});

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-authored-schema-"));
    try {
      cpSync(join(protoRoot, "threadline"), join(tempProto, "threadline"), { recursive: true });
      const target = join(tempProto, rel);
      writeFileSync(target, readFileSync(target, "utf8").replace(from, to));
      assert.throws(() => verify(fixtures, ALL_GUARDS, tempProto), pattern);
    } finally {
      rmSync(tempProto, { recursive: true, force: true });
    }
  });
}
