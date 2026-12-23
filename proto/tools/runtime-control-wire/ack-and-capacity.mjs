import { fail } from "../authored-field-wire/errors.mjs";
import { MAX_DISPATCH_ISSUANCES, MAX_OUTSTANDING_RUNS, MAX_PREPARED_ACTIONS, RESERVED_SLOTS_PER_RUN } from "./constants.mjs";
import { evaluateReceiveControlFrame, evaluateReceiveControlOpen, evaluateReceiveDispatchOpen, evaluateStreamBackpressure, verifyRuntimePrincipal } from "./stream-policy.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

const QUOTA_BY_ACTION = {
  start_run: { field: "outstandingRuns", max: MAX_OUTSTANDING_RUNS, slots: RESERVED_SLOTS_PER_RUN },
  issue_dispatch: { field: "dispatchIssuances", max: MAX_DISPATCH_ISSUANCES, slots: 1 },
  prepare_action: { field: "preparedActions", max: MAX_PREPARED_ACTIONS, slots: 1 },
};

function resolveExistingAckReceipt(ack, state, guards) {
  const prior = state.receipts?.[ack.namespaceHex];
  if (!prior) return null;
  if (guards.has("ackReceiptIdempotency") && prior.projectionSha256 !== ack.projectionSha256) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "AcknowledgeControl payload differs for existing operation_id");
  if (state.commitState === "unconfirmed") fail("UNAVAILABLE", "NOT_DURABLE", "durable ACK receipt commit unconfirmed");
  const cp = BigInt(state.queue.coreCheckpoint) >= BigInt(prior.acknowledgedSequence) ? String(state.queue.coreCheckpoint) : String(prior.acknowledgedSequence);
  return { status: "OK", receiptReplayed: true, committedCheckpoint: cp, acknowledgedSequence: String(prior.acknowledgedSequence), distinctCursors: state.distinctCursors ?? null, newWrites: 0, newEffects: 0 };
}

function checkAckCursorOrder(seq, coreCp, head, deliveredMax) {
  if (seq > head || seq > deliveredMax) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "future or undelivered control sequence");
  if (seq > coreCp + 1n) fail("FAILED_PRECONDITION", "SEQUENCE_GAP", "cannot ACK past unacknowledged predecessor");
}

function checkNewAckSequence(req, queue, guards) {
  const coreCp = BigInt(queue.coreCheckpoint), head = BigInt(queue.headSequence), deliveredMax = BigInt(queue.deliveredInEpochMax ?? queue.headSequence);
  if (guards.has("ackReceiptIdempotency") && req.sequence <= coreCp) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "sequence already checkpointed under another receipt");
  if (guards.has("cursorAndGapDiscipline")) checkAckCursorOrder(req.sequence, coreCp, head, deliveredMax);
  if (guards.has("ackReceiptIdempotency") && queue.deliveriesBySequence?.[String(req.sequence)] !== req.delivery_id) fail("FAILED_PRECONDITION", "CURSOR_INVALID", "delivery_id mismatch");
}

export function evaluateAcknowledgeControl(item, guards) {
  const ack = validateWireFrame({ type: "AcknowledgeControlRequest", transport: item.transport, payload: item.payload, principal: item.ctx.principal, guards });
  const req = ack.parsed;
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: req.runtime_id, deviceId: req.device_id, runtimeGeneration: req.runtime_generation, connectionEpoch: req.connection_epoch }, item.state.connection, guards);
  if (guards.has("ackReceiptIdempotency") && item.state.namespaceRetired === true) fail("FAILED_PRECONDITION", "RETENTION_EXPIRED", "control receipt namespace permanently retired");
  const replay = resolveExistingAckReceipt(ack, item.state, guards);
  if (replay) return replay;
  checkNewAckSequence(req, item.state.queue, guards);
  if (guards.has("ackReceiptIdempotency") && item.state.commitState === "unconfirmed") fail("UNAVAILABLE", "NOT_DURABLE", "durable checkpoint commit unconfirmed");
  return { status: "OK", receiptReplayed: false, committedCheckpoint: String(req.sequence), acknowledgedSequence: String(req.sequence), distinctCursors: item.state.distinctCursors ?? null, newWrites: 1, newEffects: 0 };
}

function checkQuotaLimit(enforce, current, max) {
  if (enforce && current >= max) fail("RESOURCE_EXHAUSTED", "RATE_LIMITED", "control queue reservation limit reached");
}

export function evaluateQueueCapacity(item, guards) {
  const s = item.state, enforce = guards.has("frameAndStreamBounds"), quota = QUOTA_BY_ACTION[item.action];
  if (item.duplicateFact === true || (item.action === "narrowing_invalidation" && s.firstInvalidationSent === true)) return { status: "OK", slotsAllocated: 0, reservedSlotUsed: false, newEffects: 0 };
  if (quota) {
    checkQuotaLimit(enforce, s[quota.field], quota.max);
    const extra = item.action === "start_run" ? { totalReservedSlots: (s.outstandingRuns + 1) * RESERVED_SLOTS_PER_RUN } : {};
    return { status: "OK", slotsAllocated: quota.slots, ...extra, newEffects: 0 };
  }
  checkQuotaLimit(enforce, 0, s.runRemainingReservedSlots);
  return { status: "OK", slotsAllocated: 0, reservedSlotUsed: true, cancelDiscarded: false, remainingReservedSlots: s.runRemainingReservedSlots - 1, newEffects: 0 };
}

const EVALUATORS = {
  "ReceiveControl.open": evaluateReceiveControlOpen, "ReceiveDispatch.open": evaluateReceiveDispatchOpen,
  "ReceiveControl.frame": evaluateReceiveControlFrame, "ReceiveControl.backpressure": evaluateStreamBackpressure,
  "AcknowledgeControl": evaluateAcknowledgeControl, "QueueCapacity.reserve": evaluateQueueCapacity,
};

export function evaluateControlScenario(item, guards) {
  const fn = EVALUATORS[item.when];
  if (!fn) fail("UNIMPLEMENTED", null, `unknown scenario operation ${item.when}`);
  const payload = typeof item.payload === "string" || item.when === "ReceiveDispatch.open" ? item.payload : JSON.stringify(item.payload);
  return fn({ ...item, payload }, guards);
}
