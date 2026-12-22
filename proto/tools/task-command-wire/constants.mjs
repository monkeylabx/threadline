import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";

export const MANIFEST = JSON.parse(readFileSync(join(repositoryRoot, "test", "fixtures", "proto", "task-command-wire", "manifest.json"), "utf8"));
export const COMMAND_DOMAIN = Buffer.from("threadline.task-command/1\0", "ascii");
export const HUMAN_NS_DOMAIN = Buffer.from("threadline.task-command-ns/human/1\0", "ascii");
export const RUNTIME_NS_DOMAIN = Buffer.from("threadline.task-command-ns/runtime/1\0", "ascii");
export const ASCII_PRINTABLE = /^[\x21-\x7e]+$/u;

export const MAX_ID_BYTES = 128, MAX_REASON_BYTES = 256, MAX_PARTICIPANTS = 16, MAX_PRODUCER_BATCH = 128, ACTION_COMMITMENT_BYTES = 32;
export const INT64_MAX = 9223372036854775807n, MIN_TS_SECONDS = -62135596800n, MAX_TS_SECONDS = 253402300799n;
export const APPROVAL_SCOPE_ONCE = 1, RUN_EVENT_STARTED = 1;
export const RUN_STATE_COMPLETED = 5, RUN_STATE_FAILED = 6, RUN_STATE_CANCELLED = 7;
export const CLEANUP_VERDICT_SYNTHETIC = 2, CLEANUP_VERDICT_FAILED = 3;
export const TERMINAL_RUN_STATES = new Set([RUN_STATE_COMPLETED, RUN_STATE_FAILED, RUN_STATE_CANCELLED]);
export const SCOPE_FIELDS = MANIFEST.scopeFields, RPCS = MANIFEST.rpcs;
export const RUNTIME_RPCS = new Set([RPCS.RequestApproval, RPCS.SubmitRunEvents, RPCS.CompleteRun]);
export const AUTHORED_CONTENT_VIEWS = new Set([RPCS.CreateTask, RPCS.DecideApproval, RPCS.RevokeApproval, "GetTask", "GetApproval", "ListApprovals"]);
export const PROFILE_BOUND_RPCS = new Set([...AUTHORED_CONTENT_VIEWS, RPCS.StartRun, RPCS.RequestApproval]);

export const ENUMS = {};
for (const [key, [prefix, names]] of Object.entries(MANIFEST.sequentialEnums)) {
  const byName = {}, byNumber = new Set();
  for (let i = 0; i < names.length; i += 1) { byName[`${prefix}_${names[i]}`] = i + 1; byNumber.add(i + 1); }
  ENUMS[key] = { byName, byNumber };
}
export const { ACTOR_TYPES, APPROVAL_SCOPES, BINDING_PROFILES, CAPABILITIES, CLEANUP_VERDICTS, PARTICIPANT_ROLES, RUN_EVENT_TYPES, RUN_STATES, TASK_PRIORITIES } = ENUMS;

const toCamel = (snake) => snake.replace(/_([a-z])/gu, (_, ch) => ch.toUpperCase());
export const MESSAGE_SCHEMAS = {};
for (const [msg, fields] of Object.entries(MANIFEST.messageSchemas)) {
  MESSAGE_SCHEMAS[msg] = [];
  for (const [tag, name, kind, extra = {}] of fields) {
    MESSAGE_SCHEMAS[msg].push({ tag, name, camel: toCamel(name), kind, ...extra, ...(extra.enum ? { table: ENUMS[extra.enum] } : {}) });
  }
}

export const ALL_GUARDS = [
  "operationIdFormat", "canonicalIdentifiers", "positiveSignedBigInt", "binaryUnknownOrDuplicateTag",
  "jsonStrictCommandKeys", "enumAndSliceAMode", "authoredSlotComposition", "setUniquenessAndTimestamps",
  "actionAndOwnerProof", "namespaceIsolation", "idempotencyAndTombstone", "disclosureAndGrantReplay",
  "cancellationAndNeverAdmitted", "ownerFenceAndSafetyBarrier", "producerSequenceMapping", "schemaContract",
];
