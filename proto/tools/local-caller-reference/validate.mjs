import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { encStr, u8, u64be } from "../task-command-wire/encoding.mjs";
import { FRAME_DOMAIN, ISSUE_DOMAIN, MAX_TTL_NS, NS_DOMAIN } from "./constants.mjs";
import { checkPos64, checkProfile, checkText, encodeLinkage, encodePrincipal, encodeTimestamp } from "./validate-primitives.mjs";
import { decodeWireMessage } from "./wire-json.mjs";

const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

function encodeIssueReq(msg, principal, guards) {
  const prof = checkProfile(msg.protocol_profile, guards);
  const opId = checkText(msg.operation_id, false, true, "operation_id", guards);
  const link = encodeLinkage(msg.linkage, guards);
  const expTenant = checkText(msg.expected_tenant_id, true, false, "expected_tenant_id", guards);
  const expActor = checkText(msg.expected_actor_id, true, false, "expected_actor_id", guards);
  const expDevice = checkText(msg.expected_device_id, true, false, "expected_device_id", guards);
  const expSession = checkText(msg.expected_session_id, true, false, "expected_session_id", guards);
  const optExp = msg.requested_expires_at ? Buffer.concat([u8(1), encodeTimestamp(msg.requested_expires_at, "requested_expires_at").bytes]) : u8(0);
  const projection = Buffer.concat([ISSUE_DOMAIN, encStr(prof), encStr(opId), link.bytes, optExp]);
  const namespace = principal ? Buffer.concat([
    NS_DOMAIN, encStr(principal.tenant_id), encStr(principal.actor_id), encStr(principal.device_id),
    encStr(principal.session_id), encStr(msg.linkage.host_incarnation_id), encStr(opId),
  ]) : null;
  const bodyBytes = Buffer.concat([encStr(prof), encStr(opId), link.bytes, encStr(expTenant), encStr(expActor), encStr(expDevice), encStr(expSession), optExp]);
  return { bodyBytes, projection, namespace };
}

function encodeCheckReq(msg, guards) {
  const prof = checkProfile(msg.protocol_profile, guards);
  const ref = checkText(msg.caller_reference, false, true, "caller_reference", guards);
  const link = encodeLinkage(msg.linkage, guards);
  const rtId = checkText(msg.runtime_id, false, false, "runtime_id", guards);
  const rtGen = checkPos64(msg.runtime_generation, "runtime_generation", guards);
  const devId = checkText(msg.device_id, false, false, "device_id", guards);
  if (guards.has("ttlAndClockBounds") && (rtId !== link.rtId || rtGen !== link.rtGen)) fail("INVALID_ARGUMENT", null, "Check request runtime mismatch with linkage");
  return { bodyBytes: Buffer.concat([encStr(prof), encStr(ref), encStr(rtId), u64be(rtGen), encStr(devId), link.bytes]), projection: null, namespace: null };
}

function encodeResponseTail(type, msg, issNanos, expNanos, guards) {
  if (type === "IssueLocalCallerReferenceResponse") return u8(msg.receipt_replayed ? 1 : 0);
  const chk = encodeTimestamp(msg.checked_at, "checked_at");
  if (guards.has("ttlAndClockBounds") && (chk.nanos < issNanos || chk.nanos >= expNanos)) fail("INVALID_ARGUMENT", null, "checked_at outside [issued_at, expires_at)");
  return chk.bytes;
}

function encodeResponse(type, msg, guards) {
  const prof = checkProfile(msg.protocol_profile, guards);
  const ref = checkText(msg.caller_reference, false, true, "caller_reference", guards);
  const link = encodeLinkage(msg.linkage, guards);
  const refVer = checkPos64(msg.reference_version, "reference_version", guards);
  const prinBytes = encodePrincipal(msg.principal, link, refVer, guards);
  const iss = encodeTimestamp(msg.issued_at, "issued_at"), exp = encodeTimestamp(msg.expires_at, "expires_at");
  if (guards.has("ttlAndClockBounds") && (exp.nanos <= iss.nanos || exp.nanos - iss.nanos > MAX_TTL_NS)) fail("INVALID_ARGUMENT", null, "TTL must be in (0, 300s]");
  const tail = encodeResponseTail(type, msg, iss.nanos, exp.nanos, guards);
  return { bodyBytes: Buffer.concat([encStr(prof), encStr(ref), u64be(refVer), prinBytes, link.bytes, iss.bytes, exp.bytes, tail]), projection: null, namespace: null };
}

export function validateWireMessage({ type, transport, payload, principal = null, guards }) {
  const parsed = decodeWireMessage(type, transport, payload, guards);
  const encoded = type === "IssueLocalCallerReferenceRequest" ? encodeIssueReq(parsed, principal, guards) : type === "CheckLocalCallerReferenceRequest" ? encodeCheckReq(parsed, guards) : encodeResponse(type, parsed, guards);
  const frameSha256 = sha256Hex(Buffer.concat([FRAME_DOMAIN, encStr(type), encoded.bodyBytes]));
  return {
    parsed, frameSha256,
    projectionHex: encoded.projection ? encoded.projection.toString("hex") : null,
    projectionSha256: encoded.projection ? sha256Hex(encoded.projection) : null,
    namespaceHex: encoded.namespace ? encoded.namespace.toString("hex") : null,
  };
}
