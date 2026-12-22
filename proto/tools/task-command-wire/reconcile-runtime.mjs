import { fail } from "../authored-field-wire/errors.mjs";
import { CLEANUP_VERDICT_FAILED, CLEANUP_VERDICT_SYNTHETIC, RUN_STATE_CANCELLED, RUN_STATE_COMPLETED, RUN_STATE_FAILED } from "./constants.mjs";
import { okOutcome } from "./receipt-gate.mjs";

const ownerTuple = (rt, gen, dev, own) => JSON.stringify([rt, String(gen), dev, String(own)]);

export function checkRuntimeAuthority(runId, proof, principal, run, guards) {
  if (!guards.has("ownerFenceAndSafetyBarrier")) return;
  if (!run || runId !== principal?.boundRunId || runId !== run.runId) fail("NOT_FOUND", null, "unknown or mismatched Run binding");
  const reqTuple = ownerTuple(proof.runtime_id, proof.runtime_generation, proof.device_id, proof.owner_generation);
  const prinTuple = ownerTuple(principal.runtimeId, principal.runtimeGeneration, principal.deviceId, principal.boundOwnerGeneration);
  const runTuple = ownerTuple(run.runtimeId, run.runtimeGeneration, run.deviceId, run.ownerGeneration);
  if (reqTuple !== prinTuple || reqTuple !== runTuple) fail("FAILED_PRECONDITION", "NOT_EXECUTION_OWNER", "stale or mismatched execution owner");
  if (proof.execution_lease_id !== run.executionLeaseId || run.leaseCurrent !== true) fail("FAILED_PRECONDITION", "LEASE_LOST", "execution lease expired or mismatched");
  if (BigInt(proof.run_fence) !== BigInt(run.runFence)) fail("FAILED_PRECONDITION", "FENCING_TOKEN_STALE", "stale run fence");
}

function checkTerminalOwnerGuards(parsed, run, guards) {
  if (!guards.has("ownerFenceAndSafetyBarrier")) return;
  if (run.terminal === true) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "terminal Run is immutable");
  if (run.workerKind === "native" && parsed.cleanup_evidence.verdict === CLEANUP_VERDICT_SYNTHETIC) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "synthetic cleanup cannot certify native worker");
}

function checkTerminalIntentGuards(parsed, state, guards) {
  if (!guards.has("cancellationAndNeverAdmitted")) return;
  const intentId = state.run.cancellationIntent?.id ?? "", reqIntent = parsed.cancellation_intent_id;
  const blockedComplete = parsed.state === RUN_STATE_COMPLETED && (intentId !== "" || state.approval?.pendingOrUnreconciled === true);
  const mismatchedIntent = (parsed.state === RUN_STATE_CANCELLED || (parsed.state === RUN_STATE_FAILED && reqIntent !== "")) && intentId !== reqIntent;
  if (blockedComplete || mismatchedIntent) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "illegal CompleteRun intent or pending action");
}

export function evaluateCompleteRun(parsed, principal, state, guards) {
  checkRuntimeAuthority(parsed.run_id, parsed.owner_proof, principal, state.run, guards);
  checkTerminalOwnerGuards(parsed, state.run, guards);
  checkTerminalIntentGuards(parsed, state, guards);
  if (parsed.state === RUN_STATE_CANCELLED) return okOutcome(1, { runState: "RUN_STATE_CANCELLED", taskState: "TASK_STATE_BLOCKED", disposition: "CANCELLATION_DISPOSITION_CONFIRMED_OWNER_CLEANUP", confirmedCancelled: true, safetyBarrierState: null });
  if (parsed.state === RUN_STATE_FAILED) {
    const failedCleanup = parsed.cleanup_evidence.verdict === CLEANUP_VERDICT_FAILED;
    const disposition = state.run.cancellationIntent ? "CANCELLATION_DISPOSITION_SUPERSEDED_BY_TERMINAL" : null;
    const safetyBarrierState = failedCleanup && guards.has("ownerFenceAndSafetyBarrier") ? "SAFETY_BARRIER_STATE_ACTIVE" : null;
    return okOutcome(1, { runState: "RUN_STATE_FAILED", taskState: "TASK_STATE_BLOCKED", disposition, confirmedCancelled: false, safetyBarrierState, safetyBarrierReason: failedCleanup ? "SAFETY_BARRIER_REASON_CLEANUP_FAILED" : null });
  }
  return okOutcome(1, { runState: "RUN_STATE_COMPLETED", taskState: "TASK_STATE_COMPLETED", disposition: null, confirmedCancelled: false, safetyBarrierState: null });
}

