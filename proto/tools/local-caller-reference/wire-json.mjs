import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { scanJsonObject } from "../authored-field-wire/json-scanner.mjs";
import { ENUMS, INT64_MAX, MAX_FRAME_BYTES, MESSAGE_SCHEMAS } from "./constants.mjs";
import { assignSingle, decodeBinaryFrame, initMessage } from "./wire-binary.mjs";

const UINT64_MAX = 0xffffffffffffffffn, INT64_MIN = -9223372036854775808n;
const DEC_INT = /^-?(?:0|[1-9][0-9]*)$/u;
const RFC3339_UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u;
const INT64_KINDS = new Set(["uint64", "int64"]);
const BASIC_TYPE = { bool: "boolean", string: "string" };

function scanStringToken(src, openIdx) {
  let escaped = false, i = openIdx + 1;
  while (i < src.length && src[i] !== '"') {
    if (src[i] === "\\") { escaped = true; i += 2; continue; }
    i += 1;
  }
  return { end: i, escaped };
}

function assertNoEscapedKeys(src) {
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== '"') continue;
    const tok = scanStringToken(src, i);
    i = tok.end;
    if (!tok.escaped) continue;
    let j = i + 1;
    while (j < src.length && /\s/u.test(src[j])) j += 1;
    if (src[j] === ":") fail("INVALID_ARGUMENT", null, "escaped JSON key rejected");
  }
}

function parseRfc3339Utc(val, guards) {
  const m = typeof val === "string" ? RFC3339_UTC.exec(val) : null;
  if (!m) return guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, "timestamp must use UTC Z format") : { seconds: 0n, nanos: 0 };
  const iso = `${m[1]}.000Z`, ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) fail("INVALID_ARGUMENT", null, "invalid calendar timestamp");
  return { seconds: BigInt(ms) / 1000n, nanos: m[2] ? Number(m[2].padEnd(9, "0")) : 0 };
}

function parseJson64(val, isSigned, name, guards) {
  if (typeof val !== "string" || !DEC_INT.test(val)) {
    return guards.has("signedBigIntBounds") ? fail("INVALID_ARGUMENT", null, `${name} must be decimal string`) : BigInt(Math.trunc(Number(val) || 0));
  }
  const n = BigInt(val), min = isSigned ? INT64_MIN : 0n, max = isSigned ? INT64_MAX : UINT64_MAX;
  return n < min || n > max ? fail("INVALID_ARGUMENT", null, `${name} overflows 64-bit bound`) : n;
}

function decodeJsonAuthMode(val) {
  if (typeof val === "string") {
    const known = Object.hasOwn(ENUMS.AUTH_MODES.byName, val);
    return { code: known ? ENUMS.AUTH_MODES.byName[val] : -1, rawName: val };
  }
  if (Number.isInteger(val) && val >= 0 && val <= 0x7fffffff) return { code: val, rawName: null };
  return fail("INVALID_ARGUMENT", null, "invalid LocalCallerAuthMode token");
}

function decodeJsonEnum(spec, val, guards) {
  if (typeof val === "string") {
    if (Object.hasOwn(spec.table.byName, val)) return spec.table.byName[val];
    return guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, `unknown enum ${val}`) : 0;
  }
  return Number.isInteger(val) ? val : fail("INVALID_ARGUMENT", null, `${spec.name} must be enum`);
}

function decodeJsonScalar(spec, raw, guards) {
  let val;
  try { val = JSON.parse(raw); } catch { fail("INVALID_ARGUMENT", null, `malformed JSON on ${spec.name}`); }
  if (spec.kind === "timestamp") return parseRfc3339Utc(val, guards);
  if (spec.kind === "authMode") return decodeJsonAuthMode(val);
  if (spec.kind === "enum") return decodeJsonEnum(spec, val, guards);
  if (INT64_KINDS.has(spec.kind)) return parseJson64(val, spec.kind === "int64", spec.name, guards);
  const ok = spec.kind === "uint32" ? isUint32(val) : typeof val === BASIC_TYPE[spec.kind];
  return ok ? val : fail("INVALID_ARGUMENT", null, `invalid ${spec.kind} on ${spec.name}`);
}

function applyJsonEntry(out, spec, entry, guards) {
  const strict = guards.has("jsonWireStrictness");
  if (!spec || entry.raw === "null") { if (strict) fail("INVALID_ARGUMENT", null, `unknown or null JSON key ${entry.key}`); return; }
  const val = spec.kind === "message" ? parseJsonMessage(spec.schema, entry.raw, guards) : decodeJsonScalar(spec, entry.raw, guards);
  assignSingle(out, spec, val, strict);
}

export function parseJsonMessage(schemaName, src, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byKey = new Map(), out = initMessage(fields);
  for (const s of fields) { byKey.set(s.name, s); byKey.set(s.camel, s); }
  for (const entry of scanJsonObject(src)) applyJsonEntry(out, byKey.get(entry.key), entry, guards);
  return out;
}

export function decodeWireMessage(schemaName, transport, payload, guards) {
  if (transport === "binary") return decodeBinaryFrame(schemaName, payload, guards);
  const buf = Buffer.from(payload, "utf8");
  if (guards.has("frameSizeBound") && buf.length > MAX_FRAME_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${schemaName} exceeds ${MAX_FRAME_BYTES} bytes`);
  const text = buf.toString("utf8");
  if (guards.has("jsonWireStrictness")) assertNoEscapedKeys(text);
  return parseJsonMessage(schemaName, text, guards);
}
