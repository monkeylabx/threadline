import { fail } from "../authored-field-wire/errors.mjs";
import { MAX_RECON_TTL_NS } from "./constants.mjs";

const tsDiffNs = (a, b) => (a.seconds - b.seconds) * 1_000_000_000n + BigInt(a.nanos - b.nanos);

export function checkLeaseInvariants(l, expect, guards) {
  if (!guards.has("snapshotAndAssignmentBounds")) return;
  if (l.agent.actor_type !== 2 || tsDiffNs(l.expires_at, l.issued_at) <= 0n) fail("INVALID_ARGUMENT", null, "invalid RunExecutionLease agent or expiry");
  if (!expect) return;
  const same = [l.run_id === expect.run_id, l.runtime_id === expect.runtime_id, l.runtime_generation === expect.runtime_generation, l.device_id === expect.device_id, l.owner_generation === expect.owner_generation, l.run_fence === expect.run_fence, l.agent.actor_id === expect.agent.actor_id].every(Boolean);
  if (!same) fail("INVALID_ARGUMENT", null, "execution_lease identity mismatch");
}

export function checkReconRefInvariants(ref, lease, guards) {
  if (!guards.has("snapshotAndAssignmentBounds")) return;
  const ttl = tsDiffNs(ref.expires_at, ref.issued_at);
  if (ttl <= 0n || ttl > MAX_RECON_TTL_NS) fail("INVALID_ARGUMENT", null, "reconciliation assignment TTL must be in (0, 1800s]");
  if (!lease) return;
  const same = [ref.run_id === lease.run_id, ref.runtime_id === lease.runtime_id, ref.runtime_generation === lease.runtime_generation, ref.device_id === lease.device_id, ref.owner_generation === lease.owner_generation, ref.run_fence === lease.run_fence].every(Boolean);
  if (!same) fail("INVALID_ARGUMENT", null, "reconciliation_assignment mismatches execution_lease");
}

function checkGrantAndApproval(gr, a) {
  if (gr && ![tsDiffNs(gr.expires_at, gr.issued_at) > 0n, (gr.state === 3) === Boolean(gr.revoked_at)].every(Boolean)) fail("INVALID_ARGUMENT", null, "inconsistent GrantAuthoritySummary");
  if (!a) return;
  const hasRev = a.decision_revision !== null, hasCons = a.consumption_id !== "", noCons = a.state === 1 || a.state === 3;
  if (![(a.state === 1) !== hasRev, hasCons === Boolean(a.consumed_at), !(noCons && hasCons)].every(Boolean)) fail("INVALID_ARGUMENT", null, "inconsistent ApprovalAuthoritySummary");
}

function checkCancelAndBarrier(c, b, snap) {
  if (c && ![c.run_id === snap.run_id, c.cause === 2 ? c.source_approval_id !== "" : c.source_approval_id === "", (c.disposition === 1) !== Boolean(c.confirmed_at)].every(Boolean)) fail("INVALID_ARGUMENT", null, "inconsistent RunCancellationIntent");
  if (!b) return;
  const clearedOk = (b.state === 2) === (b.clearance_reconciliation_id !== "" && Boolean(b.cleared_at));
  if (b.task_id !== snap.task_id || b.run_id !== snap.run_id || !clearedOk) fail("INVALID_ARGUMENT", null, "inconsistent RunSafetyBarrier");
}

export function checkSnapshotInvariants(snap, guards) {
  if (!guards.has("snapshotAndAssignmentBounds")) return;
  if (snap.agent.actor_type !== 2) fail("INVALID_ARGUMENT", null, "snapshot.agent must be ACTOR_TYPE_AGENT");
  if (snap.execution_lease) checkLeaseInvariants(snap.execution_lease, snap, guards);
  checkGrantAndApproval(snap.run_grant, snap.active_approval);
  checkCancelAndBarrier(snap.cancellation_intent, snap.safety_barrier, snap);
}
