import { fail } from "../authored-field-wire/errors.mjs";
import { encBytes, encStr, i64be, u32be, u64be } from "../task-command-wire/encoding.mjs";
import {
  ASCII_PRINTABLE, BINDING_MAX_TTL_NS, CALLER_PURPOSE, ENUMS, EXACT_HASH_BYTES,
  INT64_MAX, KIND_RECEIPT, KIND_REGISTER, KIND_REVOKE, MAX_ENDPOINT_BYTES,
  MAX_ID_BYTES, MAX_LEAF_DER_BYTES, MAX_TS_SECONDS, MAX_UDS_ENDPOINT_BYTES,
  MIN_LEAF_DER_BYTES, MIN_TS_SECONDS, TRANSPORT_NAMED_PIPE, TRANSPORT_UDS,
} from "./constants.mjs";

const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;
const FORBIDDEN_ENDPOINT = /(?:^tcp:\/\/|^https?:\/\/|^ws:\/\/|127\.0\.0\.1|localhost|\[::1\]|\.\.)/iu;
const PEM_MARKER = Buffer.from("-----BEGIN ", "ascii");

export function checkText(value, maxBytes, allowEmpty, name, guards) {
  if (typeof value !== "string") fail("INVALID_ARGUMENT", null, `${name} must be string`);
  if (value === "" && allowEmpty) return "";
  if (!guards.has("canonicalIdentifiers")) return value;
  const len = Buffer.byteLength(value, "utf8");
  if (len < 1 || len > maxBytes || value.trim() !== value || CONTROL_OR_SURROGATE.test(value)) fail("INVALID_ARGUMENT", null, `invalid identifier ${name}`);
  return value;
}

