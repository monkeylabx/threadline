import {
  ALLOWED_DESTINATION, AUDIT_ACTION_SPECS, AUDIT_TARGET_TYPES,
  EVENT_DESCRIPTOR_SPECS, EVENT_RECORD_KEYS, TASK_CONTROL_PAYLOAD_CEILING,
} from "./constants.mjs";
import { assertEqPairs, assertExactKeys, assertIds, fail, parsePositiveBigInt, parseTimestamp } from "./codec.mjs";
import { assertMinimized, computeOutboxMessageId, decodeEnvelopeWire } from "./wire-codec.mjs";
import { decodeC2Payload, encodeC2Payload } from "./payload-codec.mjs";

const HEX_RE = /^(?:[0-9a-f]{2})+$/u;
const EVENT_DUP_KEYS = ["eventType", "schemaVersion", "aggregateKind", "aggregateId", "destination", "occurredAt", "payloadHex"];

function checkAuditDescriptors(items) {
  const names = Object.keys(AUDIT_ACTION_SPECS);
  if (!Array.isArray(items) || items.length !== names.length) fail("registry-unknown", "audit action count");
  for (let i = 0; i < names.length; i += 1) {
    const item = items[i], spec = AUDIT_ACTION_SPECS[names[i]];
    assertExactKeys(item, ["action", "targetType", "succeededActorTypes", "approvalRule", "requiresEvidence", "sentinel"], "invalid-shape");
    assertEqPairs([[item.action, names[i]], [item.targetType, spec.targetType], [item.approvalRule, spec.approvalRule], [item.requiresEvidence, spec.requiresEvidence], [item.sentinel, spec.sentinel], [JSON.stringify(item.succeededActorTypes), JSON.stringify(spec.actorTypes)]], "registry-unknown", "audit descriptor");
  }
}

function checkEventDescriptors(items) {
  const names = Object.keys(EVENT_DESCRIPTOR_SPECS);
  if (!Array.isArray(items) || items.length !== names.length) fail("registry-unknown", "event count");
  for (let i = 0; i < names.length; i += 1) {
    const item = items[i], spec = EVENT_DESCRIPTOR_SPECS[names[i]];
    assertExactKeys(item, ["eventType", "schemaVersion", "aggregateKind", "destinations", "payloadKindHex", "maxPayloadBytes"], "invalid-shape");
    if (item.maxPayloadBytes > TASK_CONTROL_PAYLOAD_CEILING) fail("registry-unknown", "ceiling");
    assertEqPairs([[item.eventType, names[i]], [item.schemaVersion, spec.schemaVersion], [item.aggregateKind, spec.aggregateKind], [item.payloadKindHex, `0x${spec.payloadKind.toString(16)}`], [item.maxPayloadBytes, spec.maxPayloadBytes], [JSON.stringify(item.destinations), JSON.stringify([ALLOWED_DESTINATION])]], "registry-unknown", "event descriptor");
  }
}

export function validateDescriptors(doc, guards) {
  if (!guards.has("descriptorRegistry")) return;
  assertExactKeys(doc, ["schemaVersion", "auditTargetTypes", "auditActions", "destinations", "domainEvents"], "invalid-shape");
  assertEqPairs([[doc.schemaVersion, 1], [JSON.stringify(doc.auditTargetTypes), JSON.stringify(AUDIT_TARGET_TYPES)], [JSON.stringify(doc.destinations), JSON.stringify([ALLOWED_DESTINATION])]], "registry-unknown", "descriptor header");
  checkAuditDescriptors(doc.auditActions);
  checkEventDescriptors(doc.domainEvents);
}

function checkApprovalCancelRules(eventType, data) {
  if (eventType === "approval.decided") {
    assertEqPairs([[data.approvalState === 2, data.issuedCapabilityGrantId !== null], [data.approvalState === 2, data.expiresAt !== null], [data.approvalState === 3, data.cancellationIntentId !== null]], "invalid-value", "approval decided invariants");
  }
  if (eventType === "run.cancel_requested" && (data.cause === 2) !== (data.sourceApprovalId !== null)) fail("invalid-value", "cancel source");
}

function checkTerminalRules(eventType, data) {
  if (eventType === "run.failed") {
    if (data.failureReasonCode === 1 && data.cleanupVerdict !== 3) fail("invalid-value", "cleanup verdict");
    if ([1, 5, 6].includes(data.failureReasonCode) && data.safetyBarrierId === null) fail("invalid-value", "barrier required");
  }
  if (eventType === "run.cancelled") {
    const owner = data.cancellationDisposition === 2;
    const verdictOk = owner ? [1, 2].includes(data.cleanupVerdict) : data.cleanupVerdict === 0;
    assertEqPairs([[owner, data.ownerGeneration !== null], [owner, data.cleanupEvidenceId !== null], [verdictOk, true]], "invalid-value", "cancelled proof");
  }
}

