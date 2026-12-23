import { fail } from "../authored-field-wire/errors.mjs";
import { MAX_ENVELOPE_BYTES, MAX_ID_BYTES, MAX_UNACKED_BYTES, MAX_UNACKED_ENVELOPES } from "./constants.mjs";
import { checkText } from "./validate-hints.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

function checkAuthenticatedRuntime(p) {
  const authed = Boolean(p) && [p.authenticated === true, p.tlsVerified === true, p.profileEnabled === true, p.audience === "runtime"].every(Boolean);
  if (!authed) fail("UNAUTHENTICATED", null, "missing or invalid Runtime authentication evidence");
  if (p.deviceRevoked === true || p.runtimeRevoked === true) fail("PERMISSION_DENIED", "DEVICE_REVOKED", "Device or Runtime revoked");
  if (p.enrolled !== true) fail("PERMISSION_DENIED", "DEVICE_NOT_ENROLLED", "Runtime or Device not enrolled");
  if (p.permissionCurrent !== true) fail("PERMISSION_DENIED", "PERMISSION_DENIED", "operator or Runtime permission withdrawn");
}

export function verifyRuntimePrincipal(p, assertions, expectedEpoch, guards) {
  if (!guards.has("recipientAndEpochAuth")) return;
  checkAuthenticatedRuntime(p);
  const checks = [assertions.tenantId === undefined || assertions.tenantId === p.tenantId, assertions.runtimeId === p.runtimeId, assertions.deviceId === p.deviceId, assertions.runtimeGeneration === undefined || BigInt(assertions.runtimeGeneration) === BigInt(p.runtimeGeneration)];
  if (!checks.every(Boolean)) fail("PERMISSION_DENIED", "PERMISSION_DENIED", "recipient mismatch");
  if (expectedEpoch !== null && (expectedEpoch.current !== true || BigInt(assertions.connectionEpoch) !== BigInt(expectedEpoch.epoch))) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "connection_epoch fenced or invalid");
}

function resolveResumeSequence(cp, req, coreCp, head, enforce) {
  if (!cp) return coreCp;
  if (!enforce) return cp.checkpoint_sequence;
  if (cp.runtime_id !== req.runtime_id || cp.runtime_generation !== req.runtime_generation) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "foreign ControlCheckpoint");
  if (cp.checkpoint_sequence > coreCp || cp.checkpoint_sequence > head) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "future or uncommitted ControlCheckpoint");
  return cp.checkpoint_sequence;
}

function resolveStreamResume(req, queue, guards) {
  const coreCp = BigInt(queue.coreCheckpoint), floor = BigInt(queue.floorSequence), head = BigInt(queue.headSequence), enforce = guards.has("cursorAndGapDiscipline");
  const effective = resolveResumeSequence(req.last_checkpoint, req, coreCp, head, enforce);
  if (enforce && effective + 1n < floor) fail("FAILED_PRECONDITION", "SEQUENCE_GAP", "required control segment missing below floor");
  const replaySequences = [];
  for (let s = effective + 1n; s <= head; s += 1n) replaySequences.push(String(s));
  return { effective, replaySequences, coreCp, floor, head };
}

export function evaluateReceiveControlOpen(item, guards) {
  const { parsed: req } = validateWireFrame({ type: "ReceiveControlRequest", transport: item.transport, payload: item.payload, guards });
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: req.runtime_id, deviceId: req.device_id, runtimeGeneration: req.runtime_generation }, null, guards);
  if (guards.has("dualConsumerProhibition") && item.state.legacyDispatchActive === true) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "dual-consumer ReceiveDispatch + ReceiveControl prohibited");
  const { effective, replaySequences, coreCp, floor, head } = resolveStreamResume(req, item.state.queue, guards);
  const nextEpoch = BigInt(item.state.connection?.epoch ?? "0") + 1n;
  return { status: "OK", issuedConnectionEpoch: String(nextEpoch), previousEpochFenced: nextEpoch > 1n, committedCheckpoint: String(coreCp), resumeAfterSequence: String(effective), retainedFloorSequence: String(floor), headSequence: String(head), replaySequences, runState: item.state.run?.state ?? "RUN_STATE_QUEUED", distinctCursors: item.state.distinctCursors ?? null, plaintextRestored: false, newEffects: 0 };
}

