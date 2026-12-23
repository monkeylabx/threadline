import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { scanJsonObject } from "../authored-field-wire/json-scanner.mjs";
import { ENUMS, INT64_MAX, MAX_ENVELOPE_BYTES, MESSAGE_SCHEMAS } from "./constants.mjs";
import { assignField, decodeBinaryFrame, initObject } from "./wire-binary.mjs";

const UINT64_MAX = 0xffffffffffffffffn, INT64_MIN = -9223372036854775808n, DEC_INT = /^-?(?:0|[1-9][0-9]*)$/u;
const RFC3339_UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u;
const PRIMITIVE_CHECKS = { string: (v) => typeof v === "string", bool: (v) => typeof v === "boolean", uint32: isUint32 };

function parseRfc3339Utc(val, guards) {
  const match = typeof val === "string" ? RFC3339_UTC.exec(val) : null;
  if (!match) return guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, "timestamp must use UTC Z format") : { seconds: 0n, nanos: 0 };
  const isoMs = `${match[1]}.000Z`, ms = Date.parse(isoMs);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== isoMs) fail("INVALID_ARGUMENT", null, "invalid calendar timestamp");
  return { seconds: BigInt(ms) / 1000n, nanos: match[2] ? Number(match[2].padEnd(9, "0")) : 0 };
}

function parseJson64(val, isSigned, name, guards) {
  if (typeof val !== "string" || !DEC_INT.test(val)) {
    return guards.has("signedBigIntAndDecimals") ? fail("INVALID_ARGUMENT", null, `${name} must be decimal string`) : BigInt(Math.trunc(Number(val) || 0));
  }
  const big = BigInt(val), min = isSigned ? INT64_MIN : 0n, max = isSigned ? INT64_MAX : UINT64_MAX;
  return big < min || big > max ? fail("INVALID_ARGUMENT", null, `${name} overflows 64-bit bound`) : big;
}

function decodeJsonControlKind(val) {
  if (typeof val === "string") return { code: Object.hasOwn(ENUMS.CONTROL_KINDS.byName, val) ? ENUMS.CONTROL_KINDS.byName[val] : -1, rawName: val };
  if (Number.isInteger(val) && val >= 0 && val <= 0x7fffffff) return { code: val, rawName: null };
  return fail("INVALID_ARGUMENT", null, "invalid ControlKind token");
}

function decodeJsonEnum(spec, val, guards) {
  if (typeof val === "string") return Object.hasOwn(spec.table.byName, val) ? spec.table.byName[val] : (guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, `unknown enum ${val}`) : 0);
  return Number.isInteger(val) ? val : fail("INVALID_ARGUMENT", null, `${spec.name} must be enum`);
}

function decodeJsonScalar(spec, val, guards) {
  if (spec.kind === "timestamp") return parseRfc3339Utc(val, guards);
  if (spec.kind === "controlKind") return decodeJsonControlKind(val);
  if (spec.kind === "enum") return decodeJsonEnum(spec, val, guards);
  if (spec.kind === "uint64" || spec.kind === "int64") return parseJson64(val, spec.kind === "int64", spec.name, guards);
  return PRIMITIVE_CHECKS[spec.kind]?.(val) ? val : fail("INVALID_ARGUMENT", null, `invalid ${spec.kind} on ${spec.name}`);
}

function applyJsonEntry(out, spec, entry, strict, guards) {
  if (!spec || entry.raw === "null") { if (strict) fail("INVALID_ARGUMENT", null, `unknown or null JSON key ${entry.key}`); return; }
  if (spec.kind === "message") { assignField(out, spec, parseJsonMessage(spec.schema, entry.raw, guards), strict); return; }
  let parsed;
  try { parsed = JSON.parse(entry.raw); } catch { fail("INVALID_ARGUMENT", null, `malformed JSON value on ${entry.key}`); }
  assignField(out, spec, decodeJsonScalar(spec, parsed, guards), strict);
}

export function parseJsonMessage(schemaName, src, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byKey = new Map(), out = initObject(fields), strict = guards.has("jsonWireStrictness");
  for (const s of fields) { byKey.set(s.name, s); byKey.set(s.camel, s); }
  for (const entry of scanJsonObject(src)) applyJsonEntry(out, byKey.get(entry.key), entry, strict, guards);
  return out;
}

export function decodeWireFrame(schemaName, transport, payload, guards) {
  if (transport === "binary") return decodeBinaryFrame(schemaName, payload, guards);
  const rawBuf = Buffer.from(payload, "utf8");
  if (guards.has("frameAndStreamBounds") && rawBuf.length > MAX_ENVELOPE_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${schemaName} exceeds ${MAX_ENVELOPE_BYTES} bytes`);
  return parseJsonMessage(schemaName, rawBuf.toString("utf8"), guards);
}
