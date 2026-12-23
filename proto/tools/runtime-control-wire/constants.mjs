import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";

export const MANIFEST = JSON.parse(readFileSync(join(repositoryRoot, "test", "fixtures", "proto", "runtime-control-wire", "manifest.json"), "utf8"));
export const CONTROL_PROFILE = MANIFEST.profile;
export const ACK_RPC = "threadline.runtime.v1.RuntimeGatewayService/AcknowledgeControl";
export const FRAME_DOMAIN = Buffer.from("threadline.runtime-control-frame/1\0", "ascii");
export const ACK_DOMAIN = Buffer.from("threadline.runtime-control-ack/1\0", "ascii");
export const ACK_NS_DOMAIN = Buffer.from("threadline.runtime-control-ack-ns/1\0", "ascii");
export const ASCII_PRINTABLE = /^[\x21-\x7e]+$/u;

const L = MANIFEST.limits;
export const MAX_ID_BYTES = L.maxIdBytes, MAX_REASON_BYTES = L.maxReasonBytes, MAX_ENVELOPE_BYTES = L.maxEnvelopeBytes;
export const MAX_UNACKED_ENVELOPES = L.maxUnackedEnvelopes, MAX_UNACKED_BYTES = L.maxUnackedBytes;
export const RESERVED_SLOTS_PER_RUN = L.reservedSlotsPerRun, MAX_OUTSTANDING_RUNS = L.maxOutstandingRunsPerGeneration;
export const MAX_DISPATCH_ISSUANCES = L.maxDispatchIssuancesPerRun, MAX_PREPARED_ACTIONS = L.maxPreparedActionsPerRun;
export const INT64_MAX = BigInt(L.int64Max), MIN_TS_SECONDS = -62135596800n, MAX_TS_SECONDS = 253402300799n;

export const ACTOR_TYPE_AGENT = 2, APPROVAL_STATE_PENDING = 1, APPROVAL_STATE_DENIED = 3;
export const CANCEL_CAUSE_USER = 1, CANCEL_CAUSE_DENIED = 2;
export const RUN_STATE_COMPLETED = 5, RUN_STATE_FAILED = 6, RUN_STATE_CANCELLED = 7;
export const DISP_OWNER_CLEANUP = 2, DISP_NEVER_ADMITTED = 3, DISP_SUPERSEDED = 4;
export const HINT_FIELD_BY_KIND = { 1: "dispatch_available", 2: "approval_changed", 3: "authority_invalidated", 4: "cancel_requested", 5: "run_terminal" };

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
  "controlProfileAndKind", "canonicalIdentifiers", "signedBigIntAndDecimals", "binaryWireStrictness",
  "jsonWireStrictness", "frameAndStreamBounds", "hintAndAgentInvariants", "recipientAndEpochAuth",
  "dualConsumerProhibition", "cursorAndGapDiscipline", "ackReceiptIdempotency", "schemaContract",
];
