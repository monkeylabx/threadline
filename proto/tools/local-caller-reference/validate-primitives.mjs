import { fail } from "../authored-field-wire/errors.mjs";
import { encStr, i64be, u32be, u64be } from "../task-command-wire/encoding.mjs";
import {
  ACTOR_TYPE_HUMAN, ASCII_PRINTABLE, CALLER_PURPOSE, ENUMS, INT64_MAX,
  MAX_ID_BYTES, MAX_TS_SECONDS, MIN_TS_SECONDS, PROTOCOL_PROFILE,
} from "./constants.mjs";

const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;

export function checkText(value, allowEmpty, asciiOnly, name, guards) {
  if (typeof value !== "string") fail("INVALID_ARGUMENT", null, `${name} must be string`);
  if (value === "" && allowEmpty) return "";
  if (!guards.has("canonicalIdentifiers")) return value;
  const len = Buffer.byteLength(value, "utf8");
  const ok = [
    len >= 1, len <= MAX_ID_BYTES, value.trim() === value,
    !CONTROL_OR_SURROGATE.test(value), !asciiOnly || ASCII_PRINTABLE.test(value),
  ].every(Boolean);
  if (!ok) fail("INVALID_ARGUMENT", null, `invalid identifier ${name}`);
  return value;
}

export function checkPos64(value, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("signedBigIntBounds") && (value < 1n || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside [1, INT64_MAX]`);
  return value < 0n ? 0n : value;
}

export function checkProfile(value, guards) {
  const clean = checkText(value, false, false, "protocol_profile", guards);
  if (guards.has("profileAndAuthMode") && clean !== PROTOCOL_PROFILE) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported profile ${clean}`);
  return clean;
}

export function checkAuthMode(modeObj, guards) {
  const isZero = !modeObj || modeObj.code === 0 || modeObj.rawName === ENUMS.AUTH_MODES.unspecified;
  if (isZero) return guards.has("profileAndAuthMode") ? fail("INVALID_ARGUMENT", null, "LocalCallerAuthMode must not be UNSPECIFIED") : 1;
  if (!ENUMS.AUTH_MODES.byNumber.has(modeObj.code)) return guards.has("profileAndAuthMode") ? fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", "unsupported LocalCallerAuthMode") : 1;
  return modeObj.code;
}

export function encodeTimestamp(ts, name) {
  const bad = !ts || ts.seconds < MIN_TS_SECONDS || ts.seconds > MAX_TS_SECONDS || ts.nanos < 0 || ts.nanos >= 1_000_000_000;
  if (bad) fail("INVALID_ARGUMENT", null, `invalid timestamp ${name}`);
  return { bytes: Buffer.concat([i64be(ts.seconds), u32be(ts.nanos)]), nanos: ts.seconds * 1_000_000_000n + BigInt(ts.nanos) };
}

export function encodeLinkage(l, guards) {
  if (!l) fail("INVALID_ARGUMENT", null, "missing LocalCallerLinkage");
  const purpose = checkText(l.purpose, false, false, "linkage.purpose", guards);
  if (guards.has("canonicalIdentifiers") && purpose !== CALLER_PURPOSE) fail("INVALID_ARGUMENT", null, `invalid purpose ${purpose}`);
  const rtId = checkText(l.target_runtime_id, false, false, "linkage.target_runtime_id", guards);
  const rtGen = checkPos64(l.target_runtime_generation, "linkage.target_runtime_generation", guards);
  const bytes = Buffer.concat([
    encStr(rtId), u64be(rtGen),
    encStr(checkText(l.host_incarnation_id, false, false, "linkage.host_incarnation_id", guards)),
    encStr(checkText(l.agentd_incarnation_id, false, false, "linkage.agentd_incarnation_id", guards)),
    encStr(checkText(l.window_instance_id, false, false, "linkage.window_instance_id", guards)),
    encStr(checkText(l.document_generation, false, false, "linkage.document_generation", guards)),
    u64be(checkPos64(l.session_epoch, "linkage.session_epoch", guards)),
    u64be(checkPos64(l.binding_generation, "linkage.binding_generation", guards)),
    encStr(purpose),
  ]);
  return { bytes, rtId, rtGen };
}

export function encodePrincipal(p, link, refVer, guards) {
  if (!p || !p.actor) fail("INVALID_ARGUMENT", null, "missing LocalCallerPrincipalFacts or actor");
  const actorId = checkText(p.actor.actor_id, false, false, "principal.actor.actor_id", guards);
  if (guards.has("profileAndAuthMode") && p.actor.actor_type !== ACTOR_TYPE_HUMAN) fail("INVALID_ARGUMENT", null, "principal.actor must be ACTOR_TYPE_HUMAN");
  const rtId = checkText(p.target_runtime_id, false, false, "principal.target_runtime_id", guards);
  const rtGen = checkPos64(p.target_runtime_generation, "principal.target_runtime_generation", guards);
  const mode = checkAuthMode(p.auth_mode, guards);
  const pRefVer = checkPos64(p.reference_version, "principal.reference_version", guards);
  const consistent = pRefVer === refVer && rtId === link.rtId && rtGen === link.rtGen;
  if (guards.has("ttlAndClockBounds") && !consistent) fail("INVALID_ARGUMENT", null, "principal facts inconsistent with response or linkage");
  return Buffer.concat([
    encStr(checkText(p.tenant_id, false, false, "principal.tenant_id", guards)),
    encStr(actorId), u32be(p.actor.actor_type),
    encStr(checkText(p.device_id, false, false, "principal.device_id", guards)),
    encStr(checkText(p.session_id, false, false, "principal.session_id", guards)),
    encStr(rtId), u64be(rtGen), u32be(mode),
    encStr(checkText(p.policy_version, false, false, "principal.policy_version", guards)),
    u64be(pRefVer),
  ]);
}
