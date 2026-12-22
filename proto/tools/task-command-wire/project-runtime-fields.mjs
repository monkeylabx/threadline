import { fail } from "../authored-field-wire/errors.mjs";
import { ACTION_COMMITMENT_BYTES, BINDING_PROFILES, CLEANUP_VERDICTS, CLEANUP_VERDICT_FAILED, MAX_PRODUCER_BATCH, MAX_TS_SECONDS, MIN_TS_SECONDS, RUN_EVENT_STARTED, RUN_EVENT_TYPES, RUN_STATES, RUN_STATE_CANCELLED, RUN_STATE_COMPLETED, RUN_STATE_FAILED, TERMINAL_RUN_STATES } from "./constants.mjs";
import { encBytes, encStr, i64be, u8, u32be, u64be } from "./encoding.mjs";
import { validateEnum, validateId, validateNonNegBigInt, validateOperationId, validateOptionalId, validatePosBigInt, validatePosUint32 } from "./validators.mjs";

const EMPTY_BUF = Buffer.alloc(0);

export function encodeOwnerProof(proof, expectedFence, guards) {
  if (!proof) fail("INVALID_ARGUMENT", null, "missing owner_proof");
  const runFence = validatePosBigInt(proof.run_fence, "owner_proof.run_fence", guards);
  if (expectedFence !== null && guards.has("actionAndOwnerProof") && runFence !== expectedFence) fail("INVALID_ARGUMENT", null, "run_fence mismatch");
  return Buffer.concat([encStr(validateId(proof.runtime_id, "runtime_id", guards)), u64be(validatePosBigInt(proof.runtime_generation, "runtime_generation", guards)), encStr(validateId(proof.device_id, "device_id", guards)), u64be(validatePosBigInt(proof.owner_generation, "owner_generation", guards)), u64be(runFence), encStr(validateId(proof.execution_lease_id, "execution_lease_id", guards))]);
}

export function encodeActionBinding(binding, guards) {
  if (!binding || !binding.action) fail("INVALID_ARGUMENT", null, "missing action_binding");
  const act = binding.action, adapterId = validateId(act.adapter_id, "adapter_id", guards);
  const adapterVer = validatePosBigInt(act.adapter_version, "adapter_version", guards), argEnc = validateId(act.argument_encoding, "argument_encoding", guards);
  if (guards.has("enumAndSliceAMode") && (adapterId !== "noop" || adapterVer !== 1n || argEnc !== "empty")) fail("UNIMPLEMENTED", null, "Slice A supports noop/1 with empty argument_encoding only");
  if (guards.has("actionAndOwnerProof") && binding.commitment.length !== ACTION_COMMITMENT_BYTES) fail("INVALID_ARGUMENT", null, "action commitment must be 32 bytes");
  return Buffer.concat([encStr(validateId(act.action_id, "action_id", guards)), u64be(validatePosBigInt(act.action_version, "action_version", guards)), encStr(adapterId), u64be(adapterVer), encStr(validateId(act.operation, "operation", guards)), encStr(argEnc), u32be(validateEnum(act.binding_profile, BINDING_PROFILES, "binding_profile", guards)), encBytes(binding.commitment)]);
}

function checkProducerOrder(prodId, evId, pos, seenIds, lastPos) {
  if (seenIds.has(`${prodId}:${evId}`)) fail("INVALID_ARGUMENT", null, "duplicate producer_event_id in batch");
  seenIds.add(`${prodId}:${evId}`);
  const prev = lastPos.get(prodId);
  if (prev !== undefined && pos > prev + 1n) fail("FAILED_PRECONDITION", "SEQUENCE_GAP", "in-batch producer gap");
  if (prev !== undefined && pos <= prev) fail("INVALID_ARGUMENT", null, "non-contiguous producer_position");
  lastPos.set(prodId, pos);
}

