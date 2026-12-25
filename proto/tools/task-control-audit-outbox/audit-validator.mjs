import {
  AUDIT_ACTION_SPECS, AUDIT_DOMAIN, AUDIT_EVIDENCE_KEYS, AUDIT_EVENT_KEYS,
  AUDIT_OUTCOMES, AUDIT_REASONS, AUDIT_TARGET_TYPES, EVIDENCE_DOMAIN, OUTCOME_REASONS, ZERO_HASH,
} from "./constants.mjs";
import {
  assertEqPairs, assertExactKeys, assertIds, fail, isCanonicalId, parsePositiveBigInt, parseTimestamp, sha256Hex,
} from "./codec.mjs";
import { assertMinimized, canonicalizeJcs } from "./wire-codec.mjs";

const HEX64_RE = /^[0-9a-f]{64}$/u;
const SENTINELS = ["unallocated", "unresolved"];
const NON_DB_KEYS = ["contractVersion", "auditEventId", "tenantId", "principal", "action", "outcome", "reason", "target", "policyVersion", "requestId", "approvalId", "recoveryCaseId", "evidenceDigestHex"];

export function hashAuditEvent(event) {
  const projection = structuredClone(event);
  delete projection.eventHashHex;
  return sha256Hex(Buffer.from(`${AUDIT_DOMAIN}${canonicalizeJcs(projection)}`, "utf8"));
}

export function hashEvidenceProjection(evidence) {
  return sha256Hex(Buffer.from(`${EVIDENCE_DOMAIN}${canonicalizeJcs(evidence)}`, "utf8"));
}

function checkEvidenceNonDisclosure(event, ev, guards) {
  if (!guards.has("auditAttemptNonDisclosure")) return;
  if (event.outcome !== "succeeded" && ev.domainEventId !== null) fail("invalid-value", "denied domainEventId");
  if (!SENTINELS.includes(event.target.targetId)) return;
  if (event.target.targetType === "task" && ev.taskId !== null) fail("invalid-value", "sentinel taskId");
  if (event.target.targetType === "run" && ev.runId !== null) fail("invalid-value", "sentinel runId");
}

function checkAuditEvidence(event, ev, guards) {
  if (event.evidenceDigestHex === null) { if (ev) fail("invalid-value", "unexpected evidence"); return; }
  if (!HEX64_RE.test(event.evidenceDigestHex) || !ev) fail("invalid-value", "evidence digest");
  assertMinimized(ev, AUDIT_EVIDENCE_KEYS, guards, "auditMinimization");
  assertEqPairs([
    [ev.evidenceSchemaVersion, "1"], [ev.auditEventId, event.auditEventId], [ev.tenantId, event.tenantId],
    [ev.action, event.action], [ev.outcome, event.outcome], [ev.approvalId, event.approvalId], [ev.policyVersion, event.policyVersion],
  ], "invalid-value", "evidence binding");
  assertIds([ev.taskId, ev.runId, ev.domainEventId, ev.operationId], true);
  for (const num of [ev.controlRevision, ev.ownerGeneration, ev.runFence]) if (num !== null) parsePositiveBigInt(num);
  checkEvidenceNonDisclosure(event, ev, guards);
  if (guards.has("auditChainAndHash") && hashEvidenceProjection(ev) !== event.evidenceDigestHex) fail("hash-mismatch", "evidence digest");
}

function checkAuditAttempt(event, spec, guards) {
  const isSentinel = SENTINELS.includes(event.target.targetId);
  const wantApp = spec.approvalRule === "null" ? null : spec.approvalRule === "target" ? event.target.targetId : event.approvalId;
  if (event.outcome === "succeeded") {
    if (guards.has("auditAttemptNonDisclosure")) assertEqPairs([[isSentinel, false], [event.target.targetVersion !== null, true]], "invalid-value", "succeeded target");
    assertEqPairs([[event.approvalId, wantApp], [Boolean(spec.requiresEvidence && event.evidenceDigestHex === null), false]], "invalid-value", "succeeded binding");
    return;
  }
  if (!guards.has("auditAttemptNonDisclosure")) return;
  if (isSentinel) { assertEqPairs([[event.target.targetId, spec.sentinel], [event.target.targetVersion, null], [event.approvalId, null]], "invalid-value", "sentinel"); return; }
  assertEqPairs([[spec.sentinel !== "unallocated", true], [event.approvalId, wantApp]], "invalid-value", "denied target binding");
}

