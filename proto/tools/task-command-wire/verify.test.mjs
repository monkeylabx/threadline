import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { loadFixtures, verify } from "./verify.mjs";

const fixtures = loadFixtures();

const SCHEMA_MUTATIONS = [
  ["CapabilityGrant tag 20", "threadline/capability/v1/capability.proto", "  uint32 signed_projection_version = 19;\n}", "  uint32 signed_projection_version = 19;\n  string unsigned_claim = 20;\n}", /CapabilityGrant signed projection must stay frozen at tags 1\.\.19/u],
  ["WorkspaceLease tag 9", "threadline/capability/v1/capability.proto", "  google.protobuf.Timestamp expires_at = 8;\n}", "  google.protobuf.Timestamp expires_at = 8;\n  uint64 owner_generation = 9;\n}", /WorkspaceLease must stay frozen at tags 1\.\.8/u],
  ["CreateTaskRequest operation_id", "threadline/task/v1/task_service.proto", "string operation_id = 14;", "string wrong_id = 14;", /CreateTaskRequest missing string operation_id = 14/u],
  ["CompleteRunRequest cleanup_evidence", "threadline/runtime/v1/runtime_service.proto", "threadline.task.v1.RunCleanupEvidence cleanup_evidence = 9;", "string raw_cleanup_flag = 9;", /CompleteRunRequest missing threadline\.task\.v1\.RunCleanupEvidence cleanup_evidence = 9/u],
  ["CancelRun never-admitted note", "threadline/task/v1/task_service.proto", "CANCELLATION_DISPOSITION_CONFIRMED_NEVER_ADMITTED", "NEVER_DOCUMENTED", /must document never-admitted queued cancellation exception/u],
  ["DecideApprovalResponse non-replay note", "threadline/task/v1/task_service.proto", "own_receipt_read", "replayed_always", /must document DecideApproval duplicate receipt non-replay/u],
  ["CompleteRun legacy idempotency note", "threadline/runtime/v1/runtime_service.proto", "Reports terminal Run state with exact", "Idempotent by `run_id` and state, exact", /must not retain legacy run_id\+state CompleteRun idempotency claim/u],
  ["Run leaks #360/#361 control_revision", "threadline/task/v1/run.proto", "  RunSafetyBarrier safety_barrier = 22;\n}", "  RunSafetyBarrier safety_barrier = 22;\n  uint64 control_revision = 23;\n}", /Run must not leak #360\/#361 control_revision into #355/u],
];

test("Task command wire fixtures, canonical projections, and schema contracts pass", () => {
  const result = verify(fixtures);
  assert.equal(result.positiveVectors, 38);
  assert.equal(result.comparisonPairs, 21);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of ALL_GUARDS.filter((id) => id !== "schemaContract")) {
  test(`disabling guard ${guard} is detected`, () => {
    assert.throws(() => verify(fixtures, ALL_GUARDS.filter((id) => id !== guard)), { name: "AssertionError" });
  });
}

for (const [label, rel, from, to, pattern] of SCHEMA_MUTATIONS) {
  test(`schema mutation fails schemaContract: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-task-cmd-schema-"));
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
