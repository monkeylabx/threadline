import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";

export const FIXTURE_DIR = join(repositoryRoot, "test", "fixtures", "proto", "local-binding-wire");
export const MANIFEST = JSON.parse(readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"));

export const PROTOCOL_PROFILE = MANIFEST.profile;
export const CALLER_PURPOSE = MANIFEST.purpose;
export const PROJECTION_DOMAIN = Buffer.from("threadline.local-binding-control/1\0", "ascii");
export const FRAME_DOMAIN = Buffer.from("threadline.local-binding-frame/1\0", "ascii");
export const OP_NS_DOMAIN = Buffer.from("threadline.local-binding-op-ns/1\0", "ascii");
export const ASCII_PRINTABLE = /^[\x21-\x7e]+$/u;

const L = MANIFEST.limits;
export const MIN_FRAME_BYTES = L.minFrameBytes, MAX_FRAME_BYTES = L.maxFrameBytes;
export const MAX_UNACKED_FRAMES = L.maxUnackedFrames, MAX_UNACKED_BYTES = L.maxUnackedBytes;
export const MAX_LIVE_WINDOWS = L.maxLiveWindows, MAX_TOMBSTONES = L.maxTombstones;
export const MAX_ID_BYTES = L.maxIdBytes, MAX_ENDPOINT_BYTES = L.maxEndpointBytes;
export const MAX_UDS_ENDPOINT_BYTES = L.maxUdsEndpointBytes, EXACT_HASH_BYTES = L.exactHashBytes;
export const EXACT_CHALLENGE_BYTES = L.exactChallengeBytes, MIN_LEAF_DER_BYTES = L.minLeafDerBytes;
export const MAX_LEAF_DER_BYTES = L.maxLeafDerBytes;
export const BINDING_MAX_TTL_NS = BigInt(L.bindingMaxTtlSeconds) * 1_000_000_000n;
export const SERVER_KEY_MAX_TTL_NS = BigInt(L.serverKeyMaxTtlSeconds) * 1_000_000_000n;
export const HEARTBEAT_LOSS_MS = L.heartbeatLossMs, REVOKE_ACK_DEADLINE_MS = L.revokeAckDeadlineMs;
export const INT64_MAX = BigInt(L.int64Max), MIN_TS_SECONDS = -62135596800n, MAX_TS_SECONDS = 253402300799n;

export const DIR_HOST_TO_AGENTD = 1, DIR_AGENTD_TO_HOST = 2;
export const KIND_HELLO = 1, KIND_READY = 2, KIND_REGISTER = 3, KIND_REVOKE = 4, KIND_HEARTBEAT = 5, KIND_RECEIPT = 6;
export const TRANSPORT_UDS = 1, TRANSPORT_NAMED_PIPE = 2;
export const RECORD_FIELD_BY_KIND = {
  1: "hello", 2: "ready", 3: "register_binding", 4: "revoke_binding", 5: "heartbeat", 6: "receipt",
};
export const REQUIRED_DIRECTION_BY_KIND = { 1: DIR_HOST_TO_AGENTD, 2: DIR_AGENTD_TO_HOST, 3: DIR_HOST_TO_AGENTD, 4: DIR_HOST_TO_AGENTD };

export const ENUMS = {};
for (const [key, [prefix, names]] of Object.entries(MANIFEST.sequentialEnums)) {
  const byName = { [`${prefix}_UNSPECIFIED`]: 0 }, byNumber = new Set();
  for (let i = 0; i < names.length; i += 1) { byName[`${prefix}_${names[i]}`] = i + 1; byNumber.add(i + 1); }
  ENUMS[key] = { byName, byNumber, unspecified: `${prefix}_UNSPECIFIED` };
}

function toCamel(snake) {
  let out = "";
  for (let i = 0; i < snake.length; i += 1) out += snake[i] === "_" ? snake[++i].toUpperCase() : snake[i];
  return out;
}

export const MESSAGE_SCHEMAS = {};
for (const [msg, fields] of Object.entries(MANIFEST.messageSchemas)) {
  MESSAGE_SCHEMAS[msg] = [];
  for (const [tag, name, kind, extra = {}] of fields) {
    MESSAGE_SCHEMAS[msg].push({ tag, name, camel: toCamel(name), kind, ...extra, ...(extra.enum ? { table: ENUMS[extra.enum] } : {}) });
  }
}

export const ALL_GUARDS = [
  "u32beFraming", "profileAndRecordKind", "canonicalIdentifiers", "signedBigIntAndDecimals",
  "binaryWireStrictness", "jsonWireStrictness", "cryptoPinAndEndpointBounds", "expiryAndCountBounds",
  "sequenceAndIncarnationFence", "idempotencyAndRevocation", "capacityAndBackpressure", "schemaContract",
];