function checkAuditRegistry(event, guards) {
  if (!guards.has("auditRegistryAndTarget")) return;
  const known = Object.hasOwn(AUDIT_ACTION_SPECS, event.action) && AUDIT_OUTCOMES.includes(event.outcome) &&
    AUDIT_REASONS.includes(event.reason) && AUDIT_TARGET_TYPES.includes(event.target.targetType);
  if (!known) fail("registry-unknown", "audit registry");
  const spec = AUDIT_ACTION_SPECS[event.action];
  if (event.target.targetType !== spec.targetType || !OUTCOME_REASONS[event.outcome].includes(event.reason)) fail("invalid-value", "action/reason");
  if (event.outcome === "succeeded" && !spec.actorTypes.includes(event.principal.actorType)) fail("invalid-value", "actor type");
}

export function validateAuditEvent(event, evidence, guards) {
  assertMinimized(event, AUDIT_EVENT_KEYS, guards, "auditMinimization");
  assertExactKeys(event.principal, ["actorId", "actorType"], "invalid-shape");
  assertExactKeys(event.target, ["targetType", "targetId", "targetVersion"], "invalid-shape");
  assertIds([event.auditEventId, event.tenantId, event.policyVersion, event.requestId, event.principal.actorId, event.target.targetId]);
  assertIds([event.approvalId], true);
  assertEqPairs([[event.contractVersion, "1"], [event.recoveryCaseId, null], [["1", "2", "3"].includes(event.principal.actorType), true]], "invalid-value", "header");
  parsePositiveBigInt(event.tenantSequence);
  if (event.target.targetVersion !== null) parsePositiveBigInt(event.target.targetVersion);
  const recordedAt = parseTimestamp(event.recordedAt);
  if (!HEX64_RE.test(event.previousEventHashHex) || !HEX64_RE.test(event.eventHashHex)) fail("invalid-value", "hash hex");
  checkAuditRegistry(event, guards);
  if (AUDIT_ACTION_SPECS[event.action]) checkAuditAttempt(event, AUDIT_ACTION_SPECS[event.action], guards);
  checkAuditEvidence(event, evidence, guards);
  return recordedAt;
}

function checkChainEntry(chain, ev, index, state, guards) {
  if (guards.has("auditChainAndHash") && ev.tenantId !== chain.tenantId) fail("tenant-mismatch", "event tenant");
  const rec = validateAuditEvent(ev, chain.evidences[ev.auditEventId] ?? null, guards);
  if (guards.has("auditChainAndHash")) {
    assertEqPairs([
      [state.seenIds.has(ev.auditEventId), false], [ev.tenantSequence, String(index + 1)],
      [ev.previousEventHashHex, state.prevHash], [state.prevTime === null || rec.totalNanos >= state.prevTime, true],
    ], "chain-mismatch", "chain link");
    if (hashAuditEvent(ev) !== ev.eventHashHex) fail("hash-mismatch", "event hash");
  }
  state.seenIds.add(ev.auditEventId); state.prevHash = ev.eventHashHex; state.prevTime = rec.totalNanos;
}

export function verifyAuditChain(chain, guards) {
  assertMinimized(chain, ["tenantId", "events", "evidences", "head"], guards, "auditMinimization");
  if (!isCanonicalId(chain.tenantId) || !Array.isArray(chain.events) || chain.events.length === 0) fail("invalid-shape", "chain");
  assertExactKeys(chain.head, ["tenantId", "lastSequence", "lastAuditEventId", "lastEventHashHex"], "invalid-shape");
  const state = { prevHash: ZERO_HASH, prevTime: null, seenIds: new Set() };
  for (let i = 0; i < chain.events.length; i += 1) checkChainEntry(chain, chain.events[i], i, state, guards);
  if (!guards.has("auditChainAndHash")) return;
  const last = chain.events.at(-1);
  if (chain.head.tenantId !== chain.tenantId) fail("tenant-mismatch", "head tenant");
  assertEqPairs([[chain.head.lastSequence, last.tenantSequence], [chain.head.lastAuditEventId, last.auditEventId], [chain.head.lastEventHashHex, last.eventHashHex]], "chain-mismatch", "head");
}

export function checkAuditDuplicate(existing, candidate, guards) {
  if (existing.tenantId !== candidate.tenantId) return "distinct-tenant";
  if (existing.auditEventId !== candidate.auditEventId) return "distinct-id";
  if (!guards.has("auditDuplicateIdentity")) return "duplicate-exact";
  const a = {}, b = {};
  for (const key of NON_DB_KEYS) { a[key] = existing[key]; b[key] = candidate[key]; }
  if (canonicalizeJcs(a) !== canonicalizeJcs(b)) fail("idempotency-conflict", "changed same-identity audit");
  return "duplicate-exact";
}
