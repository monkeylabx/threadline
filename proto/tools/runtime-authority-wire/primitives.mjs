import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { encBytes, encSortedSet, encStr, i64be, u8, u32be, u64be } from "../task-command-wire/encoding.mjs";
import { ASCII_PRINTABLE, CONTROL_PROFILE, INT64_MAX, MAX_ID_BYTES, MAX_TS_SECONDS, MESSAGE_SCHEMAS, MIN_TS_SECONDS } from "./constants.mjs";

const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;

export function checkText(value, maxBytes, allowEmpty, name, guards) {
  if (typeof value !== "string") fail("INVALID_ARGUMENT", null, `${name} must be string`);
  if (value === "" && allowEmpty) return "";
  if (!guards.has("canonicalIdentifiers")) return value;
  const len = Buffer.byteLength(value, "utf8");
  if (![len >= 1, len <= maxBytes, value.trim() === value, !CONTROL_OR_SURROGATE.test(value)].every(Boolean)) fail("INVALID_ARGUMENT", null, `invalid text ${name}`);
  return value;
}

export function checkInt64(value, min, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("canonicalIdentifiers") && (value < min || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside [${min}, INT64_MAX]`);
  return value < 0n ? 0n : value;
}

export function checkEnum(value, spec, guards) {
  if (!Number.isInteger(value)) fail("INVALID_ARGUMENT", null, `${spec.name} must be integer`);
  if (spec.allowZero && value === 0) return 0;
  if (!guards.has("profileAndSliceAMode") || spec.table.byNumber.has(value)) return value;
  if (spec.unknownUnimplemented && value !== 0) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported ${spec.name}`);
  fail("INVALID_ARGUMENT", null, `invalid enum ${spec.name}=${value}`);
}

function encodeStringScalar(spec, val, g) {
  let clean = val;
  if (spec.opId) {
    if (g.has("canonicalIdentifiers") && ![typeof val === "string", val.length >= 1, val.length <= MAX_ID_BYTES, ASCII_PRINTABLE.test(val)].every(Boolean)) fail("INVALID_ARGUMENT", null, "invalid operation_id");
  } else clean = checkText(val, spec.maxBytes ?? MAX_ID_BYTES, Boolean(spec.allowEmpty), spec.name, g);
  if (spec.profile && g.has("profileAndSliceAMode") && clean !== CONTROL_PROFILE) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported profile ${clean}`);
  return encStr(clean);
}

function encodeTs(ts, name) {
  if (!ts || ![ts.seconds >= MIN_TS_SECONDS, ts.seconds <= MAX_TS_SECONDS, ts.nanos >= 0, ts.nanos < 1_000_000_000].every(Boolean)) fail("INVALID_ARGUMENT", null, `invalid timestamp ${name}`);
  return Buffer.concat([i64be(ts.seconds), u32be(ts.nanos)]);
}

function encodeNumScalar(spec, val, g) {
  if (spec.kind === "uint32") { if (!isUint32(val) || (spec.pos && val < 1)) fail("INVALID_ARGUMENT", null, `invalid ${spec.name}`); return u32be(val); }
  if (spec.kind === "enum") return u32be(checkEnum(val, spec, g));
  const n = checkInt64(val, BigInt(spec.min ?? 1), spec.name, g);
  return spec.kind === "int64" ? i64be(n) : u64be(n);
}

function encodeScalarField(spec, val, g) {
  if (spec.kind === "string") return encodeStringScalar(spec, val, g);
  if (spec.kind === "bytes") return encBytes(val);
  if (spec.kind === "bool") return u8(val ? 1 : 0);
  if (spec.kind === "timestamp") return encodeTs(val, spec.name);
  return encodeNumScalar(spec, val, g);
}

function encodeRepeated(spec, val, g) {
  const setG = g.has("actionBindingGrammar") ? new Set(["setUniquenessAndTimestamps"]) : new Set(), entries = [];
  for (const item of val) entries.push({ sortKey: spec.kind === "enum" ? u32be(item) : Buffer.from(item, "utf8"), encoded: encodeScalarField(spec, item, g) });
  return encSortedSet(entries, setG, spec.name);
}

function encodeField(spec, val, g) {
  if (spec.repeated) return encodeRepeated(spec, val, g);
  if (spec.optional) return val === null ? u8(0) : Buffer.concat([u8(1), spec.kind === "message" ? encodeCanonicalMessage(spec.schema, val, g) : encodeScalarField(spec, val, g)]);
  return spec.kind === "message" ? (val ? encodeCanonicalMessage(spec.schema, val, g) : fail("INVALID_ARGUMENT", null, `missing ${spec.name}`)) : encodeScalarField(spec, val, g);
}

export function encodeCanonicalMessage(schemaName, obj, g, skip = null) {
  const chunks = [];
  for (const spec of MESSAGE_SCHEMAS[schemaName]) if (!skip || !skip.has(spec.name)) chunks.push(encodeField(spec, obj[spec.name], g));
  return Buffer.concat(chunks);
}