function reuseProducerRecord(ev, existing, posStr, guards) {
  const lhs = JSON.stringify([ev.producer_id, ev.producer_event_id, posStr, ev.event_type, ev.subject_id]);
  const rhs = JSON.stringify([existing.producerId, existing.producerEventId, String(existing.producerPosition), existing.eventType, existing.subjectId ?? ""]);
  if (guards.has("producerSequenceMapping") && lhs !== rhs) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "conflicting producer event payload");
  return { producerPosition: posStr, runEventId: existing.runEventId, canonicalSequence: String(existing.canonicalSequence), allocated: false };
}

function mapSingleProducerEvent(ev, tracker, guards) {
  const posStr = String(ev.producer_position);
  if (guards.has("producerSequenceMapping") && tracker.boundProducerId && ev.producer_id !== tracker.boundProducerId) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "restarted producer cannot switch producer_id");
  tracker.boundProducerId ??= ev.producer_id;
  const idKey = `${ev.producer_id}:${ev.producer_event_id}`, posKey = `${ev.producer_id}:${posStr}`;
  const existing = tracker.byEventId[idKey] ?? tracker.byPosition[posKey];
  if (existing) return reuseProducerRecord(ev, existing, posStr, guards);
  if (guards.has("producerSequenceMapping")) {
    if (ev.producer_position > tracker.expectedNext) fail("FAILED_PRECONDITION", "SEQUENCE_GAP", "producer position gap");
    if (ev.producer_position < tracker.expectedNext) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "producer position already passed");
  }
  tracker.coreHead += 1n;
  tracker.expectedNext = ev.producer_position + 1n;
  const canonical = guards.has("producerSequenceMapping") ? String(tracker.coreHead) : posStr;
  const rec = { producerId: ev.producer_id, producerEventId: ev.producer_event_id, producerPosition: posStr, eventType: ev.event_type, subjectId: ev.subject_id, runEventId: `run-event-${canonical}`, canonicalSequence: canonical };
  tracker.byEventId[idKey] = rec;
  tracker.byPosition[posKey] = rec;
  return { producerPosition: posStr, runEventId: rec.runEventId, canonicalSequence: canonical, allocated: true };
}

export function evaluateSubmitRunEvents(parsed, principal, state, guards) {
  checkRuntimeAuthority(parsed.run_id, parsed.owner_proof, principal, state.run, guards);
  const tracker = { boundProducerId: state.producer?.boundProducerId ?? null, byEventId: { ...(state.producer?.byEventId ?? {}) }, byPosition: { ...(state.producer?.byPosition ?? {}) }, expectedNext: BigInt(state.producer?.expectedNextPosition ?? "1"), coreHead: BigInt(state.run?.headSequence ?? "0") };
  const receipts = [];
  let newEvents = 0;
  for (const ev of parsed.producer_events) {
    const item = mapSingleProducerEvent(ev, tracker, guards);
    if (item.allocated) newEvents += 1;
    receipts.push({ producerPosition: item.producerPosition, runEventId: item.runEventId, canonicalSequence: item.canonicalSequence });
  }
  return okOutcome(newEvents > 0 ? 1 : 0, { newEvents, lastCommittedSequence: String(tracker.coreHead), receipts });
}
