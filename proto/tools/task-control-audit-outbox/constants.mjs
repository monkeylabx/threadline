// Closed registries and normative limits for Slice A Task control audit and
// Domain Event / Outbox descriptors (GAP G3, Issue #356).

export const CONTRACT_PATH = "docs/contracts/task-control-audit-outbox.md";
export const FIXTURE_CLASSIFICATION = "synthetic-no-secrets";
export const AUDIT_DOMAIN = "threadline.audit.event/v1\n";
export const EVIDENCE_DOMAIN = "threadline.audit.task-control-evidence/v1\n";
export const MSG_ID_DOMAIN = "threadline.outbox.msg-id/v1\0";
export const ZERO_HASH = "0".repeat(64);
export const MAX_INT64 = 9223372036854775807n;
export const MAX_ID_BYTES = 128;
export const TASK_CONTROL_PAYLOAD_CEILING = 16384;
export const OUTBOX_PAYLOAD_HARD_LIMIT = 262144;
export const OUTBOX_WIRE_HARD_LIMIT = 327680;
export const ALLOWED_DESTINATION = "domain-events";
export const MESSAGE_COMMITTED_PAYLOAD_KIND = 0x01;

export const AUDIT_TARGET_TYPES = ["task", "run", "approval"];
export const AUDIT_OUTCOMES = ["succeeded", "denied", "failed"];
export const AUDIT_REASONS = ["authorized", "authorization_denied", "evidence_invalid", "policy_denied", "retention_expired", "state_conflict", "invalid_input", "internal_failure"];
export const OUTCOME_REASONS = {
  succeeded: ["authorized"],
  denied: ["authorization_denied", "policy_denied", "evidence_invalid", "retention_expired"],
  failed: ["state_conflict", "invalid_input", "evidence_invalid", "retention_expired", "internal_failure"],
};
export const AUDIT_EVENT_KEYS = ["contractVersion", "auditEventId", "tenantId", "tenantSequence", "recordedAt", "principal", "action", "outcome", "reason", "target", "policyVersion", "requestId", "approvalId", "recoveryCaseId", "evidenceDigestHex", "previousEventHashHex", "eventHashHex"];
export const AUDIT_EVIDENCE_KEYS = ["evidenceSchemaVersion", "auditEventId", "tenantId", "action", "outcome", "taskId", "runId", "approvalId", "domainEventId", "operationId", "controlRevision", "ownerGeneration", "runFence", "policyVersion"];
export const EVENT_RECORD_KEYS = ["tenantId", "eventId", "eventType", "schemaVersion", "aggregateKind", "aggregateId", "destination", "occurredAt", "replayGeneration", "outboxEntryId", "payload", "payloadHex", "envelopeHex", "messageIdHex"];

export const AUDIT_ACTION_SPECS = {
  "task.create": { targetType: "task", actorTypes: ["1"], approvalRule: "null", requiresEvidence: false, sentinel: "unallocated" },
  "run.start": { targetType: "run", actorTypes: ["1"], approvalRule: "null", requiresEvidence: false, sentinel: "unallocated" },
  "run.cancel.request": { targetType: "run", actorTypes: ["1"], approvalRule: "optional", requiresEvidence: true, sentinel: "unresolved" },
  "approval.request": { targetType: "approval", actorTypes: ["2"], approvalRule: "target", requiresEvidence: false, sentinel: "unallocated" },
  "approval.decide": { targetType: "approval", actorTypes: ["1"], approvalRule: "target", requiresEvidence: true, sentinel: "unresolved" },
  "approval.revoke": { targetType: "approval", actorTypes: ["1", "3"], approvalRule: "target", requiresEvidence: true, sentinel: "unresolved" },
  "approval.consume": { targetType: "approval", actorTypes: ["2"], approvalRule: "target", requiresEvidence: true, sentinel: "unresolved" },
  "run.report": { targetType: "run", actorTypes: ["2"], approvalRule: "null", requiresEvidence: true, sentinel: "unresolved" },
};

