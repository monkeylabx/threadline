import { fail } from "../authored-field-wire/errors.mjs";
import { projectSubprojection, validatePairing } from "../authored-field-wire/policy.mjs";
import { ACTOR_TYPES, ASCII_PRINTABLE, CAPABILITIES, MAX_PARTICIPANTS, PARTICIPANT_ROLES, SCOPE_FIELDS } from "./constants.mjs";
import { encBytes, encSortedSet, encStr, u8, u32be, u64be } from "./encoding.mjs";
import { validateEnum, validateId, validatePosBigInt, validatePosUint32 } from "./validators.mjs";

function checkEncryptedSlotPolicy(enc, ctx) {
  if (ctx.authored?.policyMode !== "encrypted-only") fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "encrypted field rejected by policy");
  if (!enc.ciphertext || enc.ciphertext.length < 1) fail("INVALID_ARGUMENT", null, "empty EncryptedField.ciphertext");
  if (enc.ciphertext.length > 65536) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", "EncryptedField.ciphertext exceeds 65536");
  if (!ASCII_PRINTABLE.test(enc.crypto_profile) || enc.crypto_profile === "tl-slice-a-dev-authored") fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "invalid EncryptedField.crypto_profile");
  validatePosUint32(enc.envelope_version, "envelope_version");
}

function checkAuthoredSlotPairing(req, spec, legacy, dev, guards) {
  const pairGuards = guards.has("authoredSlotComposition") ? new Set(["pairingExclusive"]) : new Set();
  if (spec.pairGoal) {
    const titleRep = dev !== null ? "dev" : legacy !== null ? "enc" : null;
    const goalRep = req[spec.pairGoal[1]] !== null ? "dev" : req[spec.pairGoal[0]] !== null ? "enc" : null;
    validatePairing({ titleRep, goalRep }, pairGuards);
  }
  validatePairing({ legacyPresent: legacy !== null, devPresent: dev !== null }, pairGuards);
}

export function encodeAuthoredSlot(req, spec, ctx, guards) {
  const legacy = req[spec.legacy], dev = req[spec.dev];
  checkAuthoredSlotPairing(req, spec, legacy, dev, guards);
  if (legacy === null && dev === null) {
    return spec.required && guards.has("authoredSlotComposition") ? fail("INVALID_ARGUMENT", null, `missing authored slot ${spec.slot}`) : Buffer.concat([u8(0), projectSubprojection(spec.slot, false, null)]);
  }
  if (dev !== null) return Buffer.concat([u8(2), projectSubprojection(spec.slot, true, dev)]);
  if (guards.has("authoredSlotComposition")) checkEncryptedSlotPolicy(legacy, ctx);
  return Buffer.concat([u8(1), u8(spec.slot), encBytes(legacy.ciphertext), encStr(validateId(legacy.e2ee_group_id, "e2ee_group_id", guards)), u64be(validatePosBigInt(legacy.epoch, "epoch", guards)), encStr(legacy.crypto_profile), u32be(legacy.envelope_version)]);
}

export function encodeParticipant(item, guards) {
  if (!item.actor) fail("INVALID_ARGUMENT", null, "participant missing actor");
  if (guards.has("setUniquenessAndTimestamps") && item.added_at !== null) fail("INVALID_ARGUMENT", null, "caller participant added_at is unsupported");
  return Buffer.concat([u32be(validateEnum(item.actor.actor_type, ACTOR_TYPES, "actor_type", guards)), encStr(validateId(item.actor.actor_id, "actor_id", guards)), u32be(validateEnum(item.role, PARTICIPANT_ROLES, "role", guards))]);
}

export function encodeParticipantSet(items, guards) {
  if (guards.has("setUniquenessAndTimestamps") && items.length > MAX_PARTICIPANTS) fail("INVALID_ARGUMENT", null, "participants exceed 16");
  const entries = [];
  for (const p of items) {
    const sortKey = Buffer.concat([u32be(p.actor?.actor_type ?? 0), Buffer.from(p.actor?.actor_id ?? "", "utf8")]);
    entries.push({ sortKey, encoded: encodeParticipant(p, guards) });
  }
  return encSortedSet(entries, guards, "participants");
}

export function encodeResourceScope(scope, noopOnly, guards) {
  if (!scope) fail("INVALID_ARGUMENT", null, "missing ResourceScope");
  if (noopOnly && scope.tool_ids.length === 0) fail("INVALID_ARGUMENT", null, "RequestApproval requires requested_scope.tool_ids");
  const chunks = [];
  for (const fieldName of SCOPE_FIELDS) {
    if (noopOnly && fieldName !== "tool_ids" && scope[fieldName].length > 0 && guards.has("enumAndSliceAMode")) fail("UNIMPLEMENTED", null, `Slice A noop/1 forbids ${fieldName}`);
    const entries = [];
    for (const val of scope[fieldName]) entries.push({ sortKey: Buffer.from(val, "utf8"), encoded: encStr(validateId(val, fieldName, guards)) });
    chunks.push(encSortedSet(entries, guards, fieldName));
  }
  return Buffer.concat(chunks);
}

export function encodeCapabilitySet(caps, nonEmpty, fieldName, guards) {
  if (nonEmpty && caps.length === 0) fail("INVALID_ARGUMENT", null, `${fieldName} must be non-empty`);
  const entries = [];
  for (const cap of caps) entries.push({ sortKey: u32be(cap), encoded: u32be(validateEnum(cap, CAPABILITIES, fieldName, guards)) });
  return encSortedSet(entries, guards, fieldName);
}