export function encodeProducerBatch(events, guards) {
  if (events.length === 0) fail("INVALID_ARGUMENT", null, "producer_events must be non-empty");
  if (guards.has("actionAndOwnerProof") && events.length > MAX_PRODUCER_BATCH) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", "producer_events exceeds 128");
  const seenIds = new Set(), lastPos = new Map(), out = [u32be(events.length)];
  for (const ev of events) {
    const prodId = validateId(ev.producer_id, "producer_id", guards), evId = validateOperationId(ev.producer_event_id, guards);
    const pos = validatePosBigInt(ev.producer_position, "producer_position", guards), evType = validateEnum(ev.event_type, RUN_EVENT_TYPES, "event_type", guards);
    if (guards.has("enumAndSliceAMode") && evType !== RUN_EVENT_STARTED) fail("UNIMPLEMENTED", null, "Slice A supports RUN_STARTED only");
    if (guards.has("actionAndOwnerProof")) checkProducerOrder(prodId, evId, pos, seenIds, lastPos);
    out.push(encStr(prodId), encStr(evId), u64be(pos), u32be(evType), encStr(validateOptionalId(ev.subject_id, "subject_id", guards)));
  }
  return Buffer.concat(out);
}

export function checkCompleteRunState(req, guards) {
  const state = validateEnum(req.state, RUN_STATES, "state", guards);
  if (guards.has("enumAndSliceAMode") && !TERMINAL_RUN_STATES.has(state)) fail("INVALID_ARGUMENT", null, "CompleteRun requires terminal RunState");
  if (!guards.has("actionAndOwnerProof")) return EMPTY_BUF;
  const reason = req.failure_reason, intentId = req.cancellation_intent_id;
  const valid = state === RUN_STATE_COMPLETED ? (reason === "" && intentId === "") : state === RUN_STATE_CANCELLED ? (intentId !== "" && reason === "") : reason !== "";
  return valid ? EMPTY_BUF : fail("INVALID_ARGUMENT", null, "invalid CompleteRun reason or cancellation_intent_id");
}

export function encodeTimestampField(ts) {
  const valid = ts && typeof ts.seconds === "bigint" && Number.isInteger(ts.nanos) && ts.seconds >= MIN_TS_SECONDS && ts.seconds <= MAX_TS_SECONDS && ts.nanos >= 0 && ts.nanos <= 999999999;
  return valid ? Buffer.concat([i64be(ts.seconds), u32be(ts.nanos)]) : fail("INVALID_ARGUMENT", null, "invalid timestamp");
}

export function encodeOptUsage(value, guards) {
  if (value === null) return u8(0);
  return Buffer.concat([u8(1), u64be(validateNonNegBigInt(value.input_tokens, "input_tokens", guards)), u64be(validateNonNegBigInt(value.output_tokens, "output_tokens", guards)), i64be(validateNonNegBigInt(value.cost_minor_units, "cost_minor_units", guards)), encStr(validateOptionalId(value.currency_code, "currency_code", guards)), encStr(validateId(value.model_id, "model_id", guards)), encStr(validateId(value.model_version, "model_version", guards)), u64be(validateNonNegBigInt(value.wall_clock_millis, "wall_clock_millis", guards))]);
}

export function encodeCleanupEvidence(value, req, guards) {
  if (!value) fail("INVALID_ARGUMENT", null, "missing cleanup_evidence");
  const verdict = validateEnum(value.verdict, CLEANUP_VERDICTS, "verdict", guards);
  const consistent = verdict === CLEANUP_VERDICT_FAILED ? (req.state === RUN_STATE_FAILED && req.failure_reason === "cleanup_failed") : req.failure_reason !== "cleanup_failed";
  if (guards.has("actionAndOwnerProof") && !consistent) fail("INVALID_ARGUMENT", null, "cleanup verdict and failure_reason mismatch");
  return Buffer.concat([encStr(validateId(value.evidence_id, "evidence_id", guards)), encStr(validateId(value.worker_incarnation_id, "worker_incarnation_id", guards)), encStr(validateId(value.containment_profile_id, "containment_profile_id", guards)), u32be(validatePosUint32(value.evidence_format_version, "evidence_format_version")), u32be(verdict), encStr(validateOptionalId(value.minimized_reason, "minimized_reason", guards))]);
}
