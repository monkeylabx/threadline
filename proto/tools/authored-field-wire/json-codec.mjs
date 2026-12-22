import { FORBIDDEN_KEYS, KEY_TO_CANONICAL, KIND_BY_NAME, REQUIRED_MEMBERS } from "./constants.mjs";
import { assertWrapperBound, fail, isUint32 } from "./errors.mjs";
import { scanJsonObject } from "./json-scanner.mjs";
import { validateWrapperSemantics } from "./policy.mjs";

const B64_STANDARD = /^[A-Za-z0-9+/]*={0,2}$/u;
const B64_URL = /^[A-Za-z0-9_-]*={0,2}$/u;

export function decodeStrictBase64(text) {
  if (typeof text !== "string") fail("INVALID_ARGUMENT", null, "opaque_payload must be string");
  if (text === "") return Buffer.alloc(0);
  if ((!B64_STANDARD.test(text) && !B64_URL.test(text)) || text.length % 4 === 1) {
    fail("INVALID_ARGUMENT", null, "invalid base64");
  }
  if (text.includes("=") && text.length % 4 !== 0) fail("INVALID_ARGUMENT", null, "invalid base64 padding");
  const norm = text.replaceAll("-", "+").replaceAll("_", "/");
  const decoded = Buffer.from(norm, "base64");
  if (norm.replace(/=+$/u, "") !== decoded.toString("base64").replace(/=+$/u, "")) {
    fail("INVALID_ARGUMENT", null, "non-canonical base64");
  }
  return decoded;
}

function isDisallowedKey(key, canonical) {
  return !canonical || FORBIDDEN_KEYS.has(key);
}

function recordJsonField(fields, { key, raw }, guards) {
  const canonical = KEY_TO_CANONICAL[key];
  if (guards.has("jsonStrictKeys") && isDisallowedKey(key, canonical)) fail("INVALID_ARGUMENT", null, `unknown or forbidden key ${key}`);
  if (guards.has("jsonStrictKeys") && Object.hasOwn(fields, canonical)) fail("INVALID_ARGUMENT", null, `duplicate key ${canonical}`);
  if (raw === "null" && guards.has("jsonNoNull")) fail("INVALID_ARGUMENT", null, `null member ${key}`);
  if (canonical) fields[canonical] = raw === "null" ? null : JSON.parse(raw);
}

function collectJsonFields(entries, guards) {
  const fields = {};
  for (const entry of entries) recordJsonField(fields, entry, guards);
  return fields;
}

function parseKind(value) {
  if (typeof value === "string" && Object.hasOwn(KIND_BY_NAME, value)) return KIND_BY_NAME[value];
  if (isUint32(value)) return value;
  fail("INVALID_ARGUMENT", null, "invalid kind value");
}

function buildJsonWrapper(fields, guards) {
  const profileId = Object.hasOwn(fields, "profile_id") ? fields.profile_id : "";
  if (typeof profileId !== "string") fail("INVALID_ARGUMENT", null, "profile_id must be string");
  const version = Object.hasOwn(fields, "format_version") ? fields.format_version : 0;
  if (!isUint32(version)) fail("INVALID_ARGUMENT", null, "format_version must be uint32");
  const rawPayload = Object.hasOwn(fields, "opaque_payload") ? fields.opaque_payload : "";
  const opaquePayload = guards.has("jsonStrictBase64") ? decodeStrictBase64(rawPayload) : Buffer.from(String(rawPayload), "utf8");
  const kind = parseKind(Object.hasOwn(fields, "kind") ? fields.kind : 0);
  return { profileId, formatVersion: version, kind, opaquePayload };
}

export function validateJsonWrapper(rawBytes, ctx, guards) {
  assertWrapperBound(rawBytes.length, "protojson", guards);
  const fields = collectJsonFields(scanJsonObject(rawBytes.toString("utf8")), guards);
  if (guards.has("requiredMemberPresence") && REQUIRED_MEMBERS.some((k) => !Object.hasOwn(fields, k))) {
    fail("INVALID_ARGUMENT", null, "missing required JSON member");
  }
  const wrapper = buildJsonWrapper(fields, guards);
  validateWrapperSemantics(wrapper, ctx, guards);
  return wrapper;
}

export function validateOuterJson(rawBytes, guards) {
  for (const { key, raw } of scanJsonObject(rawBytes.toString("utf8"))) {
    if (raw === "null" && guards.has("jsonNoNull")) fail("INVALID_ARGUMENT", null, `explicit null on ${key}`);
  }
}
