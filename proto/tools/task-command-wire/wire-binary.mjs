import { ALL_GUARDS as AUTHORED_GUARDS } from "../authored-field-wire/constants.mjs";
import { fail } from "../authored-field-wire/errors.mjs";
import { decodeVarint, scanFields, validateBinaryWrapper } from "../authored-field-wire/wire-codec.mjs";
import { MESSAGE_SCHEMAS } from "./constants.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const VARINT_KINDS = new Set(["bool", "uint64", "int64", "uint32", "enum"]);
const SCALAR_DEFAULTS = { string: "", bool: false, uint64: 0n, int64: 0n, uint32: 0, enum: 0 };

export function initMessageObject(fields) {
  const out = { $present: new Set(), $oneof: {} };
  for (const s of fields) out[s.name] = s.repeated ? [] : s.kind === "bytes" ? Buffer.alloc(0) : (s.optional || s.oneof || !Object.hasOwn(SCALAR_DEFAULTS, s.kind) ? null : SCALAR_DEFAULTS[s.kind]);
  return out;
}

export function assignSingleField(out, spec, val, strictDuplicates) {
  if (strictDuplicates && (out.$present.has(spec.name) || Boolean(spec.oneof && out.$oneof[spec.oneof]))) fail("INVALID_ARGUMENT", null, `duplicate field ${spec.name}`);
  out.$present.add(spec.name);
  if (spec.oneof) out.$oneof[spec.oneof] = spec.name;
  out[spec.name] = val;
}

const decodeEnumVarint = (raw, name, guards) => (raw <= 0x7fffffffn ? Number(raw) : (guards.has("enumAndSliceAMode") ? fail("INVALID_ARGUMENT", null, `enum varint overflow on ${name}`) : 0));

function appendPackedEnums(target, bytes, name, guards) {
  if (bytes.length === 0) fail("INVALID_ARGUMENT", null, `empty packed ${name}`);
  for (let pos = 0; pos < bytes.length;) {
    const item = decodeVarint(bytes, pos);
    target.push(decodeEnumVarint(item.value, name, guards));
    pos = item.next;
  }
}

function decodeBinaryLengthDelimited(spec, rawBytes, ctx, guards) {
  if (spec.kind === "bytes") return Buffer.from(rawBytes);
  if (spec.kind === "string") { try { return UTF8_STRICT.decode(rawBytes); } catch { return fail("INVALID_ARGUMENT", null, `invalid UTF-8 on ${spec.name}`); } }
  if (spec.kind === "devAuthored") return validateBinaryWrapper(rawBytes, { ...ctx.authored, slot: spec.slot }, guards.has("authoredSlotComposition") ? new Set(AUTHORED_GUARDS) : new Set(["binaryWireStrictness"]));
  const msg = parseBinaryMessage(spec.kind === "timestamp" ? "Timestamp" : spec.schema, rawBytes, ctx, guards);
  return spec.kind === "timestamp" ? { seconds: msg.seconds, nanos: msg.nanos } : msg;
}

function decodeBinaryVarint(spec, rawVal, guards) {
  if (spec.kind === "bool") return rawVal > 1n ? fail("INVALID_ARGUMENT", null, `invalid bool on ${spec.name}`) : rawVal === 1n;
  if (spec.kind === "uint64") return rawVal;
  if (spec.kind === "int64") return BigInt.asIntN(64, rawVal);
  if (spec.kind === "uint32") return rawVal > 0xffffffffn ? fail("INVALID_ARGUMENT", null, `${spec.name} exceeds uint32`) : Number(rawVal);
  return decodeEnumVarint(rawVal, spec.name, guards);
}

function recordBinaryField(out, spec, field, ctx, guards) {
  if (spec.repeated && spec.kind === "enum" && field.wireType === 2) { appendPackedEnums(out[spec.name], field.value, spec.name, guards); return; }
  const isVarint = VARINT_KINDS.has(spec.kind);
  if (field.wireType !== (isVarint ? 0 : 2)) fail("INVALID_ARGUMENT", null, `wrong wire type on ${spec.name}`);
  const val = isVarint ? decodeBinaryVarint(spec, field.value, guards) : decodeBinaryLengthDelimited(spec, field.value, ctx, guards);
  if (spec.repeated) out[spec.name].push(val);
  else assignSingleField(out, spec, val, guards.has("binaryUnknownOrDuplicateTag"));
}

export function parseBinaryMessage(schemaName, bytes, ctx, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byTag = new Map(), out = initMessageObject(fields);
  for (const spec of fields) byTag.set(spec.tag, spec);
  for (const field of scanFields(bytes)) {
    const spec = byTag.get(field.number);
    if (spec) recordBinaryField(out, spec, field, ctx, guards);
    else if (guards.has("binaryUnknownOrDuplicateTag")) fail("INVALID_ARGUMENT", null, `unknown tag ${field.number}`);
  }
  return out;
}
