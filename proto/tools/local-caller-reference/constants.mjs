import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";

export const FIXTURE_DIR = join(repositoryRoot, "test", "fixtures", "proto", "local-caller-reference");
export const MANIFEST = JSON.parse(readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"));

export const PROTOCOL_PROFILE = MANIFEST.profile, CALLER_PURPOSE = MANIFEST.purpose;
export const NS_DOMAIN = Buffer.from("threadline.local-caller-ref-ns/1\0", "ascii");
export const ISSUE_DOMAIN = Buffer.from("threadline.local-caller-ref-issue/1\0", "ascii");
export const FRAME_DOMAIN = Buffer.from("threadline.local-caller-ref-frame/1\0", "ascii");
export const ASCII_PRINTABLE = /^[\x21-\x7e]+$/u;

const L = MANIFEST.limits;
export const MAX_FRAME_BYTES = L.maxFrameBytes, MAX_ID_BYTES = L.maxIdBytes;
export const MAX_ACTIVE_REFS = L.maxActiveReferencesPerHost, MAX_LAUNCH_RECEIPTS = L.maxReceiptsPerLaunchNamespace;
export const MAX_TTL_NS = BigInt(L.maxTtlSeconds) * 1_000_000_000n, RPC_DEADLINE_MS = L.rpcDeadlineMs;
export const INT64_MAX = BigInt(L.int64Max), MIN_TS_SECONDS = -62135596800n, MAX_TS_SECONDS = 253402300799n;
export const ACTOR_TYPE_HUMAN = 1, AUTH_MODE_PROD = 1, AUTH_MODE_DEV = 2;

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
  "schemaContract", "frameSizeBound", "binaryWireStrictness", "jsonWireStrictness",
  "profileAndAuthMode", "canonicalIdentifiers", "signedBigIntBounds", "ttlAndClockBounds",
  "transportAndCallerAuth", "principalAndLinkageScope", "idempotencyAndReplay", "capacityNoEviction",
];