export function evaluateReceiveDispatchOpen(item, guards) {
  const req = item.payload, rt = checkText(req.runtimeId, MAX_ID_BYTES, false, "runtime_id", guards);
  for (const id of req.knownDispatchIds ?? []) checkText(id, MAX_ID_BYTES, false, "known_dispatch_ids", guards);
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: rt, deviceId: item.ctx.principal?.deviceId }, null, guards);
  if (guards.has("dualConsumerProhibition") && item.state.controlStreamBound === true) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "ReceiveDispatch prohibited when runtime-control/1 is bound");
  return { status: "OK", compatibilityOnly: true, knownDispatchCount: (req.knownDispatchIds ?? []).length, runnableDispatches: 0, newEffects: 0 };
}

function applyEnvelopeFrame(env, item, guards) {
  if (guards.has("cursorAndGapDiscipline") && item.state.readyReceived !== true) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "ControlEnvelope received before ControlStreamReady");
  verifyRuntimePrincipal(item.ctx.principal, { tenantId: env.tenant_id, runtimeId: env.runtime_id, deviceId: env.device_id, runtimeGeneration: env.runtime_generation }, null, guards);
  const lastHandled = BigInt(item.state.lastHandled ?? item.state.queue.coreCheckpoint), coreCp = String(item.state.queue.coreCheckpoint);
  if (env.sequence <= lastHandled) return { status: "OK", duplicateDelivery: true, lastHandled: String(lastHandled), checkpoint: coreCp, currentReadRequired: true, newEffects: 0 };
  if (guards.has("cursorAndGapDiscipline") && env.sequence > lastHandled + 1n) {
    if ((env.kind.code === 3 || env.kind.code === 4) && item.allowStopOnGap === true) return { status: "FAILED_PRECONDITION", code: "SEQUENCE_GAP", localStop: true, checkpoint: coreCp, confirmedCancelled: false, newEffects: 0 };
    fail("FAILED_PRECONDITION", "SEQUENCE_GAP", "non-contiguous ControlEnvelope sequence");
  }
  return { status: "OK", duplicateDelivery: false, lastHandled: String(env.sequence), checkpoint: coreCp, currentReadRequired: true, newEffects: 0 };
}

export function evaluateReceiveControlFrame(item, guards) {
  const { parsed } = validateWireFrame({ type: "ReceiveControlResponse", transport: item.transport, payload: item.payload, guards });
  if (parsed.$oneof.frame === "ready") {
    if (guards.has("cursorAndGapDiscipline") && item.state.readyReceived === true) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "duplicate ControlStreamReady frame");
    const r = parsed.ready;
    verifyRuntimePrincipal(item.ctx.principal, { tenantId: r.tenant_id, runtimeId: r.runtime_id, deviceId: r.device_id, runtimeGeneration: r.runtime_generation }, null, guards);
    return { status: "OK", readyAccepted: true, connectionEpoch: String(r.connection_epoch), committedCheckpoint: String(r.committed_checkpoint.checkpoint_sequence), runState: item.state.run?.state ?? "RUN_STATE_QUEUED", newEffects: 0 };
  }
  return applyEnvelopeFrame(parsed.envelope, item, guards);
}

export function evaluateStreamBackpressure(item, guards) {
  const envBytes = item.nextEnvelopeBytes, unackedCount = item.state.unackedEnvelopes, unackedBytes = item.state.unackedBytes;
  if (guards.has("frameAndStreamBounds") && envBytes > MAX_ENVELOPE_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", "ControlEnvelope exceeds 16 KiB");
  const saturated = guards.has("frameAndStreamBounds") && (unackedCount >= MAX_UNACKED_ENVELOPES || unackedBytes + envBytes > MAX_UNACKED_BYTES);
  return saturated
    ? { status: "OK", sendingPaused: true, droppedEnvelopes: 0, unackedEnvelopes: unackedCount, unackedBytes, checkpoint: String(item.state.coreCheckpoint), newEffects: 0 }
    : { status: "OK", sendingPaused: false, droppedEnvelopes: 0, unackedEnvelopes: unackedCount + 1, unackedBytes: unackedBytes + envBytes, checkpoint: String(item.state.coreCheckpoint), newEffects: 0 };
}
