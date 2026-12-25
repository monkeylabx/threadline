import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { encStr, u32be, u64be } from "../task-command-wire/encoding.mjs";
import { ACTION_COMMITMENT_BYTES, CLEANUP_NS_DOMAIN, CMD_DOMAIN, ENUMS, FRAME_DOMAIN, MAX_ID_BYTES, RPCS, RUNTIME_NS_DOMAIN, SCOPE_FIELDS } from "./constants.mjs";
import { checkEnum, checkInt64, checkText, encodeCanonicalMessage } from "./primitives.mjs";
import { checkLeaseInvariants, checkReconRefInvariants, checkSnapshotInvariants } from "./validate-snapshot.mjs";
import { decodeWireFrame } from "./wire-json.mjs";

const SKIP_OP = new Set(["operation_id"]), SKIP_CLEANUP = new Set(["operation_id", "reconciliation_assignment_revision"]);
const MUTATING_RPC = { AdmitRunRequest: [RPCS.AdmitRun, SKIP_OP], AdmitActionRequest: [RPCS.AdmitAction, SKIP_OP], ReportCleanupRequest: [RPCS.ReportCleanup, SKIP_CLEANUP] };

function sha256Hex(buf) { return createHash("sha256").update(buf).digest("hex"); }

function encodeNsEntry(k, v, n, iso, g) {
  if (k === "s") return encStr(iso ? checkText(v, MAX_ID_BYTES, false, n, g) : "flat");
  if (k === "u") return u64be(iso ? checkInt64(BigInt(v), 1n, n, g) : 1n);
  return u32be(iso ? checkEnum(v, { name: n, table: ENUMS.ACTOR_TYPES }, g) : 1);
}

export function encodeAuthorityNamespace(rpc, opId, p, g) {
  if (!p) return null;
  const iso = g.has("cleanupAndReceiptPolicy"), isCleanup = rpc === RPCS.ReportCleanup;
  const entries = isCleanup
    ? [["s", p.tenantId, "tenant_id"], ["s", p.reconciliationAssignmentId, "assignment_id"], ["s", p.deviceId, "device_id"], ["s", p.runtimeId, "runtime_id"], ["u", p.runtimeGeneration, "runtime_generation"], ["s", p.boundRunId, "bound_run_id"], ["u", p.boundOwnerGeneration, "bound_owner_generation"], ["s", p.workerIncarnationId, "worker_incarnation_id"]]
    : [["s", p.tenantId, "tenant_id"], ["e", p.operatorActorType ?? 1, "operator_actor_type"], ["s", p.operatorId, "operator_id"], ["s", p.deviceId, "device_id"], ["s", p.runtimeId, "runtime_id"], ["u", p.runtimeGeneration, "runtime_generation"], ["s", p.boundRunId, "bound_run_id"], ["u", p.boundOwnerGeneration, "bound_owner_generation"]];
  const parts = [isCleanup ? CLEANUP_NS_DOMAIN : RUNTIME_NS_DOMAIN];
  for (const [k, v, n] of entries) parts.push(encodeNsEntry(k, v, n, iso, g));
  return Buffer.concat([...parts, encStr(rpc), encStr(opId)]);
}

function checkAdmitActionWire(r, g) {
  const a = r.action_binding.action;
  const isNoop = [a.adapter_id === "noop", a.adapter_version === 1n, a.argument_encoding === "empty"].every(Boolean);
  if (g.has("profileAndSliceAMode") && !isNoop) fail("UNIMPLEMENTED", null, "Slice A supports noop/1 with empty arguments only");
  if (g.has("actionBindingGrammar") && r.action_binding.commitment.length !== ACTION_COMMITMENT_BYTES) fail("INVALID_ARGUMENT", null, "commitment must be 32 bytes");
  if (r.requested_capabilities.length === 0 || r.requested_scope.tool_ids.length === 0) fail("INVALID_ARGUMENT", null, "AdmitAction requires capabilities and tool_ids");
  const hasOther = SCOPE_FIELDS.some((f) => f !== "tool_ids" && r.requested_scope[f].length > 0);
  if (g.has("profileAndSliceAMode") && hasOther) fail("UNIMPLEMENTED", null, "Slice A noop/1 forbids non-tool_ids scope");
}

function checkCleanupRespWire(r, g) {
  if (!g.has("snapshotAndAssignmentBounds")) return;
  const cancelOk = [r.committed_terminal_state === 7, r.cancellation_disposition === 2, r.safety_barrier_id === "", r.safety_barrier_state === 0].every(Boolean);
  const failOk = [r.committed_terminal_state === 6, r.cancellation_disposition === 0 || r.cancellation_disposition === 4, r.safety_barrier_id !== "", r.safety_barrier_state === 1].every(Boolean);
  if (!cancelOk && !failOk) fail("INVALID_ARGUMENT", null, "invalid ReportCleanupResponse state or barrier");
}

function checkAdmitRunRespWire(r, g) {
  checkLeaseInvariants(r.execution_lease, null, g);
  checkReconRefInvariants(r.reconciliation_assignment, r.execution_lease, g);
  if (g.has("snapshotAndAssignmentBounds") && r.execution_lease.run_id !== r.run_id) fail("INVALID_ARGUMENT", null, "lease run_id mismatch");
}

function checkOtherWire(type, r, g) {
  if (!g.has("snapshotAndAssignmentBounds")) return;
  if (type === "AdmitActionResponse" && r.disposition !== (r.receipt_replayed ? 2 : 1)) fail("INVALID_ARGUMENT", null, "disposition/receipt_replayed mismatch");
  const badCleanup = r.cancellation_intent_id === "" && r.safety_barrier_id === "";
  if (type === "ReportCleanupRequest" && (badCleanup || r.cleanup_evidence.worker_incarnation_id !== r.worker_incarnation_id)) fail("INVALID_ARGUMENT", null, "ReportCleanup requires target and matching worker");
}

const CHECKS = {
  RunAuthoritySnapshot: checkSnapshotInvariants, ReadRunAuthorityResponse: (r, g) => checkSnapshotInvariants(r.snapshot, g),
  AdmitRunResponse: checkAdmitRunRespWire, AdmitActionRequest: checkAdmitActionWire, ReportCleanupResponse: checkCleanupRespWire,
};

export function validateWireFrame({ type, transport, payload, principal = null, guards }) {
  const parsed = decodeWireFrame(type, transport, payload, guards);
  const fullBody = encodeCanonicalMessage(type, parsed, guards);
  if (CHECKS[type]) CHECKS[type](parsed, guards); else checkOtherWire(type, parsed, guards);
  const mut = MUTATING_RPC[type];
  if (!mut) return { parsed, frameSha256: sha256Hex(Buffer.concat([FRAME_DOMAIN, encStr(type), fullBody])) };
  const [rpc, skip] = mut;
  const proj = Buffer.concat([CMD_DOMAIN, encStr(rpc), encStr(parsed.operation_id), encodeCanonicalMessage(type, parsed, guards, skip)]);
  const ns = encodeAuthorityNamespace(rpc, parsed.operation_id, principal, guards);
  return { parsed, frameSha256: sha256Hex(Buffer.concat([FRAME_DOMAIN, encStr(type), fullBody])), projectionHex: proj.toString("hex"), projectionSha256: sha256Hex(proj), namespaceHex: ns ? ns.toString("hex") : null };
}
