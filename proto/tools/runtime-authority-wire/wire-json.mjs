import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { decodeStrictBase64 } from "../authored-field-wire/json-codec.mjs";
import { scanJsonObject } from "../authored-field-wire/json-scanner.mjs";
import { INT64_MAX, MAX_FRAME_BYTES, MESSAGE_SCHEMAS } from "./constants.mjs";
import { assignSingle, decodeBinaryFrame, initMessage } from "./wire-binary.mjs";

const UINT64_MAX = 0xffffffffffffffffn, INT64_MIN = -9223372036854775808n, DEC_INT = /^-?(?:0|[1-9][0-9]*)$/u;
const RFC3339_UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u, DELIMS = { "{": 1, "[": 1, "}": -1, "]": -1 };

function assertNoEscapedKeys(src) {
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== '"') continue;
    let escaped = false, j;
    for (i += 1; i < src.length && src[i] !== '"'; i += 1) if (src[i] === "\\") { escaped = true; i += 1; }
    for (j = i + 1; j < src.length && /\s/u.test(src[j]); j += 1) {}
    if (escaped && src[j] === ":") fail("INVALID_ARGUMENT", null, "escaped JSON key rejected");
  }
}

function parseRfc3339Utc(val, guards) {
  const m = typeof val === "string" ? RFC3339_UTC.exec(val) : null;
  if (!m) return guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, "timestamp must use UTC Z") : { seconds: 0n, nanos: 0 };
  const iso = `${m[1]}.000Z`, ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) fail("INVALID_ARGUMENT", null, "invalid calendar timestamp");
  return { seconds: BigInt(ms) / 1000n, nanos: m[2] ? Number(m[2].padEnd(9, "0")) : 0 };
}

function parseJson64(val, isSigned, name, guards) {
  if (typeof val !== "string" || !DEC_INT.test(val)) return guards.has("canonicalIdentifiers") ? fail("INVALID_ARGUMENT", null, `${name} must be decimal string`) : BigInt(Math.trunc(Number(val) || 0));
  const n = BigInt(val), min = isSigned ? INT64_MIN : 0n, max = isSigned ? INT64_MAX : UINT64_MAX;
  return n < min || n > max ? fail("INVALID_ARGUMENT", null, `${name} overflows 64-bit bound`) : n;
}

function decodeJsonEnum(spec, val, guards) {
  if (typeof val !== "string") return Number.isInteger(val) ? val : fail("INVALID_ARGUMENT", null, `${spec.name} must be enum`);
  if (Object.hasOwn(spec.table.byName, val)) return spec.table.byName[val];
  return spec.unknownUnimplemented ? -1 : (guards.has("jsonWireStrictness") ? fail("INVALID_ARGUMENT", null, `unknown enum ${val}`) : 0);
}

function decodeJsonScalar(spec, raw, guards) {
  let val;
  try { val = JSON.parse(raw); } catch { fail("INVALID_ARGUMENT", null, `malformed JSON on ${spec.name}`); }
  if (spec.kind === "timestamp") return parseRfc3339Utc(val, guards);
  if (spec.kind === "bytes") return decodeStrictBase64(val);
  if (spec.kind === "enum") return decodeJsonEnum(spec, val, guards);
  if (spec.kind === "uint64" || spec.kind === "int64") return parseJson64(val, spec.kind === "int64", spec.name, guards);
  const primOk = spec.kind === "uint32" ? isUint32(val) : typeof val === (spec.kind === "bool" ? "boolean" : "string");
  return primOk ? val : fail("INVALID_ARGUMENT", null, `invalid ${spec.kind} on ${spec.name}`);
}

function stepArray(st, inner, idx, items) {
  const ch = inner[idx];
  if (st.inStr) { st.inStr = ch !== '"'; return idx + (ch === "\\" ? 2 : 1); }
  if (ch === '"') { st.inStr = true; return idx + 1; }
  st.depth += DELIMS[ch] ?? 0;
  if (ch === "," && st.depth === 0) { items.push(inner.slice(st.start, idx).trim()); st.start = idx + 1; }
  return idx + 1;
}

function scanJsonArray(raw, strict) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { fail("INVALID_ARGUMENT", null, "malformed JSON array"); }
  if (!Array.isArray(parsed)) fail("INVALID_ARGUMENT", null, "expected JSON array");
  const inner = raw.trim().slice(1, -1).trim(), items = [], st = { depth: 0, inStr: false, start: 0 };
  if (inner === "") return items;
  for (let i = 0; i < inner.length;) i = stepArray(st, inner, i, items);
  items.push(inner.slice(st.start).trim());
  return strict && items.includes("null") ? fail("INVALID_ARGUMENT", null, "null array item") : items;
}

function applyJsonEntry(out, spec, entry, guards) {
  const strict = guards.has("jsonWireStrictness");
  if (!spec || entry.raw === "null") { if (strict) fail("INVALID_ARGUMENT", null, `unknown or null JSON key ${entry.key}`); return; }
  if (!spec.repeated) { assignSingle(out, spec, spec.kind === "message" ? parseJsonMessage(spec.schema, entry.raw, guards) : decodeJsonScalar(spec, entry.raw, guards), strict); return; }
  const list = [];
  for (const r of scanJsonArray(entry.raw, strict)) list.push(spec.kind === "message" ? parseJsonMessage(spec.schema, r, guards) : decodeJsonScalar(spec, r, guards));
  assignSingle(out, spec, list, strict);
}

export function parseJsonMessage(schemaName, src, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byKey = new Map(), out = initMessage(fields);
  for (const s of fields) { byKey.set(s.name, s); byKey.set(s.camel, s); }
  for (const entry of scanJsonObject(src)) applyJsonEntry(out, byKey.get(entry.key), entry, guards);
  return out;
}

export function decodeWireFrame(schemaName, transport, payload, guards) {
  if (transport === "binary") return decodeBinaryFrame(schemaName, payload, guards);
  const buf = Buffer.from(payload, "utf8"), strict = guards.has("jsonWireStrictness");
  if (strict && buf.length > MAX_FRAME_BYTES) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${schemaName} exceeds ${MAX_FRAME_BYTES} bytes`);
  const text = buf.toString("utf8");
  if (strict) assertNoEscapedKeys(text);
  return parseJsonMessage(schemaName, text, guards);
}
