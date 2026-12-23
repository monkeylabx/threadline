import { fail } from "../authored-field-wire/errors.mjs";
import { encStr, i64be, u8, u32be, u64be } from "../task-command-wire/encoding.mjs";
import {
  APPROVAL_STATE_DENIED, APPROVAL_STATE_PENDING, CANCEL_CAUSE_DENIED, CANCEL_CAUSE_USER,
  DISP_NEVER_ADMITTED, DISP_OWNER_CLEANUP, DISP_SUPERSEDED, ENUMS, HINT_FIELD_BY_KIND,
  INT64_MAX, MAX_ID_BYTES, MAX_REASON_BYTES, MAX_TS_SECONDS, MIN_TS_SECONDS,
  RUN_STATE_CANCELLED, RUN_STATE_COMPLETED, RUN_STATE_FAILED,
} from "./constants.mjs";

const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;
const VALID_TERMINAL_SHAPES = new Set([
  `${RUN_STATE_COMPLETED}:0:0:0`, `${RUN_STATE_CANCELLED}:0:1:${DISP_OWNER_CLEANUP}`,
  `${RUN_STATE_CANCELLED}:0:1:${DISP_NEVER_ADMITTED}`, `${RUN_STATE_FAILED}:1:0:0`, `${RUN_STATE_FAILED}:1:1:${DISP_SUPERSEDED}`,
]);

export function checkText(value, maxBytes, allowEmpty, name, guards) {
  if (typeof value !== "string") fail("INVALID_ARGUMENT", null, `${name} must be string`);
  if (value === "" && allowEmpty) return "";
  if (!guards.has("canonicalIdentifiers")) return value;
  const len = Buffer.byteLength(value, "utf8");
  if (len < 1 || len > maxBytes || value.trim() !== value || CONTROL_OR_SURROGATE.test(value)) fail("INVALID_ARGUMENT", null, `invalid identifier ${name}`);
  return value;
}

