export const PROFILE_ID = "tl-slice-a-dev-authored";
export const FORMAT_VERSION = 1;
export const BINDING_HEADER = "x-threadline-authored-profile-binding";
export const DOMAIN_BYTES = Buffer.from("threadline.authored-field/1\0", "ascii");
export const BINARY_WRAPPER_LIMIT = 65536;
export const JSON_WRAPPER_LIMIT = 131072;
export const MAX_OFFERS = 8;
export const MAX_PROFILE_ID_BYTES = 64;

export const KIND_LIMITS = {
  1: { min: 1, max: 256, name: "DEV_AUTHORED_FIELD_KIND_TASK_TITLE" },
  2: { min: 1, max: 61440, name: "DEV_AUTHORED_FIELD_KIND_TASK_GOAL" },
  3: { min: 1, max: 8192, name: "DEV_AUTHORED_FIELD_KIND_APPROVAL_JUSTIFICATION" },
  4: { min: 0, max: 8192, name: "DEV_AUTHORED_FIELD_KIND_APPROVAL_DECISION_NOTE" },
};

export const KIND_BY_NAME = Object.fromEntries(
  Object.entries(KIND_LIMITS).map(([id, spec]) => [spec.name, Number(id)]),
);
KIND_BY_NAME.DEV_AUTHORED_FIELD_KIND_UNSPECIFIED = 0;

export const KEY_TO_CANONICAL = {
  profile_id: "profile_id",
  profileId: "profile_id",
  format_version: "format_version",
  formatVersion: "format_version",
  kind: "kind",
  opaque_payload: "opaque_payload",
  opaquePayload: "opaque_payload",
};

export const FORBIDDEN_KEYS = new Set([
  "ciphertext",
  "e2ee_group_id",
  "e2eeGroupId",
  "epoch",
  "crypto_profile",
  "cryptoProfile",
  "envelope_version",
  "envelopeVersion",
]);

export const REQUIRED_MEMBERS = ["profile_id", "format_version", "kind", "opaque_payload"];

export const ALL_GUARDS = [
  "wrapperSizeBound",
  "binaryWireStrictness",
  "binaryDuplicateMember",
  "binaryUnknownMember",
  "requiredMemberPresence",
  "jsonStrictKeys",
  "jsonNoNull",
  "jsonStrictBase64",
  "profilePolicy",
  "formatVersion",
  "kindMatch",
  "payloadBounds",
  "pairingExclusive",
  "offerBounds",
  "rollingPeers",
  "schemaContract",
];
