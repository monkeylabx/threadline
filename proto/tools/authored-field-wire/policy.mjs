import { DOMAIN_BYTES, FORMAT_VERSION, KIND_LIMITS, MAX_OFFERS, MAX_PROFILE_ID_BYTES, PROFILE_ID } from "./constants.mjs";
import { fail, isUint32 } from "./errors.mjs";

const ASCII_TOKEN = /^[\x21-\x7e]+$/u;

function checkProfile(wrapper, ctx) {
  if (ctx?.deploymentClass !== "dedicated-dev" || ctx?.policyMode !== "dev-authored" || ctx?.devEnabled !== true) {
    fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "dev profile disabled or forbidden");
  }
  if (wrapper.profileId !== PROFILE_ID) {
    fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "unknown profile_id");
  }
}

function checkPayloadBounds(kind, length) {
  const spec = KIND_LIMITS[kind];
  if (!spec) fail("INVALID_ARGUMENT", null, "unknown kind");
  if (length < spec.min) fail("INVALID_ARGUMENT", null, "empty required payload");
  if (length > spec.max) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", "payload exceeds limit");
}

export function validateWrapperSemantics(wrapper, ctx, guards) {
  if (guards.has("profilePolicy")) checkProfile(wrapper, ctx);
  if (guards.has("formatVersion") && wrapper.formatVersion !== FORMAT_VERSION) {
    fail("FAILED_PRECONDITION", "ENVELOPE_VERSION_UNSUPPORTED", "unsupported format_version");
  }
  if (guards.has("kindMatch") && (!KIND_LIMITS[wrapper.kind] || wrapper.kind !== ctx.slot)) {
    fail("INVALID_ARGUMENT", null, "kind does not match slot");
  }
  if (guards.has("payloadBounds")) checkPayloadBounds(wrapper.kind, wrapper.opaquePayload.length);
}

export function validatePairing(caseDef, guards) {
  if (!guards.has("pairingExclusive")) return;
  if (caseDef.legacyPresent && caseDef.devPresent) fail("INVALID_ARGUMENT", null, "dual legacy and dev sibling");
  if (caseDef.titleRep && caseDef.goalRep && caseDef.titleRep !== caseDef.goalRep) {
    fail("INVALID_ARGUMENT", null, "mixed encrypted and dev representation");
  }
}

function checkOfferItem(offer, seen) {
  const idBytes = Buffer.byteLength(offer.profileId ?? "", "utf8");
  if (idBytes < 1 || idBytes > MAX_PROFILE_ID_BYTES || !ASCII_TOKEN.test(offer.profileId)) {
    fail("INVALID_ARGUMENT", null, "invalid offer profile_id");
  }
  if (!isUint32(offer.formatVersion)) fail("INVALID_ARGUMENT", null, "invalid offer format_version");
  const key = `${offer.profileId}/${offer.formatVersion}`;
  if (seen.has(key)) fail("INVALID_ARGUMENT", null, "duplicate offer");
  seen.add(key);
}

function checkOfferPolicy(offers, policy) {
  if (policy?.deploymentClass !== "dedicated-dev" || policy?.mode !== "dev-authored" || policy?.devEnabled !== true) {
    fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "dev negotiation disabled or forbidden");
  }
  const matched = offers.some((o) => o.profileId === PROFILE_ID && o.formatVersion === FORMAT_VERSION);
  if (!matched) fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "no supported profile intersection");
}

export function validateOffers(offers, policy, guards) {
  if (guards.has("offerBounds")) {
    if (offers.length > MAX_OFFERS) fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", "offer count exceeds 8");
    const seen = new Set();
    for (const offer of offers) checkOfferItem(offer, seen);
  }
  if (guards.has("profilePolicy")) checkOfferPolicy(offers, policy);
}

export function validateRollingPeer(peer, guards) {
  if (!guards.has("rollingPeers")) return;
  if (peer.negotiationImplemented === false) fail("UNIMPLEMENTED", null, "old server lacks negotiation");
  if (peer.bindingPresent === false) fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "missing binding");
}

function u32be(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

export function projectSubprojection(slot, present, wrapper) {
  if (!present) return Buffer.concat([DOMAIN_BYTES, Buffer.from([slot, 0])]);
  const profileBytes = Buffer.from(wrapper.profileId, "ascii");
  return Buffer.concat([
    DOMAIN_BYTES, Buffer.from([slot, 1]), u32be(profileBytes.length), profileBytes,
    u32be(wrapper.formatVersion), u32be(wrapper.kind), u32be(wrapper.opaquePayload.length), wrapper.opaquePayload,
  ]);
}