export function checkInt64Range(value, min, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("signedBigIntAndDecimals") && (value < min || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside [${min}, INT64_MAX]`);
  return value < 0n ? 0n : value;
}

export function checkEnum(value, table, guardName, guards) {
  if (!Number.isInteger(value)) fail("INVALID_ARGUMENT", null, "enum must be integer");
  if (guards.has(guardName) && !table.byNumber.has(value)) fail("INVALID_ARGUMENT", null, `invalid enum value ${value}`);
  return value;
}

export function encodeTimestamp(ts, name) {
  if (!ts || ts.seconds < MIN_TS_SECONDS || ts.seconds > MAX_TS_SECONDS || ts.nanos < 0 || ts.nanos >= 1_000_000_000) fail("INVALID_ARGUMENT", null, `invalid timestamp ${name}`);
  return { bytes: Buffer.concat([i64be(ts.seconds), u32be(ts.nanos)]), nanos: ts.seconds * 1_000_000_000n + BigInt(ts.nanos) };
}

export function checkExpiry(sentNanos, expTs, maxNs, name, guards) {
  const exp = encodeTimestamp(expTs, name), delta = exp.nanos - sentNanos;
  if (guards.has("expiryAndCountBounds") && (delta <= 0n || delta > maxNs)) fail("INVALID_ARGUMENT", null, `${name} outside (0, ${maxNs}ns]`);
  return exp.bytes;
}

export function encodePin(pin, name, guards) {
  if (!pin) fail("INVALID_ARGUMENT", null, `missing ${name}`);
  const alg = checkEnum(pin.algorithm, ENUMS.PIN_ALGORITHMS, "cryptoPinAndEndpointBounds", guards);
  const spki = pin.spki_sha256, der = pin.leaf_certificate_der;
  if (guards.has("cryptoPinAndEndpointBounds")) {
    if (spki.length !== EXACT_HASH_BYTES) fail("INVALID_ARGUMENT", null, `${name}.spki_sha256 must be 32 bytes`);
    const badDer = der.length < MIN_LEAF_DER_BYTES || der.length > MAX_LEAF_DER_BYTES || der[0] !== 0x30 || der.includes(PEM_MARKER);
    if (badDer) fail("INVALID_ARGUMENT", null, `${name}.leaf_certificate_der must be bounded ASN.1 DER`);
  }
  return Buffer.concat([u32be(alg), encBytes(spki), encBytes(der)]);
}

export function encodeEndpoint(ep, guards) {
  if (!ep) fail("INVALID_ARGUMENT", null, "missing LocalEndpointRef");
  const kind = checkEnum(ep.transport_kind, ENUMS.TRANSPORT_KINDS, "cryptoPinAndEndpointBounds", guards);
  const addr = checkText(ep.endpoint_address, MAX_ENDPOINT_BYTES, false, "endpoint_address", guards);
  if (guards.has("cryptoPinAndEndpointBounds")) {
    const udsOk = kind === TRANSPORT_UDS && addr.startsWith("/") && Buffer.byteLength(addr, "utf8") <= MAX_UDS_ENDPOINT_BYTES;
    const pipeOk = kind === TRANSPORT_NAMED_PIPE && addr.startsWith("\\\\.\\pipe\\LOCAL\\");
    if (FORBIDDEN_ENDPOINT.test(addr) || (!udsOk && !pipeOk)) fail("INVALID_ARGUMENT", null, "forbidden local endpoint");
  }
  return Buffer.concat([u32be(kind), encStr(addr)]);
}

export function encodeLinkage(l, sentNanos, guards) {
  if (!l) fail("INVALID_ARGUMENT", null, "missing BindingLinkage");
  const purpose = checkText(l.purpose, MAX_ID_BYTES, false, "purpose", guards);
  if (guards.has("canonicalIdentifiers") && purpose !== CALLER_PURPOSE) fail("INVALID_ARGUMENT", null, `invalid purpose ${purpose}`);
  return Buffer.concat([
    encStr(checkText(l.binding_id, MAX_ID_BYTES, false, "binding_id", guards)),
    encStr(checkText(l.tenant_id, MAX_ID_BYTES, false, "tenant_id", guards)),
    encStr(checkText(l.actor_id, MAX_ID_BYTES, false, "actor_id", guards)),
    encStr(checkText(l.device_id, MAX_ID_BYTES, false, "device_id", guards)),
    encStr(checkText(l.session_id, MAX_ID_BYTES, false, "session_id", guards)),
    u64be(checkInt64Range(l.session_epoch, 1n, "session_epoch", guards)),
    encStr(checkText(l.window_instance_id, MAX_ID_BYTES, false, "window_instance_id", guards)),
    encStr(checkText(l.document_generation, MAX_ID_BYTES, false, "document_generation", guards)),
    u64be(checkInt64Range(l.binding_generation, 1n, "binding_generation", guards)),
    encStr(checkText(l.caller_reference, MAX_ID_BYTES, false, "caller_reference", guards)),
    encStr(purpose),
    checkExpiry(sentNanos, l.expires_at, BINDING_MAX_TTL_NS, "linkage.expires_at", guards),
  ]);
}

const BINDING_RECEIPT_KINDS = new Set([KIND_REGISTER, KIND_REVOKE]);

export function encodeReceipt(r, guards) {
  const ackSeq = checkInt64Range(r.acked_sequence, 1n, "acked_sequence", guards);
  const ackOp = checkText(r.acked_operation_id, MAX_ID_BYTES, false, "acked_operation_id", guards);
  if (guards.has("canonicalIdentifiers") && !ASCII_PRINTABLE.test(ackOp)) fail("INVALID_ARGUMENT", null, "invalid acked_operation_id");
  const ackKind = checkEnum(r.acked_kind, ENUMS.RECORD_KINDS, "expiryAndCountBounds", guards);
  if (guards.has("expiryAndCountBounds") && ackKind === KIND_RECEIPT) fail("INVALID_ARGUMENT", null, "receipt cannot ack another receipt");
  const disp = checkEnum(r.disposition, ENUMS.RECEIPT_DISPOSITIONS, "expiryAndCountBounds", guards);
  const needsBinding = BINDING_RECEIPT_KINDS.has(ackKind);
  const bindingId = checkText(r.binding_id, MAX_ID_BYTES, !needsBinding, "receipt.binding_id", guards);
  const bindingGen = checkInt64Range(r.binding_generation, BigInt(needsBinding), "receipt.binding_generation", guards);
  if (guards.has("expiryAndCountBounds") && !needsBinding && (bindingId !== "" || bindingGen !== 0n)) {
    fail("INVALID_ARGUMENT", null, "non-binding receipt must omit binding_id and binding_generation");
  }
  return Buffer.concat([u64be(ackSeq), encStr(ackOp), u32be(ackKind), u32be(disp), encStr(bindingId), u64be(bindingGen), encodeTimestamp(r.recorded_at, "recorded_at").bytes]);
}