function checkEnvelopeMatch(record, payloadBuf, occurred, outboxEntryId) {
  if (computeOutboxMessageId(record.tenantId, record.eventId, record.destination, record.replayGeneration) !== record.messageIdHex) fail("hash-mismatch", "message id");
  const env = decodeEnvelopeWire(Buffer.from(record.envelopeHex, "hex"));
  if (env.tenantId !== record.tenantId) fail("tenant-mismatch", "envelope tenant");
  assertEqPairs([[env.envelopeVersion, 1], [env.eventId, record.eventId], [env.eventType, record.eventType], [env.schemaVersion, record.schemaVersion], [env.outboxEntryId, outboxEntryId], [env.occurredAt.seconds, occurred.seconds], [env.occurredAt.nanos, occurred.nanos], [env.payload.equals(payloadBuf), true]], "envelope-mismatch", "envelope fields");
}

function resolveEventSpec(record, guards) {
  const spec = EVENT_DESCRIPTOR_SPECS[record.eventType];
  if (!guards.has("eventRegistryAndRouting")) return spec;
  if (!spec || record.schemaVersion !== spec.schemaVersion || record.destination !== spec.destination) fail("registry-unknown", "event descriptor");
  if (record.aggregateKind !== spec.aggregateKind) fail("invalid-value", "aggregate kind");
  return spec;
}

export function validateDomainEventRecord(record, guards) {
  assertMinimized(record, EVENT_RECORD_KEYS, guards, "eventMinimization");
  assertIds([record.tenantId, record.eventId, record.aggregateId]);
  const occurred = parseTimestamp(record.occurredAt), outboxEntryId = parsePositiveBigInt(record.outboxEntryId);
  const spec = resolveEventSpec(record, guards);
  if (!HEX_RE.test(record.payloadHex) || !HEX_RE.test(record.envelopeHex)) fail("invalid-value", "hex");
  const payloadBuf = Buffer.from(record.payloadHex, "hex");
  if (spec) {
    decodeC2Payload(spec, payloadBuf, guards);
    const encoded = encodeC2Payload(spec, record.payload, guards);
    if (guards.has("eventPayloadBounds")) {
      if (!encoded.equals(payloadBuf) || record.payload[spec.aggregateField] !== record.aggregateId) fail("invalid-value", "payload/aggregate");
      checkApprovalCancelRules(record.eventType, record.payload);
      checkTerminalRules(record.eventType, record.payload);
    }
  }
  if (guards.has("eventEnvelopeAndMsgId")) checkEnvelopeMatch(record, payloadBuf, occurred, outboxEntryId);
}

export function checkEventDuplicate(existing, candidate, guards) {
  if (existing.tenantId !== candidate.tenantId) return "distinct-tenant";
  if (existing.eventId !== candidate.eventId) return "distinct-id";
  if (!guards.has("eventDuplicateIdentity")) return "duplicate-exact";
  for (const key of EVENT_DUP_KEYS) if (existing[key] !== candidate[key]) fail("idempotency-conflict", "changed event");
  return "duplicate-exact";
}

export function applyMutation(source, mut) {
  const copy = structuredClone(source);
  if (mut.operation === "delete-event") { copy.events.splice(mut.index, 1); return copy; }
  if (mut.operation === "swap-events") { [copy.events[mut.left], copy.events[mut.right]] = [copy.events[mut.right], copy.events[mut.left]]; return copy; }
  if (mut.operation === "oversize-payload") { copy.payloadHex = Buffer.concat([Buffer.from(copy.payloadHex, "hex"), Buffer.alloc(mut.padBytes, 0xaa)]).toString("hex"); return copy; }
  if (mut.operation === "patch") { Object.assign(copy, structuredClone(mut.fields)); return copy; }
  const parts = mut.path ? mut.path.split(".") : [];
  let cursor = copy;
  for (const part of parts.slice(0, -1)) cursor = cursor[part];
  const leaf = parts.at(-1);
  if (mut.operation === "set") cursor[leaf] = mut.value;
  else if (mut.operation === "add-field") (leaf ? cursor[leaf] : copy)[mut.field] = mut.value;
  else fail("invalid-shape", "unknown mutation op");
  return copy;
}
