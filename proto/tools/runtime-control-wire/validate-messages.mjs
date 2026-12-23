import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { encStr, u8, u32be, u64be } from "../task-command-wire/encoding.mjs";
import { ACK_DOMAIN, ACK_NS_DOMAIN, ACK_RPC, ACTOR_TYPE_AGENT, ASCII_PRINTABLE, CONTROL_PROFILE, ENUMS, FRAME_DOMAIN, MAX_ID_BYTES } from "./constants.mjs";
import { checkEnum, checkInt64Range, checkText, encodeTimestamp, validateAndEncodeHint } from "./validate-hints.mjs";
import { decodeWireFrame } from "./wire-json.mjs";

const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

function validateProfile(value, guards) {
  const clean = checkText(value, MAX_ID_BYTES, false, "control_profile", guards);
  if (guards.has("controlProfileAndKind") && clean !== CONTROL_PROFILE) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported control_profile ${clean}`);
  return clean;
}

function validateControlKind(kindObj, guards) {
  const isZero = !kindObj || kindObj.code === 0 || kindObj.rawName === ENUMS.CONTROL_KINDS.unspecified;
  if (isZero) return guards.has("controlProfileAndKind") ? fail("INVALID_ARGUMENT", null, "ControlKind must not be UNSPECIFIED") : 1;
  if (kindObj.code < 1 || kindObj.code > 5) return guards.has("controlProfileAndKind") ? fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", "unsupported ControlKind") : 1;
  return kindObj.code;
}

function validateOperationId(value, guards) {
  if (!guards.has("canonicalIdentifiers")) return String(value ?? "");
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_ID_BYTES || !ASCII_PRINTABLE.test(value)) fail("INVALID_ARGUMENT", null, "invalid operation_id");
  return value;
}

function encodeCheckpoint(cp, requireMatch, guards) {
  if (!cp) fail("INVALID_ARGUMENT", null, "missing ControlCheckpoint");
  const rt = checkText(cp.runtime_id, MAX_ID_BYTES, false, "checkpoint.runtime_id", guards);
  const gen = checkInt64Range(cp.runtime_generation, 1n, "checkpoint.runtime_generation", guards), seq = checkInt64Range(cp.checkpoint_sequence, 0n, "checkpoint.checkpoint_sequence", guards);
  if (requireMatch && guards.has("hintAndAgentInvariants") && (rt !== requireMatch.rt || gen !== requireMatch.gen)) fail("INVALID_ARGUMENT", null, "committed_checkpoint mismatch");
  return Buffer.concat([encStr(rt), u64be(gen), u64be(seq)]);
}

function encodeReady(r, g) {
  const prof = validateProfile(r.control_profile, g), tenant = checkText(r.tenant_id, MAX_ID_BYTES, false, "tenant_id", g);
  const rt = checkText(r.runtime_id, MAX_ID_BYTES, false, "runtime_id", g), gen = checkInt64Range(r.runtime_generation, 1n, "runtime_generation", g);
  const dev = checkText(r.device_id, MAX_ID_BYTES, false, "device_id", g), epoch = checkInt64Range(r.connection_epoch, 1n, "connection_epoch", g);
  const floor = checkInt64Range(r.retained_floor_sequence, 1n, "retained_floor_sequence", g), head = checkInt64Range(r.head_sequence, 0n, "head_sequence", g);
  const cpBytes = encodeCheckpoint(r.committed_checkpoint, { rt, gen }, g);
  if (g.has("hintAndAgentInvariants") && (floor > head + 1n || r.committed_checkpoint.checkpoint_sequence > head)) fail("INVALID_ARGUMENT", null, "invalid ready sequence bounds");
  return Buffer.concat([encStr(prof), encStr(tenant), encStr(rt), u64be(gen), encStr(dev), u64be(epoch), u64be(floor), u64be(head), cpBytes]);
}

function encodeEnvelope(e, g) {
  const prof = validateProfile(e.control_profile, g), tenant = checkText(e.tenant_id, MAX_ID_BYTES, false, "tenant_id", g);
  const rt = checkText(e.runtime_id, MAX_ID_BYTES, false, "runtime_id", g), gen = checkInt64Range(e.runtime_generation, 1n, "runtime_generation", g);
  const delId = checkText(e.delivery_id, MAX_ID_BYTES, false, "delivery_id", g), seq = checkInt64Range(e.sequence, 1n, "sequence", g);
  const taskId = checkText(e.task_id, MAX_ID_BYTES, false, "task_id", g), runId = checkText(e.run_id, MAX_ID_BYTES, false, "run_id", g);
  if (!e.agent) fail("INVALID_ARGUMENT", null, "missing ControlEnvelope.agent");
  const agentId = checkText(e.agent.actor_id, MAX_ID_BYTES, false, "agent.actor_id", g), agentType = checkEnum(e.agent.actor_type, ENUMS.ACTOR_TYPES, false, "agent.actor_type", g);
  if (g.has("hintAndAgentInvariants") && agentType !== ACTOR_TYPE_AGENT) fail("INVALID_ARGUMENT", null, "ControlEnvelope.agent must be ACTOR_TYPE_AGENT");
  const dev = checkText(e.device_id, MAX_ID_BYTES, false, "device_id", g), ownGen = checkInt64Range(e.owner_generation, 1n, "owner_generation", g);
  const fence = checkInt64Range(e.run_fence, 1n, "run_fence", g), rev = checkInt64Range(e.control_revision, 1n, "control_revision", g), kindCode = validateControlKind(e.kind, g);
  return Buffer.concat([encStr(prof), encStr(tenant), encStr(rt), u64be(gen), encStr(delId), u64be(seq), encStr(taskId), encStr(runId), u32be(agentType), encStr(agentId), encStr(dev), u64be(ownGen), u64be(fence), u64be(rev), u32be(kindCode), encodeTimestamp(e.committed_at, "committed_at"), validateAndEncodeHint(e, kindCode, g)]);
}

export function encodeAckNamespace(opId, p, g) {
  const iso = g.has("ackReceiptIdempotency"), actorType = checkEnum(p.operatorActorType ?? 1, ENUMS.ACTOR_TYPES, false, "operator_actor_type", g);
  const ids = [];
  for (const [val, name] of [[p.tenantId, "tenant_id"], [p.operatorId, "operator_id"], [p.deviceId, "device_id"], [p.runtimeId, "runtime_id"]]) {
    ids.push(encStr(iso ? checkText(val, MAX_ID_BYTES, false, name, g) : "flat"));
  }
  const gen = u64be(iso ? checkInt64Range(BigInt(p.runtimeGeneration), 1n, "runtime_generation", g) : 1n);
  return Buffer.concat([ACK_NS_DOMAIN, ids[0], u32be(iso ? actorType : 1), ids[1], ids[2], ids[3], gen, encStr(ACK_RPC), encStr(opId)]);
}

function validateAckRequest(req, principal, g) {
  const prof = validateProfile(req.control_profile, g), rt = checkText(req.runtime_id, MAX_ID_BYTES, false, "runtime_id", g);
  const gen = checkInt64Range(req.runtime_generation, 1n, "runtime_generation", g), dev = checkText(req.device_id, MAX_ID_BYTES, false, "device_id", g);
  const epoch = checkInt64Range(req.connection_epoch, 1n, "connection_epoch", g), delId = checkText(req.delivery_id, MAX_ID_BYTES, false, "delivery_id", g);
  const seq = checkInt64Range(req.sequence, 1n, "sequence", g), opId = validateOperationId(req.operation_id, g), outcome = checkEnum(req.handling_outcome, ENUMS.HANDLING_OUTCOMES, false, "handling_outcome", g);
  const proj = Buffer.concat([ACK_DOMAIN, encStr(ACK_RPC), encStr(opId), encStr(prof), encStr(rt), u64be(gen), encStr(dev), encStr(delId), u64be(seq), u32be(outcome)]);
  const ns = principal ? encodeAckNamespace(opId, principal, g) : null;
  return { parsed: req, frameSha256: sha256Hex(Buffer.concat([FRAME_DOMAIN, encStr("AcknowledgeControlRequest"), u64be(epoch), proj])), projectionHex: proj.toString("hex"), projectionSha256: sha256Hex(proj), namespaceHex: ns ? ns.toString("hex") : null };
}

export function validateWireFrame({ type, transport, payload, principal = null, guards }) {
  const parsed = decodeWireFrame(type, transport, payload, guards);
  if (type === "AcknowledgeControlRequest") return validateAckRequest(parsed, principal, guards);
  let body;
  if (type === "ReceiveControlRequest") {
    const prof = validateProfile(parsed.control_profile, guards), rt = checkText(parsed.runtime_id, MAX_ID_BYTES, false, "runtime_id", guards);
    const gen = checkInt64Range(parsed.runtime_generation, 1n, "runtime_generation", guards), dev = checkText(parsed.device_id, MAX_ID_BYTES, false, "device_id", guards);
    body = Buffer.concat([encStr(prof), encStr(rt), u64be(gen), encStr(dev), parsed.last_checkpoint ? Buffer.concat([u8(1), encodeCheckpoint(parsed.last_checkpoint, null, guards)]) : u8(0)]);
  } else if (type === "ReceiveControlResponse") {
    if (!parsed.$oneof.frame) fail("INVALID_ARGUMENT", null, "ReceiveControlResponse missing frame oneof");
    body = parsed.$oneof.frame === "ready" ? Buffer.concat([u8(1), encodeReady(parsed.ready, guards)]) : Buffer.concat([u8(2), encodeEnvelope(parsed.envelope, guards)]);
  } else if (type === "AcknowledgeControlResponse") {
    const prof = validateProfile(parsed.control_profile, guards), epoch = checkInt64Range(parsed.connection_epoch, 1n, "connection_epoch", guards);
    const delId = checkText(parsed.acknowledged_delivery_id, MAX_ID_BYTES, false, "acknowledged_delivery_id", guards), seq = checkInt64Range(parsed.acknowledged_sequence, 1n, "acknowledged_sequence", guards);
    body = Buffer.concat([encStr(prof), u64be(epoch), encStr(delId), u64be(seq), encodeCheckpoint(parsed.committed_checkpoint, null, guards), u8(parsed.receipt_replayed ? 1 : 0), encodeTimestamp(parsed.acknowledged_at, "acknowledged_at")]);
  } else fail("UNIMPLEMENTED", null, `unsupported frame type ${type}`);
  return { parsed, frameSha256: sha256Hex(Buffer.concat([FRAME_DOMAIN, encStr(type), body])) };
}
