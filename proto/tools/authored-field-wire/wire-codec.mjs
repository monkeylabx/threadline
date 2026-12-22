import { assertWrapperBound, fail } from "./errors.mjs";
import { validateWrapperSemantics } from "./policy.mjs";

const EXPECTED_WIRE_TYPE = { 1: 2, 2: 0, 3: 0, 4: 2 };
const TAG_TO_MEMBER = { 1: "profile_id", 2: "format_version", 3: "kind", 4: "opaque_payload" };
const MAX_FIELD_NUMBER = 536870911;
const MAX_UINT32 = 0xffffffffn;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });

export function decodeVarint(bytes, start) {
  let value = 0n;
  for (let index = 0; index < 10; index += 1) {
    const byte = bytes[start + index];
    if (byte === undefined) fail("INVALID_ARGUMENT", null, "truncated varint");
    if (index === 9 && byte > 1) fail("INVALID_ARGUMENT", null, "overflow varint");
    value |= BigInt(byte & 0x7f) << BigInt(index * 7);
    if ((byte & 0x80) === 0) return { value, next: start + index + 1 };
  }
  fail("INVALID_ARGUMENT", null, "overflow varint");
}

function readField(bytes, offset) {
  const tag = decodeVarint(bytes, offset);
  const number = Number(tag.value >> 3n);
  const wireType = Number(tag.value & 7n);
  if (number <= 0 || number > MAX_FIELD_NUMBER) fail("INVALID_ARGUMENT", null, "invalid tag");
  if (wireType === 0) {
    const decoded = decodeVarint(bytes, tag.next);
    return { field: { number, wireType, value: decoded.value }, next: decoded.next };
  }
  if (wireType !== 2) fail("INVALID_ARGUMENT", null, `unsupported wire type ${wireType}`);
  const len = decodeVarint(bytes, tag.next);
  if (len.value > BigInt(bytes.length - len.next)) fail("INVALID_ARGUMENT", null, "truncated bytes");
  const end = len.next + Number(len.value);
  return { field: { number, wireType, value: bytes.subarray(len.next, end) }, next: end };
}

export function scanFields(bytes) {
  const fields = [];
  let offset = 0;
  while (offset < bytes.length) {
    const { field, next } = readField(bytes, offset);
    fields.push(field);
    offset = next;
  }
  return fields;
}

export function encodeVarint(value) {
  let rest = BigInt(value);
  const out = [];
  while (rest >= 0x80n) {
    out.push(Number((rest & 0x7fn) | 0x80n));
    rest >>= 7n;
  }
  out.push(Number(rest));
  return Buffer.from(out);
}

export function encodeWrapper({ profileId, formatVersion, kind, opaquePayload }) {
  const chunks = [];
  const pushBytes = (tag, buf) => chunks.push(encodeVarint((tag << 3) | 2), encodeVarint(buf.length), buf);
  if (profileId !== undefined) pushBytes(1, Buffer.from(profileId, "utf8"));
  if (formatVersion !== undefined) chunks.push(encodeVarint((2 << 3) | 0), encodeVarint(formatVersion));
  if (kind !== undefined) chunks.push(encodeVarint((3 << 3) | 0), encodeVarint(kind));
  if (opaquePayload !== undefined) pushBytes(4, Buffer.from(opaquePayload));
  return Buffer.concat(chunks);
}

function recordBinaryField(state, field, guards) {
  if (!TAG_TO_MEMBER[field.number]) {
    if (guards.has("binaryUnknownMember")) fail("INVALID_ARGUMENT", null, `unknown tag ${field.number}`);
    return;
  }
  if (state.seen.has(field.number) && guards.has("binaryDuplicateMember")) {
    fail("INVALID_ARGUMENT", null, `duplicate tag ${field.number}`);
  }
  if (field.wireType !== EXPECTED_WIRE_TYPE[field.number]) {
    fail("INVALID_ARGUMENT", null, `wrong wire type for tag ${field.number}`);
  }
  state.seen.add(field.number);
  state.values[TAG_TO_MEMBER[field.number]] = field.value;
}

function toStrictUint32(value, name) {
  if (value === undefined) return 0;
  if (value > MAX_UINT32) fail("INVALID_ARGUMENT", null, `${name} exceeds uint32`);
  return Number(value);
}

function buildBinaryWrapper(values) {
  let profileId = "";
  if (values.profile_id !== undefined) {
    try { profileId = UTF8_STRICT.decode(values.profile_id); }
    catch { fail("INVALID_ARGUMENT", null, "profile_id is not valid UTF-8"); }
  }
  return {
    profileId,
    formatVersion: toStrictUint32(values.format_version, "format_version"),
    kind: toStrictUint32(values.kind, "kind"),
    opaquePayload: values.opaque_payload ?? Buffer.alloc(0),
  };
}

export function validateBinaryWrapper(bytes, ctx, guards) {
  assertWrapperBound(bytes.length, "binary", guards);
  let fields;
  try { fields = scanFields(bytes); }
  catch (err) {
    if (!guards.has("binaryWireStrictness")) return null;
    throw err;
  }
  const state = { seen: new Set(), values: {} };
  for (const field of fields) recordBinaryField(state, field, guards);
  if (guards.has("requiredMemberPresence") && state.seen.size !== 4) {
    fail("INVALID_ARGUMENT", null, "missing required wrapper member");
  }
  const wrapper = buildBinaryWrapper(state.values);
  validateWrapperSemantics(wrapper, ctx, guards);
  return wrapper;
}
