import { fail } from "../authored-field-wire/errors.mjs";
import { decodeVarint, scanFields } from "../authored-field-wire/wire-codec.mjs";
import { MAX_FRAME_BYTES, MESSAGE_SCHEMAS } from "./constants.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true }), VARINT_KINDS = new Set(["bool", "uint64", "int64", "uint32", "enum"]);
const SCALAR_DEFAULTS = { string: "", bool: false, uint64: 0n, int64: 0n, uint32: 0, enum: 0 };

function defaultVal(s) { return s.repeated ? [] : s.kind === "bytes" ? Buffer.alloc(0) : (s.optional || !Object.hasOwn(SCALAR_DEFAULTS, s.kind) ? null : SCALAR_DEFAULTS[s.kind]); }

export function initMessage(fields) { const out = { $present: new Set() }; for (const s of fields) out[s.name] = defaultVal(s); return out; }

export function assignSingle(out, spec, val, strictDup) {
  if (strictDup && out.$present.has(spec.name)) fail("INVALID_ARGUMENT", null, `duplicate field ${spec.name}`);
  out.$present.add(spec.name);
  out[spec.name] = val;
}

function decodeBinScalar(spec, rawVal, strict) {
  if (spec.kind === "uint64") return rawVal;
  if (spec.kind === "int64") return BigInt.asIntN(64, rawVal);
  const max = spec.kind === "bool" ? 1n : spec.kind === "uint32" ? 0xffffffffn : 0x7fffffffn;
  if (strict && rawVal > max) fail("INVALID_ARGUMENT", null, `scalar overflow on ${spec.name}`);
  return spec.kind === "bool" ? rawVal !== 0n : Number(rawVal & max);
}

function decodePacked(target, spec, bytes, strict) {
  if (bytes.length === 0 && strict) fail("INVALID_ARGUMENT", null, `empty packed ${spec.name}`);
  for (let p = 0; p < bytes.length;) { const it = decodeVarint(bytes, p); target.push(decodeBinScalar(spec, it.value, strict)); p = it.next; }
}

function decodeBinBytes(spec, raw, guards) {
  if (spec.kind === "bytes") return Buffer.from(raw);
  if (spec.kind === "string") { try { return UTF8_STRICT.decode(raw); } catch { return guards.has("binaryWireStrictness") ? fail("INVALID_ARGUMENT", null, `invalid UTF-8 ${spec.name}`) : ""; } }
  const msg = parseBinaryMessage(spec.kind === "timestamp" ? "Timestamp" : spec.schema, raw, guards);
  return spec.kind === "timestamp" ? { seconds: msg.seconds, nanos: msg.nanos } : msg;
}

function applyBinField(out, spec, f, guards) {
  const strict = guards.has("binaryWireStrictness");
  if (!spec) { if (strict) fail("INVALID_ARGUMENT", null, `unknown tag ${f.number}`); return; }
  if ([spec.repeated, spec.kind === "enum", f.wireType === 2].every(Boolean)) { decodePacked(out[spec.name], spec, f.value, strict); return; }
  const isVarint = VARINT_KINDS.has(spec.kind);
  if (f.wireType !== (isVarint ? 0 : 2)) { if (strict) fail("INVALID_ARGUMENT", null, `wrong wire type ${spec.name}`); return; }
  const val = isVarint ? decodeBinScalar(spec, f.value, strict) : decodeBinBytes(spec, f.value, guards);
  if (spec.repeated) out[spec.name].push(val); else assignSingle(out, spec, val, strict);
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
  if (guards.has("binaryWireStrictness") && buf.length > MAX_FRAME_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${schemaName} exceeds ${MAX_FRAME_BYTES} bytes`);
  return parseBinaryMessage(schemaName, buf, guards);
}
