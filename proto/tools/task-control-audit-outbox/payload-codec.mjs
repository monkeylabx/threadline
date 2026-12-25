import {
  MAX_ID_BYTES, MAX_INT64, MESSAGE_COMMITTED_PAYLOAD_KIND,
  OUTBOX_PAYLOAD_HARD_LIMIT, TASK_CONTROL_PAYLOAD_CEILING,
} from "./constants.mjs";
import { assertExactKeys, fail, isCanonicalId, parsePositiveBigInt, parseTimestamp } from "./codec.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const OPT_INNER = { optStr: "str", optU64: "u64", optTs: "ts" };

function checkPayloadLength(length, maxBytes, guards) {
  if (!guards.has("eventPayloadBounds")) return;
  if (length > Math.min(OUTBOX_PAYLOAD_HARD_LIMIT, TASK_CONTROL_PAYLOAD_CEILING, maxBytes)) fail("payload-too-large", "ceiling");
}

function encodeFixedScalar(kind, val, allowed) {
  if (kind === "u32") {
    if (!Number.isInteger(val) || val < 1 || val > 0x7fffffff) fail("invalid-value", "u32");
    const b = Buffer.alloc(4); b.writeUInt32BE(val, 0); return b;
  }
  if (kind === "u64") { const b = Buffer.alloc(8); b.writeBigUInt64BE(parsePositiveBigInt(val), 0); return b; }
  if (kind === "enum") {
    if (!Number.isInteger(val) || !allowed.includes(val)) fail("invalid-value", "enum");
    return Buffer.from([val]);
  }
  const ts = parseTimestamp(val), b = Buffer.alloc(12);
  b.writeBigInt64BE(ts.seconds, 0); b.writeUInt32BE(ts.nanos, 8);
  return b;
}

function encodeField(spec, val) {
  const [kind, , allowed] = spec, inner = OPT_INNER[kind];
  if (inner) return val === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), encodeField([inner, "", allowed], val)]);
  if (kind !== "str") return encodeFixedScalar(kind, val, allowed);
  if (!isCanonicalId(val)) fail("invalid-value", "id");
  const raw = Buffer.from(val, "utf8"), len = Buffer.alloc(4);
  len.writeUInt32BE(raw.length, 0);
  return Buffer.concat([len, raw]);
}

function decodeStr(buf, offset) {
  if (offset + 4 > buf.length) fail("invalid-value", "str len");
  const len = buf.readUInt32BE(offset);
  if (len < 1 || len > MAX_ID_BYTES || offset + 4 + len > buf.length) fail("invalid-value", "bad str len");
  let text;
  try { text = UTF8_STRICT.decode(buf.subarray(offset + 4, offset + 4 + len)); } catch { fail("invalid-value", "utf8"); }
  if (!isCanonicalId(text)) fail("invalid-value", "id");
  return { value: text, next: offset + 4 + len };
}

function decodeIntScalar(kind, buf, offset) {
  if (kind === "u32") {
    if (offset + 4 > buf.length) fail("invalid-value", "u32");
    const val = buf.readUInt32BE(offset);
    if (val < 1 || val > 0x7fffffff) fail("invalid-value", "u32 range");
    return { value: val, next: offset + 4 };
  }
  if (offset + 8 > buf.length) fail("invalid-value", "u64");
  const val = buf.readBigUInt64BE(offset);
  if (val < 1n || val > MAX_INT64) fail("invalid-value", "u64 range");
  return { value: val.toString(), next: offset + 8 };
}

function decodeScalar(kind, buf, offset, allowed) {
  if (kind === "str") return decodeStr(buf, offset);
  if (kind === "u32" || kind === "u64") return decodeIntScalar(kind, buf, offset);
  if (kind === "enum") {
    if (offset + 1 > buf.length || !allowed.includes(buf[offset])) fail("invalid-value", "enum");
    return { value: buf[offset], next: offset + 1 };
  }
  if (offset + 12 > buf.length || buf.readUInt32BE(offset + 8) > 999_999_999) fail("invalid-value", "ts");
  return { value: { seconds: buf.readBigInt64BE(offset), nanos: buf.readUInt32BE(offset + 8) }, next: offset + 12 };
}

function decodeField(spec, buf, offset) {
  const [kind, , allowed] = spec, inner = OPT_INNER[kind];
  if (!inner) return decodeScalar(kind, buf, offset, allowed);
  if (offset + 1 > buf.length) fail("invalid-value", "opt tag");
  if (buf[offset] === 0) return { value: null, next: offset + 1 };
  if (buf[offset] !== 1) fail("invalid-value", "bad opt tag");
  return decodeScalar(inner, buf, offset + 1, allowed);
}

export function encodeC2Payload(spec, data, guards) {
  const names = [];
  for (const f of spec.fields) names.push(f[1]);
  if (guards.has("eventMinimization")) assertExactKeys(data, names, "invalid-shape");
  const chunks = [Buffer.from([spec.payloadKind, spec.schemaVersion])];
  for (const f of spec.fields) chunks.push(encodeField(f, data[f[1]]));
  const out = Buffer.concat(chunks);
  checkPayloadLength(out.length, spec.maxPayloadBytes, guards);
  return out;
}

export function decodeC2Payload(spec, buf, guards) {
  checkPayloadLength(buf.length, spec.maxPayloadBytes, guards);
  if (buf.length < 2) fail("invalid-value", "header");
  if (guards.has("eventRegistryAndRouting")) {
    const badKind = buf[0] === MESSAGE_COMMITTED_PAYLOAD_KIND || buf[0] !== spec.payloadKind;
    if (badKind || buf[1] !== spec.schemaVersion) fail("registry-unknown", "payload header");
  }
  let offset = 2;
  const decoded = {};
  for (const f of spec.fields) { const r = decodeField(f, buf, offset); decoded[f[1]] = r.value; offset = r.next; }
  if (guards.has("eventPayloadBounds") && offset !== buf.length) fail("invalid-value", "trailing bytes");
  return decoded;
}
