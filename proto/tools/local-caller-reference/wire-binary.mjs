import { fail } from "../authored-field-wire/errors.mjs";
import { scanFields } from "../authored-field-wire/wire-codec.mjs";
import { MAX_FRAME_BYTES, MESSAGE_SCHEMAS } from "./constants.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const VARINT_KINDS = new Set(["bool", "uint64", "int64", "uint32", "enum", "authMode"]);
const SCALAR_DEFAULTS = {
  string: "", bool: false, uint64: 0n, int64: 0n, uint32: 0, enum: 0,
  authMode: { code: 0, rawName: null },
};

export function initMessage(fields) {
  const out = { $present: new Set() };
  for (const s of fields) {
    const hasDef = Object.hasOwn(SCALAR_DEFAULTS, s.kind);
    out[s.name] = hasDef ? (s.kind === "authMode" ? { code: 0, rawName: null } : SCALAR_DEFAULTS[s.kind]) : null;
  }
  return out;
}

export function assignSingle(out, spec, val, strictDup) {
  if (strictDup && out.$present.has(spec.name)) fail("INVALID_ARGUMENT", null, `duplicate field ${spec.name}`);
  out.$present.add(spec.name);
  out[spec.name] = val;
}

function decodeBinVarint(spec, rawVal, strict) {
  if (spec.kind === "uint64") return rawVal;
  if (spec.kind === "int64") return BigInt.asIntN(64, rawVal);
  const max = spec.kind === "bool" ? 1n : spec.kind === "uint32" ? 0xffffffffn : 0x7fffffffn;
  if (strict && rawVal > max) fail("INVALID_ARGUMENT", null, `scalar overflow on ${spec.name}`);
  if (spec.kind === "bool") return rawVal !== 0n;
  const code = Number(rawVal & max);
  return spec.kind === "authMode" ? { code, rawName: null } : code;
}

function decodeBinLength(spec, raw, guards) {
  if (spec.kind === "string") {
    try { return UTF8_STRICT.decode(raw); }
    catch { return guards.has("binaryWireStrictness") ? fail("INVALID_ARGUMENT", null, `invalid UTF-8 on ${spec.name}`) : ""; }
  }
  const msg = parseBinaryMessage(spec.kind === "timestamp" ? "Timestamp" : spec.schema, raw, guards);
  return spec.kind === "timestamp" ? { seconds: msg.seconds, nanos: msg.nanos } : msg;
}

function applyBinField(out, spec, field, guards) {
  const strict = guards.has("binaryWireStrictness");
  if (!spec) { if (strict) fail("INVALID_ARGUMENT", null, `unknown tag ${field.number}`); return; }
  const wantWire = VARINT_KINDS.has(spec.kind) ? 0 : 2;
  if (field.wireType !== wantWire) { if (strict) fail("INVALID_ARGUMENT", null, `wrong wire type on ${spec.name}`); return; }
  const val = wantWire === 0 ? decodeBinVarint(spec, field.value, strict) : decodeBinLength(spec, field.value, guards);
  assignSingle(out, spec, val, strict);
}

export function parseBinaryMessage(schemaName, bytes, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byTag = new Map(), out = initMessage(fields);
  for (const s of fields) byTag.set(s.tag, s);
  let scanned = [];
  try { scanned = scanFields(bytes); } catch (err) { if (guards.has("binaryWireStrictness")) throw err; }
  for (const f of scanned) applyBinField(out, byTag.get(f.number), f, guards);
  return out;
}

export function decodeBinaryFrame(schemaName, payload, guards) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "hex");
  if (guards.has("frameSizeBound") && buf.length > MAX_FRAME_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${schemaName} exceeds ${MAX_FRAME_BYTES} bytes`);
  return parseBinaryMessage(schemaName, buf, guards);
}
