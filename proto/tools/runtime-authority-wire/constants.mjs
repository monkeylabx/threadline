import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";

export const FIXTURE_DIR = join(repositoryRoot, "test", "fixtures", "proto", "runtime-authority-wire");
export const MANIFEST = JSON.parse(readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"));
export const CONTROL_PROFILE = MANIFEST.profile, ACTION_BINDING_DOMAIN = MANIFEST.actionBindingDomain, RPCS = MANIFEST.rpcs;
export const SCOPE_FIELDS = MANIFEST.scopeFields, SCOPE_FIELDS_SET = new Set(SCOPE_FIELDS), ASCII_PRINTABLE = /^[\x21-\x7e]+$/u;
export const FRAME_DOMAIN = Buffer.from("threadline.runtime-authority-frame/1\0", "ascii"), CMD_DOMAIN = Buffer.from("threadline.runtime-authority-cmd/1\0", "ascii");
export const RUNTIME_NS_DOMAIN = Buffer.from("threadline.runtime-authority-ns/runtime/1\0", "ascii"), CLEANUP_NS_DOMAIN = Buffer.from("threadline.runtime-authority-ns/cleanup/1\0", "ascii");

const L = MANIFEST.limits;
export const MAX_ID_BYTES = L.maxIdBytes, MAX_FRAME_BYTES = L.maxFrameBytes, MAX_RECON_TTL_NS = BigInt(L.maxReconciliationTtlSeconds) * 1_000_000_000n;
export const ACTION_KEY_BYTES = L.actionKeyBytes, ACTION_COMMITMENT_BYTES = L.actionCommitmentBytes;
export const INT64_MAX = BigInt(L.int64Max), MIN_TS_SECONDS = -62135596800n, MAX_TS_SECONDS = 253402300799n;

export const ENUMS = {};
for (const [key, [prefix, names]] of Object.entries(MANIFEST.sequentialEnums)) {
  const byName = { [`${prefix}_UNSPECIFIED`]: 0 }, byNumber = new Set();
  for (let i = 0; i < names.length; i += 1) { byName[`${prefix}_${names[i]}`] = i + 1; byNumber.add(i + 1); }
  ENUMS[key] = { byName, byNumber };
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
  "schemaContract", "actionBindingGrammar", "profileAndSliceAMode", "canonicalIdentifiers",
  "binaryWireStrictness", "jsonWireStrictness", "snapshotAndAssignmentBounds",
  "principalAndAudienceAuth", "admissionAndOncePolicy", "cleanupAndReceiptPolicy",
];
