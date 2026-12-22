import { ALL_GUARDS as AUTHORED_GUARDS } from "../authored-field-wire/constants.mjs";
import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { decodeStrictBase64, validateJsonWrapper } from "../authored-field-wire/json-codec.mjs";
import { scanJsonObject } from "../authored-field-wire/json-scanner.mjs";
import { INT64_MAX, MESSAGE_SCHEMAS } from "./constants.mjs";
import { assignSingleField, initMessageObject } from "./wire-binary.mjs";

const UINT64_MAX = 0xffffffffffffffffn, INT64_MIN = -9223372036854775808n, DEC_INT = /^-?(?:0|[1-9][0-9]*)$/u;
const RFC3339_UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u;
const DELIMS = { "{": 1, "[": 1, "}": -1, "]": -1 };

function parseJsonToken(raw) { try { return JSON.parse(raw); } catch { return fail("INVALID_ARGUMENT", null, "malformed JSON token"); } }

function parseRfc3339Timestamp(text) {
  const match = typeof text === "string" ? RFC3339_UTC.exec(text) : null;
  if (!match) fail("INVALID_ARGUMENT", null, "timestamp must use UTC Z format");
  const isoMs = `${match[1]}.000Z`, ms = Date.parse(isoMs);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== isoMs) fail("INVALID_ARGUMENT", null, "invalid calendar timestamp");
  return { seconds: BigInt(ms) / 1000n, nanos: match[2] ? Number(match[2].padEnd(9, "0")) : 0 };
}

function parseJson64Range(raw, min, max, name, guards) {
  const val = parseJsonToken(raw);
  if (typeof val !== "string" || !DEC_INT.test(val)) return guards.has("positiveSignedBigInt") ? fail("INVALID_ARGUMENT", null, `${name} must be decimal string`) : BigInt(Math.trunc(Number(val) || 0));
  const big = BigInt(val);
  return big < min || big > max ? fail("INVALID_ARGUMENT", null, `${name} overflows 64-bit bound`) : big;
}

function decodeJsonEnum(spec, val, guards) {
  if (typeof val === "string") return Object.hasOwn(spec.table.byName, val) ? spec.table.byName[val] : (guards.has("enumAndSliceAMode") ? fail("INVALID_ARGUMENT", null, `unknown enum ${val}`) : 0);
  return Number.isInteger(val) ? val : fail("INVALID_ARGUMENT", null, `${spec.name} must be enum`);
}

function decodeJsonPrimitive(spec, val, guards) {
  if (spec.kind === "timestamp") return parseRfc3339Timestamp(val);
  if (spec.kind === "bytes") return decodeStrictBase64(val);
  if (spec.kind === "enum") return decodeJsonEnum(spec, val, guards);
  if ((spec.kind === "string" && typeof val === "string") || (spec.kind === "bool" && typeof val === "boolean") || (spec.kind === "uint32" && isUint32(val))) return val;
  return fail("INVALID_ARGUMENT", null, `invalid ${spec.kind} on ${spec.name}`);
}

function decodeJsonFieldValue(spec, raw, ctx, guards) {
  if (spec.kind === "devAuthored") return validateJsonWrapper(Buffer.from(raw, "utf8"), { ...ctx.authored, slot: spec.slot }, guards.has("authoredSlotComposition") ? new Set(AUTHORED_GUARDS) : new Set(["binaryWireStrictness"]));
  if (spec.kind === "message") return parseJsonMessage(spec.schema, raw, ctx, guards);
  if (spec.kind === "uint64" || spec.kind === "int64") return parseJson64Range(raw, spec.kind === "int64" ? INT64_MIN : 0n, spec.kind === "int64" ? INT64_MAX : UINT64_MAX, spec.name, guards);
  return decodeJsonPrimitive(spec, parseJsonToken(raw), guards);
}

function advanceArrayCursor(inner, index, cursor, items) {
  const ch = inner[index];
  if (cursor.inStr) { cursor.inStr = ch !== '"'; return index + (ch === "\\" ? 2 : 1); }
  if (ch === '"') { cursor.inStr = true; return index + 1; }
  cursor.depth += DELIMS[ch] ?? 0;
  if (ch === "," && cursor.depth === 0) { items.push(inner.slice(cursor.start, index).trim()); cursor.start = index + 1; }
  return index + 1;
}

function scanJsonArray(raw, guards) {
  if (!Array.isArray(parseJsonToken(raw))) fail("INVALID_ARGUMENT", null, "expected JSON array");
  const inner = raw.trim().slice(1, -1).trim();
  if (inner === "") return [];
  const items = [], cursor = { depth: 0, inStr: false, start: 0 };
  for (let i = 0; i < inner.length;) i = advanceArrayCursor(inner, i, cursor, items);
  items.push(inner.slice(cursor.start).trim());
  return guards.has("jsonStrictCommandKeys") && items.includes("null") ? fail("INVALID_ARGUMENT", null, "null array item") : items;
}

function applyJsonEntry(out, spec, entry, ctx, guards) {
  if (!spec || entry.raw === "null") { if (guards.has("jsonStrictCommandKeys")) fail("INVALID_ARGUMENT", null, `invalid or null JSON key ${entry.key}`); return; }
  const strictDup = guards.has("jsonStrictCommandKeys");
  if (!spec.repeated) { assignSingleField(out, spec, decodeJsonFieldValue(spec, entry.raw, ctx, guards), strictDup); return; }
  const list = [];
  for (const rawItem of scanJsonArray(entry.raw, guards)) list.push(decodeJsonFieldValue(spec, rawItem, ctx, guards));
  assignSingleField(out, spec, list, strictDup);
}

export function parseJsonMessage(schemaName, src, ctx, guards) {
  const fields = MESSAGE_SCHEMAS[schemaName], byKey = new Map(), out = initMessageObject(fields);
  for (const spec of fields) { byKey.set(spec.name, spec); byKey.set(spec.camel, spec); }
  for (const entry of scanJsonObject(src)) applyJsonEntry(out, byKey.get(entry.key), entry, ctx, guards);
  return out;
}
