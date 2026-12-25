import { fail } from "../authored-field-wire/errors.mjs";
import { scanFields } from "../authored-field-wire/wire-codec.mjs";
import { MAX_FRAME_BYTES, MESSAGE_SCHEMAS, MIN_FRAME_BYTES } from "./constants.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const VARINT_KINDS = new Set(["uint64", "int64", "uint32", "enum", "recordKind"]);
const SCALAR_DEFAULTS = {
  string: "", uint64: 0n, int64: 0n, uint32: 0, enum: 0,
  bytes: Buffer.alloc(0), recordKind: { code: 0, rawName: null },
};

export function initObject(fields) {
  const out = { $present: new Set(), $oneof: {} };
  for (const s of fields) {
    const nullable = Boolean(s.oneof || !Object.hasOwn(SCALAR_DEFAULTS, s.kind));
    out[s.name] = nullable ? null : SCALAR_DEFAULTS[s.kind];
  }
  return out;
}

export function assignField(out, spec, val, strictDup) {
  const hasOneof = Boolean(spec.oneof && out.$oneof[spec.oneof]);
  if (strictDup && (out.$present.has(spec.name) || hasOneof)) fail("INVALID_ARGUMENT", null, `duplicate field ${spec.name}`);
  out.$present.add(spec.name);
  if (spec.oneof) out.$oneof[spec.oneof] = spec.name;
  out[spec.name] = val;
}

export function unframeU32be(payload, guards) {
  const rawBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "hex");
  if (!guards.has("u32beFraming")) return rawBuf.length >= 4 ? rawBuf.subarray(4) : rawBuf;
  if (rawBuf.length < 4) fail("INVALID_ARGUMENT", null, "truncated u32be frame header");
  const declared = rawBuf.readUInt32BE(0);
  if (declared < MIN_FRAME_BYTES) fail("INVALID_ARGUMENT", null, "u32be frame length must be positive");
  if (declared > MAX_FRAME_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `frame exceeds ${MAX_FRAME_BYTES} bytes`);
  if (rawBuf.length !== declared + 4) fail("INVALID_ARGUMENT", null, "u32be frame length mismatch");
  return rawBuf.subarray(4);
}

function decodeBinaryVarint(spec, rawVal, strict) {
  if (spec.kind === "uint64") return rawVal;
  if (spec.kind === "int64") return BigInt.asIntN(64, rawVal);
  if (spec.kind === "uint32") {
    if (strict && rawVal > 0xffffffffn) fail("INVALID_ARGUMENT", null, `${spec.name} exceeds uint32`);
    return Number(rawVal & 0xffffffffn);
  }
  if (strict && rawVal > 0x7fffffffn) fail("INVALID_ARGUMENT", null, `enum varint overflow on ${spec.name}`);
  const code = Number(rawVal & 0x7fffffffn);
  return spec.kind === "recordKind" ? { code, rawName: null } : code;
}

function decodeBinaryLength(spec, rawBytes, guards) {
  if (spec.kind === "bytes") return Buffer.from(rawBytes);
  if (spec.kind === "string") {
    try { return UTF8_STRICT.decode(rawBytes); }
    catch { return guards.has("binaryWireStrictness") ? fail("INVALID_ARGUMENT", null, `invalid UTF-8 on ${spec.name}`) : ""; }
  }
  const msg = parseBinaryMessage(spec.kind === "timestamp" ? "Timestamp" : spec.schema, rawBytes, guards);
  return spec.kind === "timestamp" ? { seconds: msg.seconds, nanos: msg.nanos } : msg;
}

function applyBinaryField(out, spec, field, strict, guards) {
  if (!spec) { if (strict) fail("INVALID_ARGUMENT", null, `unknown tag ${field.number}`); return; }
  const wantWire = VARINT_KINDS.has(spec.kind) ? 0 : 2;
  if (field.wireType !== wantWire) { if (strict) fail("INVALID_ARGUMENT", null, `wrong wire type on ${spec.name}`); return; }
  const value = wantWire === 0 ? decodeBinaryVarint(spec, field.value, strict) : decodeBinaryLength(spec, field.value, guards);
  assignField(out, spec, value, strict);
}

export function parseBinaryMessage(schemaName, bytes, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byTag = new Map(), out = initObject(fields), strict = guards.has("binaryWireStrictness");
  for (const s of fields) byTag.set(s.tag, s);
  let scanned = [];
  try { scanned = scanFields(bytes); } catch (err) { if (strict) throw err; }
  for (const f of scanned) applyBinaryField(out, byTag.get(f.number), f, strict, guards);
  return out;
}

export function decodeBinaryFrame(payload, guards) {
  const body = unframeU32be(payload, guards);
  return { parsed: parseBinaryMessage("BootstrapControlFrame", body, guards), rawPayload: body };
}
