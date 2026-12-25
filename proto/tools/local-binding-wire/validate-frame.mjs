import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { encBytes, encStr, u32be, u64be } from "../task-command-wire/encoding.mjs";
import {
  ASCII_PRINTABLE, ENUMS, EXACT_CHALLENGE_BYTES, FRAME_DOMAIN, KIND_HEARTBEAT,
  KIND_HELLO, KIND_READY, KIND_RECEIPT, KIND_REGISTER, KIND_REVOKE, MAX_ID_BYTES,
  MAX_LIVE_WINDOWS, MAX_TOMBSTONES, OP_NS_DOMAIN, PROJECTION_DOMAIN, PROTOCOL_PROFILE,
  RECORD_FIELD_BY_KIND, REQUIRED_DIRECTION_BY_KIND, SERVER_KEY_MAX_TTL_NS,
} from "./constants.mjs";
import {
  checkEnum, checkExpiry, checkInt64Range, checkText,
  encodeEndpoint, encodeLinkage, encodePin, encodeReceipt, encodeTimestamp,
} from "./validate-records.mjs";
import { decodeWireFrame } from "./wire-json.mjs";

const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

function validateProfile(value, name, guards) {
  const clean = checkText(value, MAX_ID_BYTES, false, name, guards);
  if (guards.has("profileAndRecordKind") && clean !== PROTOCOL_PROFILE) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported ${name} ${clean}`);
  return clean;
}

function validateRecordKind(kindObj, guards) {
  const isZero = !kindObj || kindObj.code === 0 || kindObj.rawName === ENUMS.RECORD_KINDS.unspecified;
  if (isZero) return guards.has("profileAndRecordKind") ? fail("INVALID_ARGUMENT", null, "BootstrapRecordKind must not be UNSPECIFIED") : 1;
  if (kindObj.code < 1 || kindObj.code > 6) return guards.has("profileAndRecordKind") ? fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", "unsupported BootstrapRecordKind") : 1;
  return kindObj.code;
}

function checkOperationId(value, guards) {
  if (!guards.has("canonicalIdentifiers")) return String(value ?? "");
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_ID_BYTES || !ASCII_PRINTABLE.test(value)) fail("INVALID_ARGUMENT", null, "invalid operation_id");
  return value;
}

function encodeHello(frame, _kindCode, _sentNanos, guards) {
  const h = frame.hello, prof = validateProfile(h.protocol_profile, "hello.protocol_profile", guards);
  const hostInc = checkText(h.host_incarnation_id, MAX_ID_BYTES, false, "hello.host_incarnation_id", guards);
  const agentdInc = checkText(h.agentd_incarnation_id, MAX_ID_BYTES, false, "hello.agentd_incarnation_id", guards);
  if (guards.has("canonicalIdentifiers") && (hostInc !== frame.host_incarnation_id || agentdInc !== frame.agentd_incarnation_id)) fail("INVALID_ARGUMENT", null, "hello incarnation mismatch with frame");
  if (guards.has("cryptoPinAndEndpointBounds") && h.echoed_launch_challenge.length !== EXACT_CHALLENGE_BYTES) fail("INVALID_ARGUMENT", null, "echoed_launch_challenge must be 32 bytes");
  return Buffer.concat([encStr(prof), encStr(hostInc), encStr(agentdInc), encBytes(h.echoed_launch_challenge)]);
}

function encodeReady(frame, _kindCode, sentNanos, guards) {
  const r = frame.ready, prof = validateProfile(r.protocol_profile, "ready.protocol_profile", guards);
  const agentdInc = checkText(r.agentd_incarnation_id, MAX_ID_BYTES, false, "ready.agentd_incarnation_id", guards);
  if (guards.has("canonicalIdentifiers") && agentdInc !== frame.agentd_incarnation_id) fail("INVALID_ARGUMENT", null, "ready agentd_incarnation_id mismatch with frame");
  if (guards.has("cryptoPinAndEndpointBounds") && r.launch_challenge.length !== EXACT_CHALLENGE_BYTES) fail("INVALID_ARGUMENT", null, "launch_challenge must be 32 bytes");
  return Buffer.concat([
    encStr(prof), encStr(agentdInc), encBytes(r.launch_challenge),
    encodePin(r.server_key_pin, "server_key_pin", guards), encodeEndpoint(r.endpoint, guards),
    checkExpiry(sentNanos, r.server_key_expires_at, SERVER_KEY_MAX_TTL_NS, "server_key_expires_at", guards),
  ]);
}

function encodeBindingOrHeartbeat(frame, kindCode, sentNanos, guards) {
  if (kindCode === KIND_REGISTER) return Buffer.concat([encodeLinkage(frame.register_binding.linkage, sentNanos, guards), encodePin(frame.register_binding.client_key_pin, "client_key_pin", guards)]);
  if (kindCode === KIND_REVOKE) {
    const rv = frame.revoke_binding;
    return Buffer.concat([
      encStr(checkText(rv.binding_id, MAX_ID_BYTES, false, "binding_id", guards)),
      encStr(checkText(rv.window_instance_id, MAX_ID_BYTES, false, "window_instance_id", guards)),
      u64be(checkInt64Range(rv.session_epoch, 1n, "session_epoch", guards)),
      u64be(checkInt64Range(rv.binding_generation, 1n, "binding_generation", guards)),
      u32be(checkEnum(rv.reason, ENUMS.REVOCATION_REASONS, "expiryAndCountBounds", guards)),
    ]);
  }
  const hb = frame.heartbeat;
  if (guards.has("expiryAndCountBounds") && (hb.active_binding_count > MAX_LIVE_WINDOWS || hb.tombstone_count > MAX_TOMBSTONES)) fail("INVALID_ARGUMENT", null, "heartbeat counts exceed registry capacity bounds");
  return Buffer.concat([u32be(hb.active_binding_count), u32be(hb.tombstone_count), encodeTimestamp(hb.sent_at, "heartbeat.sent_at").bytes]);
}

const RECORD_ENCODERS = {
  [KIND_HELLO]: encodeHello, [KIND_READY]: encodeReady,
  [KIND_REGISTER]: encodeBindingOrHeartbeat, [KIND_REVOKE]: encodeBindingOrHeartbeat, [KIND_HEARTBEAT]: encodeBindingOrHeartbeat,
};

function encodeRecord(frame, kindCode, sentNanos, guards) {
  const wantField = RECORD_FIELD_BY_KIND[kindCode];
  const badOneof = !wantField || frame.$oneof.record !== wantField || !frame[wantField];
  const badDir = Boolean(REQUIRED_DIRECTION_BY_KIND[kindCode] && frame.direction !== REQUIRED_DIRECTION_BY_KIND[kindCode]);
  if (guards.has("profileAndRecordKind") && (badOneof || badDir)) fail("INVALID_ARGUMENT", null, "BootstrapControlFrame kind/direction/record mismatch");
  if (!frame[wantField]) return Buffer.alloc(0);
  if (kindCode === KIND_RECEIPT) return encodeReceipt(frame.receipt, guards);
  return RECORD_ENCODERS[kindCode](frame, kindCode, sentNanos, guards);
}

export function validateControlFrame({ transport, payload, guards }) {
  const { parsed: f, rawPayload } = decodeWireFrame(transport, payload, guards);
  const prof = validateProfile(f.protocol_profile, "protocol_profile", guards);
  const dir = checkEnum(f.direction, ENUMS.DIRECTIONS, "profileAndRecordKind", guards);
  const seq = checkInt64Range(f.sequence, 1n, "sequence", guards);
  const kindCode = validateRecordKind(f.kind, guards);
  const hostInc = checkText(f.host_incarnation_id, MAX_ID_BYTES, kindCode === KIND_READY, "host_incarnation_id", guards);
  const agentdInc = checkText(f.agentd_incarnation_id, MAX_ID_BYTES, false, "agentd_incarnation_id", guards);
  const opId = checkOperationId(f.operation_id, guards);
  const sent = encodeTimestamp(f.sent_at, "sent_at");
  const recBytes = encodeRecord(f, kindCode, sent.nanos, guards);
  const projection = Buffer.concat([PROJECTION_DOMAIN, encStr(prof), u32be(dir), encStr(hostInc), encStr(agentdInc), encStr(opId), u32be(kindCode), recBytes]);
  const namespace = Buffer.concat([OP_NS_DOMAIN, u32be(dir), encStr(hostInc), encStr(agentdInc), encStr(opId)]);
  const frameSha256 = sha256Hex(Buffer.concat([FRAME_DOMAIN, u64be(seq), sent.bytes, projection]));
  return { parsed: f, rawPayloadHex: rawPayload ? rawPayload.toString("hex") : null, frameSha256, projectionHex: projection.toString("hex"), projectionSha256: sha256Hex(projection), namespaceHex: namespace.toString("hex") };
}