export const EVENT_DESCRIPTOR_SPECS = {
  "task.created": { schemaVersion: 1, aggregateKind: "task", destination: ALLOWED_DESTINATION, payloadKind: 0x10, maxPayloadBytes: 1024, aggregateField: "taskId", fields: [["str", "taskId"], ["str", "channelId"], ["str", "taskThreadId"], ["str", "contextManifestId"], ["u64", "manifestVersion"], ["str", "targetRuntimeId"], ["str", "policyVersion"], ["enum", "taskState", [1]], ["ts", "createdAt"]] },
  "run.queued": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x11, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u32", "attempt"], ["u64", "controlRevision"], ["str", "targetRuntimeId"], ["str", "contextManifestId"], ["u64", "manifestVersion"], ["str", "policyVersion"], ["ts", "queuedAt"]] },
  "run.started": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x12, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["str", "runtimeId"], ["u64", "runtimeGeneration"], ["u64", "ownerGeneration"], ["u64", "runFence"], ["str", "executionLeaseId"], ["ts", "startedAt"]] },
  "run.approval_required": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x13, maxPayloadBytes: 2048, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["str", "approvalId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["str", "actionId"], ["u64", "actionVersion"], ["str", "adapterId"], ["u64", "adapterVersion"], ["str", "targetRuntimeId"], ["str", "targetDeviceId"], ["u64", "ownerGeneration"], ["u64", "runFence"], ["enum", "approvalScope", [1]], ["str", "policyVersion"], ["ts", "expiresAt"]] },
  "approval.decided": { schemaVersion: 1, aggregateKind: "approval", destination: ALLOWED_DESTINATION, payloadKind: 0x14, maxPayloadBytes: 1536, aggregateField: "approvalId", fields: [["str", "taskId"], ["str", "runId"], ["str", "approvalId"], ["u64", "controlRevision"], ["u64", "decisionRevision"], ["enum", "approvalState", [2, 3, 4]], ["enum", "approvalScope", [1]], ["optStr", "issuedCapabilityGrantId"], ["optStr", "cancellationIntentId"], ["str", "policyVersion"], ["ts", "decidedAt"], ["optTs", "expiresAt"]] },
  "approval.revoked": { schemaVersion: 1, aggregateKind: "approval", destination: ALLOWED_DESTINATION, payloadKind: 0x15, maxPayloadBytes: 1024, aggregateField: "approvalId", fields: [["str", "taskId"], ["str", "runId"], ["str", "approvalId"], ["u64", "controlRevision"], ["u64", "decisionRevision"], ["optStr", "revokedCapabilityGrantId"], ["str", "policyVersion"], ["ts", "revokedAt"]] },
  "approval.consumed": { schemaVersion: 1, aggregateKind: "approval", destination: ALLOWED_DESTINATION, payloadKind: 0x16, maxPayloadBytes: 1024, aggregateField: "approvalId", fields: [["str", "taskId"], ["str", "runId"], ["str", "approvalId"], ["str", "consumptionId"], ["u64", "controlRevision"], ["u64", "decisionRevision"], ["str", "actionId"], ["u64", "actionVersion"], ["u64", "ownerGeneration"], ["u64", "runFence"], ["ts", "consumedAt"]] },
  "run.cancel_requested": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x17, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["str", "cancellationIntentId"], ["u64", "intentVersion"], ["u64", "controlRevision"], ["enum", "cause", [1, 2]], ["enum", "disposition", [1, 3]], ["optStr", "sourceApprovalId"], ["ts", "requestedAt"]] },
  "run.blocked": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x18, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["enum", "blockReason", [1, 2, 3, 4, 5, 6, 7]], ["optStr", "subjectId"], ["str", "policyVersion"], ["ts", "blockedAt"]] },
  "run.completed": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x19, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["u64", "ownerGeneration"], ["u64", "runFence"], ["str", "cleanupEvidenceId"], ["enum", "cleanupVerdict", [1, 2]], ["ts", "finishedAt"]] },
  "run.failed": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x1a, maxPayloadBytes: 1536, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["u64", "ownerGeneration"], ["u64", "runFence"], ["enum", "failureReasonCode", [1, 2, 3, 4, 5, 6]], ["optStr", "cleanupEvidenceId"], ["enum", "cleanupVerdict", [0, 1, 2, 3]], ["optStr", "safetyBarrierId"], ["ts", "finishedAt"]] },
  "run.cancelled": { schemaVersion: 1, aggregateKind: "run", destination: ALLOWED_DESTINATION, payloadKind: 0x1b, maxPayloadBytes: 1024, aggregateField: "runId", fields: [["str", "taskId"], ["str", "runId"], ["u64", "controlRevision"], ["u64", "canonicalRunEventSeq"], ["str", "cancellationIntentId"], ["enum", "cancellationDisposition", [2, 3]], ["optU64", "ownerGeneration"], ["optStr", "cleanupEvidenceId"], ["enum", "cleanupVerdict", [0, 1, 2]], ["ts", "finishedAt"]] },
};

export const FORBIDDEN_FIELD_NAMES = ["messagePlaintext", "filePlaintext", "prompt", "modelResponse", "token", "capabilityGrant", "capabilityGrantBytes", "capabilityGrantSignature", "claimToken", "nonce", "signature", "privateKey", "publicKey", "recoveryEnvelope", "encryptedFieldCiphertext", "devAuthoredPayload", "rawActionArguments", "unreviewedSensitiveHash", "actionCommitment", "diagnosticText", "workspacePath", "filePath"];
export const FORBIDDEN_FIELD_SET = new Set(FORBIDDEN_FIELD_NAMES);
export const ALL_GUARDS = ["manifestIntegrity", "schemaFrozen", "descriptorRegistry", "auditRegistryAndTarget", "auditMinimization", "auditChainAndHash", "auditAttemptNonDisclosure", "auditDuplicateIdentity", "eventRegistryAndRouting", "eventPayloadBounds", "eventMinimization", "eventEnvelopeAndMsgId", "eventDuplicateIdentity", "bufConvertParity"];