export function checkInt64Range(value, min, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("signedBigIntAndDecimals") && (value < min || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside [${min}, INT64_MAX]`);
  return value < 0n ? 0n : value;
}

export function checkEnum(value, table, allowZero, name, guards) {
  if (!Number.isInteger(value)) fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (allowZero && value === 0) return 0;
  if (guards.has("hintAndAgentInvariants") && !table.byNumber.has(value)) fail("INVALID_ARGUMENT", null, `invalid enum ${name}=${value}`);
  return value;
}

export function encodeTimestamp(ts, name) {
  if (!ts || ts.seconds < MIN_TS_SECONDS || ts.seconds > MAX_TS_SECONDS || ts.nanos < 0 || ts.nanos >= 1_000_000_000) fail("INVALID_ARGUMENT", null, `invalid timestamp ${name}`);
  return Buffer.concat([i64be(ts.seconds), u32be(ts.nanos)]);
}

function encodeDispatchHint(h, g) {
  return Buffer.concat([encStr(checkText(h.dispatch_id, MAX_ID_BYTES, false, "dispatch_id", g)), encStr(checkText(h.context_manifest_id, MAX_ID_BYTES, false, "context_manifest_id", g)), u64be(checkInt64Range(h.context_manifest_version, 1n, "context_manifest_version", g)), encodeTimestamp(h.expires_at, "expires_at")]);
}

function encodeApprovalHint(h, g) {
  const st = checkEnum(h.approval_state, ENUMS.APPROVAL_STATES, false, "approval_state", g);
  const hasRev = h.decision_revision !== null, consumption = checkText(h.consumption_id, MAX_ID_BYTES, true, "consumption_id", g);
  if (g.has("hintAndAgentInvariants")) {
    const bad = (st === APPROVAL_STATE_PENDING ? (hasRev || consumption !== "") : !hasRev) || (st === APPROVAL_STATE_DENIED && consumption !== "");
    if (bad) fail("INVALID_ARGUMENT", null, "inconsistent ApprovalChangedHint revision or consumption_id");
  }
  const rev = hasRev ? Buffer.concat([u8(1), u64be(checkInt64Range(h.decision_revision, 1n, "decision_revision", g))]) : u8(0);
  return Buffer.concat([encStr(checkText(h.approval_id, MAX_ID_BYTES, false, "approval_id", g)), u32be(st), encStr(checkText(h.action_id, MAX_ID_BYTES, false, "action_id", g)), u64be(checkInt64Range(h.action_version, 1n, "action_version", g)), rev, encStr(consumption), encodeTimestamp(h.expires_at, "expires_at")]);
}

function encodeInvalidationOrCancelHint(kindCode, h, g) {
  if (kindCode === 3) return Buffer.concat([u32be(checkEnum(h.reason, ENUMS.INVALIDATION_REASONS, false, "reason", g)), encStr(checkText(h.subject_id, MAX_ID_BYTES, true, "subject_id", g)), encStr(checkText(h.policy_version, MAX_ID_BYTES, true, "policy_version", g))]);
  const cause = checkEnum(h.cause, ENUMS.CANCEL_CAUSES, false, "cause", g), src = checkText(h.source_approval_id, MAX_ID_BYTES, true, "source_approval_id", g);
  if (g.has("hintAndAgentInvariants") && ((cause === CANCEL_CAUSE_DENIED && src === "") || (cause === CANCEL_CAUSE_USER && src !== ""))) fail("INVALID_ARGUMENT", null, "inconsistent CancelRequestedHint source_approval_id");
  return Buffer.concat([encStr(checkText(h.cancellation_intent_id, MAX_ID_BYTES, false, "cancellation_intent_id", g)), u64be(checkInt64Range(h.intent_version, 1n, "intent_version", g)), u32be(cause), encStr(src), encodeTimestamp(h.requested_at, "requested_at")]);
}

function checkTerminalInvariants(st, reason, intentId, disp, barrierId) {
  const shape = `${st}:${reason ? 1 : 0}:${intentId ? 1 : 0}:${disp}`;
  const barrierOk = st === RUN_STATE_FAILED ? (reason !== "cleanup_failed" || barrierId !== "") : barrierId === "";
  return VALID_TERMINAL_SHAPES.has(shape) && barrierOk;
}

function encodeTerminalHint(h, g) {
  const st = checkEnum(h.terminal_state, ENUMS.RUN_STATES, false, "terminal_state", g), reason = checkText(h.failure_reason, MAX_REASON_BYTES, true, "failure_reason", g);
  const intentId = checkText(h.cancellation_intent_id, MAX_ID_BYTES, true, "cancellation_intent_id", g), disp = checkEnum(h.cancellation_disposition, ENUMS.CANCEL_DISPOSITIONS, true, "cancellation_disposition", g);
  const barrierId = checkText(h.safety_barrier_id, MAX_ID_BYTES, true, "safety_barrier_id", g);
  if (g.has("hintAndAgentInvariants") && !checkTerminalInvariants(st, reason, intentId, disp, barrierId)) fail("INVALID_ARGUMENT", null, "inconsistent RunTerminalHint fields");
  return Buffer.concat([u32be(st), encStr(reason), encStr(intentId), u32be(disp), encStr(barrierId), encodeTimestamp(h.finished_at, "finished_at")]);
}

export function validateAndEncodeHint(env, kindCode, guards) {
  const fieldName = HINT_FIELD_BY_KIND[kindCode];
  if (guards.has("controlProfileAndKind") && (!fieldName || env.$oneof.hint !== fieldName || !env[fieldName])) fail("INVALID_ARGUMENT", null, "ControlEnvelope kind/hint mismatch");
  const h = env[fieldName];
  if (!h) return u8(0);
  const body = kindCode === 1 ? encodeDispatchHint(h, guards) : kindCode === 2 ? encodeApprovalHint(h, guards) : kindCode === 5 ? encodeTerminalHint(h, guards) : encodeInvalidationOrCancelHint(kindCode, h, guards);
  return Buffer.concat([u8(kindCode), body]);
}
