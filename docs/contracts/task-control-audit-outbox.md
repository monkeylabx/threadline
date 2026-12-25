# Task control minimized audit and delivery descriptors

Status: frozen G3 contract for [#356](https://github.com/monkeylabx/threadline/issues/356), under [#350](https://github.com/monkeylabx/threadline/issues/350).

This contract resolves GAP G3 from the [Slice A Core Task control profile](./slice-a-task-control.md) by registering two closed, Core-owned metadata extensions without altering any existing P03-07A audit fixture, P03-08A Outbox storage/relay rule, Message producer contract, Protobuf wire schema, or database migration:

1. the **closed Task control Audit extension registry** (8 actions, 3 target types, minimized evidence digest, and separately durable denied/failed-attempt semantics); and
2. the **closed Task control Domain Event / Outbox descriptor registry** (12 versioned C2 metadata event types at `schema_version = 1`, aggregate kinds, logical destination `domain-events`, deterministic binary payload layouts `0x10..0x1b`, and bounded encoded sizes).

This document defines reviewed contracts, descriptors, and deterministic verification fixtures only. No Core business handler, storage migration, Worker relay, or production admission claim follows from descriptor verification.

## 1. Authority, ownership, and data minimization

- **Core is the sole authoritative writer.** Tenant identity, authenticated Actor identity/type, policy version, correlation `requestId`, entity IDs (`taskId`, `runId`, `approvalId`, `consumptionId`, `cancellationIntentId`, `safetyBarrierId`, `domainEventId`), database timestamps (`recordedAt`, `occurred_at`, `enqueued_at`), audit `tenantSequence`, canonical `RunEvent.sequence`, and aggregate `controlRevision`/`decisionRevision`/`intentVersion` are assigned or verified by Core inside PostgreSQL transactions. Caller requests, gateway relays, broker headers, and renderer flags cannot supply or widen them.
- **Closed registries fail closed.** Producers MUST select actions, target types, event types, schema versions, aggregate kinds, payload kinds, and logical destinations exclusively from the compiled registries frozen below. Unknown names, unknown versions, caller-selected destinations, and synthesized RPC/table names are rejected before any mutation or insert.
- **Notification-only broker delivery.** Outbox delivery to `domain-events` is strictly an at-least-once wake signal prompting a consumer (Realtime, Desktop, or Runtime) to perform a currently reauthorized Core read (`GetTask`, `GetRun`, `StreamRunEvents`, `GetApproval`, `ReadRunAuthority`, or `ReceiveControl` replay). Broker payloads and JetStream PubAcks NEVER confer membership, execution authority, approval permission, or a Capability Grant, and consumers MUST NOT invent new event names or route on payload content.
- **Strict C2 data minimization.** Every Task control Audit Event, minimized evidence projection, Domain Event payload, `DomainEventEnvelope`, error, log, metric, and fixture is C2 metadata only. The following are strictly forbidden everywhere in these surfaces:
  - `EncryptedField` ciphertext, group/epoch headers, or `DevAuthoredField` opaque payloads (title, goal, justification, decision note);
  - `Prompt` text, model responses, decrypted Context, message/file plaintext, or tool output;
  - raw action arguments, `PreparedActionBinding.commitment` bytes, or unreviewed hashes of sensitive/low-entropy values;
  - reusable `CapabilityGrant` bytes, claim tokens, bearer/session tokens, nonces, signatures, private/public keys, or recovery key material;
  - local filesystem or workspace paths (`filePath`, `workspacePath`); and
  - arbitrary diagnostic text, stack traces, SQL errors, or free-form failure descriptions (`diagnosticText`).
- **Disjoint from Message and P03-07A initial surfaces.** Existing [P03-07A Audit/Retention](../architecture/audit-retention-contract.md) registries/fixtures, [P03-08A Outbox](../architecture/transactional-outbox-contract.md) storage rules, [DomainEventEnvelope](../../proto/threadline/outbox/v1/domain_event.proto) tags `1..8`, and `message.committed`'s payload kind `0x01` (with `0x02` reserved for DM in [Message producer comparison](./message-producer-comparison.md)) remain completely untouched.

## 2. Closed Task control Audit registry extension

Task control Audit Events reuse the exact 17-property v1 `domain.audit_events` projection, RFC 8785 JCS integrity transcript (`threadline.audit.event/v1\n`), SHA-256 hash chain (`previousEventHashHex` starting at 64 zero hex characters for `tenantSequence = "1"`), canonical identifier rules (1–128 UTF-8 bytes, trimmed, no Unicode control/surrogate characters, no `*` or `?`), positive signed-bigint decimal strings (`[1, 9223372036854775807]`), and 9-fractional-digit UTC `recordedAt` timestamps defined in [Audit, Retention, and Recovery metadata contract](../architecture/audit-retention-contract.md).

The existing P03-07A `outcome` registry (`succeeded`, `denied`, `failed`) and `reason` registry (`authorized`, `authorization_denied`, `evidence_invalid`, `policy_denied`, `retention_expired`, `state_conflict`, `invalid_input`, `internal_failure`) are unchanged.

### 2.1 Closed actions, target types, and exact mapping

This extension registers exactly **3 target types**: `task`, `run`, `approval`, and exactly **8 actions** with mandatory 1:1 action-to-target pairing:

| Audit action | Required `target.targetType` | Allowed `principal.actorType` on `succeeded` | `approvalId` rule on `succeeded` | `evidenceDigestHex` on `succeeded` | Pre-allocation / unresolved sentinel on `denied`/`failed` |
| --- | --- | --- | --- | --- | --- |
| `task.create` | `task` | `"1"` (Human) | Must be `null` | Optional | `unallocated` |
| `run.start` | `run` | `"1"` (Human) | Must be `null` | Optional | `unallocated` |
| `run.cancel.request` | `run` | `"1"` (Human) | Optional (set iff cause is `approval_denied`) | Required | `unresolved` |
| `approval.request` | `approval` | `"2"` (Agent via authenticated Runtime) | Must equal `target.targetId` | Optional | `unallocated` |
| `approval.decide` | `approval` | `"1"` (Human) | Must equal `target.targetId` | Required | `unresolved` |
| `approval.revoke` | `approval` | `"1"` (Human) or `"3"` (Core Service auto-revoke) | Must equal `target.targetId` | Required | `unresolved` |
| `approval.consume` | `approval` | `"2"` (Agent via authenticated Runtime) | Must equal `target.targetId` | Required | `unresolved` |
| `run.report` | `run` | `"2"` (Agent via authenticated Runtime / restricted cleanup) | Must be `null` | Required | `unresolved` |

Additional invariant rules for every Task control Audit Event:

- `recoveryCaseId` MUST always be `null` for all 8 Task control actions.
- On `outcome = "succeeded"`:
  - `reason` MUST be `"authorized"`;
  - `target.targetId` MUST be a Core-assigned canonical entity ID (never `"unallocated"` or `"unresolved"`);
  - `target.targetVersion` MUST be a non-null positive signed-bigint decimal string representing the committed entity revision (`"1"` for `task.create`, `run.start`, `approval.request`; positive `control_revision`/`intent_version`/`RunEvent.sequence` for `run.cancel.request` and `run.report`; positive `decision_revision` for `approval.decide`, `approval.revoke`, `approval.consume`); and
  - `principal.actorType` MUST belong to the action's allowed `succeeded` actor set above.
- On `outcome = "denied"`:
  - `reason` MUST be one of `authorization_denied`, `policy_denied`, `evidence_invalid`, or `retention_expired` (never `authorized`).
  - Any authenticated `actorType` (`"1"`, `"2"`, `"3"`) is permitted so unauthorized cross-actor attempts remain auditable.
- On `outcome = "failed"`:
  - `reason` MUST be one of `state_conflict`, `invalid_input`, `evidence_invalid`, `retention_expired`, or `internal_failure` (never `authorized`).
  - Any authenticated `actorType` (`"1"`, `"2"`, `"3"`) is permitted.

### 2.2 Minimized evidence projection and digest

When `evidenceDigestHex` is non-null on a Task control Audit Event, it MUST equal the lowercase hex SHA-256 over:

```text
UTF8("threadline.audit.task-control-evidence/v1\n" + JCS(evidence_projection))
```

`evidence_projection` MUST contain exactly these 14 properties and no others (nullable fields are JSON `null`, never omitted or empty strings):

| Property | Type | Rule |
| --- | --- | --- |
| `evidenceSchemaVersion` | string | Exactly `"1"` |
| `auditEventId` | identifier | Must equal the Audit Event's `auditEventId` |
| `tenantId` | identifier | Must equal the Audit Event's `tenantId` |
| `action` | registry string | Must equal the Audit Event's `action` |
| `outcome` | registry string | Must equal the Audit Event's `outcome` |
| `taskId` | identifier or `null` | Verified tenant-local Task ID; `null` when unallocated/unresolved |
| `runId` | identifier or `null` | Verified tenant-local Run ID; `null` when unallocated/unresolved or `task.create` |
| `approvalId` | identifier or `null` | Must equal the Audit Event's `approvalId` |
| `domainEventId` | identifier or `null` | Core-assigned Domain Event ID committed in the same transaction; MUST be `null` on `denied`/`failed` |
| `operationId` | identifier or `null` | Durable `#355` command operation identity when present; never a token or request hash |
| `controlRevision` | positive bigint string or `null` | Committed Run control revision; `null` when unallocated/unresolved or not applicable |
| `ownerGeneration` | positive bigint string or `null` | Verified execution owner generation when bound to Runtime execution |
| `runFence` | positive bigint string or `null` | Verified Run fencing token when bound to Runtime execution |
| `policyVersion` | identifier | Must equal the Audit Event's `policyVersion` |

### 2.3 Atomic commit, duplicate identity, and separately durable denied/failed-attempt audit

- **Atomic business commit:** On a successful mutating command, Core commits domain state changes, the `#355` durable command receipt, the minimized Audit Event (`outcome = "succeeded"`, `reason = "authorized"`), the corresponding Domain Event(s), and the initial `pending` Outbox Entry(ies) inside **one caller-owned PostgreSQL `READ COMMITTED` transaction**. Failure of any write (including audit head lock/append, Domain Event insert, or Outbox Entry insert) rolls back the entire transaction; Core never returns a Durable Client ACK on rollback.
- **Audit duplicate identity:** `(tenant_id, audit_event_id)` is the immutable Audit idempotency key per P03-07A §4. Repeating an append with identical non-database-owned facts (`principal`, `action`, `outcome`, `reason`, `target`, `policyVersion`, `requestId`, `approvalId`, `recoveryCaseId`, `evidenceDigestHex`) returns the existing immutable Audit Event without allocating a new `tenantSequence` or `recordedAt`. Reusing `(tenant_id, audit_event_id)` with ANY altered non-database-owned fact fails closed with `idempotency-conflict` and never overwrites.
- **Command retry (`own_receipt_read`):** An authorized exact duplicate command retry per [Slice A Task control authorization](./task-control-authorization.md) returns the committed identities and current authorized read view without appending a second business Audit Event, Domain Event, or Outbox Entry.
- **Separately durable denied/failed-attempt audit:** When a command fails authentication/authorization, policy, validation, or a state precondition, the business transaction rolls back completely — **no domain state change, no command receipt, and no Domain Event or Outbox Entry commits.** A rolled-back attempt MUST NEVER reserve a command idempotency key or become a success receipt; retrying the same `operationId` re-evaluates current facts. When policy requires recording that denied or failed attempt:
  1. Core commits the minimized attempt Audit Event in a **separate, independent PostgreSQL transaction** locking `domain.audit_tenant_heads` for the **authenticated principal's Tenant** only (never a Tenant supplied in request fields).
  2. Its `outcome` is `"denied"` or `"failed"`, its `reason` is non-`"authorized"`, and any `evidence_projection` MUST set `domainEventId: null`.
  3. **Non-disclosure of unknown or foreign-tenant targets:** If the attempted entity was not yet allocated (`task.create`, `run.start`, `approval.request`) or could not be resolved inside the authenticated principal's Tenant (unknown ID or foreign-tenant ID), Core MUST NOT invent a target ID or echo the caller's unknown/foreign ID. Instead, Core records `target.targetId = "unallocated"` (for creation/request actions denied before allocation) or `target.targetId = "unresolved"` (for lookup/mutation actions whose target was absent or belonged to another Tenant), with `target.targetVersion = null`, `approvalId = null`, and `null` for unresolved entity IDs in `evidence_projection`. Foreign-tenant objects remain indistinguishable from nonexistent objects.

## 3. Closed Task control Domain Event / Outbox descriptor registry

Every Task/Run/Approval metadata Domain Event commits into `domain.domain_events` and `domain.transactional_outbox` under [Transactional Outbox Storage And Relay Contract](../architecture/transactional-outbox-contract.md) and [Transactional Outbox Deployment Policy](../architecture/transactional-outbox-policy.md), and is transported on the wire exclusively inside the unchanged v1 [DomainEventEnvelope](./domain-event-wire-envelope.md) (`proto/threadline/outbox/v1/domain_event.proto`).

### 3.1 Closed 12-event descriptor table

All 12 registered descriptors pin `schema_version = 1`, logical `destination = ["domain-events"]` (mapped exclusively by Worker to JetStream stream `THREADLINE_DOMAIN_EVENTS_V1` / subject `threadline.domain.events.v1`), `aggregate_kind` in `{task, run, approval}`, and payload kinds `0x10..0x1b` (strictly disjoint from `message.committed`'s `0x01` and reserved DM `0x02`). Every descriptor ceiling is bounded to `<= 2,048` bytes, strictly within the `16,384`-byte Task control payload ceiling and far below the `262,144`-byte Outbox stored-payload hard limit (`327,680`-byte wire limit).

| Event Type | `schema_version` | `aggregate_kind` | `aggregate_id` | Destination | `payload_kind` | Payload ceiling (bytes) |
| --- | ---: | --- | --- | --- | --- | ---: |
| `task.created` | `1` | `task` | `task_id` | `domain-events` | `0x10` | `1024` |
| `run.queued` | `1` | `run` | `run_id` | `domain-events` | `0x11` | `1024` |
| `run.started` | `1` | `run` | `run_id` | `domain-events` | `0x12` | `1024` |
| `run.approval_required` | `1` | `run` | `run_id` | `domain-events` | `0x13` | `2048` |
| `approval.decided` | `1` | `approval` | `approval_id` | `domain-events` | `0x14` | `1536` |
| `approval.revoked` | `1` | `approval` | `approval_id` | `domain-events` | `0x15` | `1024` |
| `approval.consumed` | `1` | `approval` | `approval_id` | `domain-events` | `0x16` | `1024` |
| `run.cancel_requested` | `1` | `run` | `run_id` | `domain-events` | `0x17` | `1024` |
| `run.blocked` | `1` | `run` | `run_id` | `domain-events` | `0x18` | `1024` |
| `run.completed` | `1` | `run` | `run_id` | `domain-events` | `0x19` | `1024` |
| `run.failed` | `1` | `run` | `run_id` | `domain-events` | `0x1a` | `1536` |
| `run.cancelled` | `1` | `run` | `run_id` | `domain-events` | `0x1b` | `1024` |

### 3.2 Deterministic C2 binary payload encoding (`0x10..0x1b`)

All multi-byte integers are big-endian. No trailing bytes, unknown fields, padding, or optional-field omission shortcuts are permitted; decoders fail closed on any length mismatch, unknown kind/version/enum, non-canonical identifier, or invalid timestamp.

Primitive encodings:

- `U8(v)`: 1 unsigned byte (`0..255`).
- `U32BE(v)`: 4-byte unsigned big-endian integer.
- `U64BE(v)`: 8-byte unsigned big-endian integer in the positive signed-bigint domain `[1, 9223372036854775807]`.
- `I64BE(v)`: 8-byte signed two's-complement big-endian integer.
- `STR(s)`: `U32BE(byteLength(utf8(s))) || utf8(s)`, where `s` is a canonical identifier (`1..128` UTF-8 bytes, trimmed, no control/surrogate characters, no `*` or `?`).
- `OPT_STR(s)`: `U8(0x00)` when `null`, or `U8(0x01) || STR(s)` when present.
- `OPT_U64BE(v)`: `U8(0x00)` when `null`, or `U8(0x01) || U64BE(v)` when present.
- `TS(t)`: `I64BE(seconds) || U32BE(nanos)` for a canonical UTC timestamp (`nanos` in `0..999999999`).
- `OPT_TS(t)`: `U8(0x00)` when `null`, or `U8(0x01) || TS(t)` when present.

Every payload starts with `U8(payload_kind) || U8(0x01)` (`layout_version = 1`, matching `schema_version = 1`), followed by the exact ordered fields below:

1. **`task.created` (`0x10`)**: `STR(taskId) || STR(channelId) || STR(taskThreadId) || STR(contextManifestId) || U64BE(manifestVersion) || STR(targetRuntimeId) || STR(policyVersion) || U8(taskState: 1=OPEN) || TS(createdAt)`. `taskId` MUST equal `aggregateId`.
2. **`run.queued` (`0x11`)**: `STR(taskId) || STR(runId) || U32BE(attempt >= 1) || U64BE(controlRevision) || STR(targetRuntimeId) || STR(contextManifestId) || U64BE(manifestVersion) || STR(policyVersion) || TS(queuedAt)`. `runId` MUST equal `aggregateId`.
3. **`run.started` (`0x12`)**: `STR(taskId) || STR(runId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || STR(runtimeId) || U64BE(runtimeGeneration) || U64BE(ownerGeneration) || U64BE(runFence) || STR(executionLeaseId) || TS(startedAt)`. `runId` MUST equal `aggregateId`.
4. **`run.approval_required` (`0x13`)**: `STR(taskId) || STR(runId) || STR(approvalId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || STR(actionId) || U64BE(actionVersion) || STR(adapterId) || U64BE(adapterVersion) || STR(targetRuntimeId) || STR(targetDeviceId) || U64BE(ownerGeneration) || U64BE(runFence) || U8(approvalScope: 1=ONCE) || STR(policyVersion) || TS(expiresAt)`. `runId` MUST equal `aggregateId`. Carries C2 `PreparedActionRef` IDs only — never raw arguments or `PreparedActionBinding.commitment`.
5. **`approval.decided` (`0x14`)**: `STR(taskId) || STR(runId) || STR(approvalId) || U64BE(controlRevision) || U64BE(decisionRevision) || U8(approvalState: 2=APPROVED|3=DENIED|4=EXPIRED) || U8(approvalScope: 1=ONCE) || OPT_STR(issuedCapabilityGrantId) || OPT_STR(cancellationIntentId) || STR(policyVersion) || TS(decidedAt) || OPT_TS(expiresAt)`. `approvalId` MUST equal `aggregateId`. When `APPROVED`, `issuedCapabilityGrantId` (reference ID only, never Grant bytes) and `expiresAt` MUST be present and `cancellationIntentId` MUST be `null`; when `DENIED`, `cancellationIntentId` MUST be present and `issuedCapabilityGrantId`/`expiresAt` MUST be `null`; when `EXPIRED`, all three optional fields MUST be `null`.
6. **`approval.revoked` (`0x15`)**: `STR(taskId) || STR(runId) || STR(approvalId) || U64BE(controlRevision) || U64BE(decisionRevision) || OPT_STR(revokedCapabilityGrantId) || STR(policyVersion) || TS(revokedAt)`. `approvalId` MUST equal `aggregateId`.
7. **`approval.consumed` (`0x16`)**: `STR(taskId) || STR(runId) || STR(approvalId) || STR(consumptionId) || U64BE(controlRevision) || U64BE(decisionRevision) || STR(actionId) || U64BE(actionVersion) || U64BE(ownerGeneration) || U64BE(runFence) || TS(consumedAt)`. `approvalId` MUST equal `aggregateId`.
8. **`run.cancel_requested` (`0x17`)**: `STR(taskId) || STR(runId) || STR(cancellationIntentId) || U64BE(intentVersion) || U64BE(controlRevision) || U8(cause: 1=USER_CANCEL|2=APPROVAL_DENIED) || U8(disposition: 1=PENDING_OWNER_CONFIRMATION|3=CONFIRMED_NEVER_ADMITTED) || OPT_STR(sourceApprovalId) || TS(requestedAt)`. `runId` MUST equal `aggregateId`. `sourceApprovalId` MUST be non-null iff `cause == 2 (APPROVAL_DENIED)`.
9. **`run.blocked` (`0x18`)**: `STR(taskId) || STR(runId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || U8(blockReason: 1=grant_revoked|2=grant_expired|3=approval_revoked|4=approval_expired|5=execution_lease_expired|6=principal_or_policy_revoked|7=route_invalidated) || OPT_STR(subjectId) || STR(policyVersion) || TS(blockedAt)`. `runId` MUST equal `aggregateId`.
10. **`run.completed` (`0x19`)**: `STR(taskId) || STR(runId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || U64BE(ownerGeneration) || U64BE(runFence) || STR(cleanupEvidenceId) || U8(cleanupVerdict: 1=SEALED_AND_EMPTY|2=SYNTHETIC_NO_WORKER) || TS(finishedAt)`. `runId` MUST equal `aggregateId`.
11. **`run.failed` (`0x1a`)**: `STR(taskId) || STR(runId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || U64BE(ownerGeneration) || U64BE(runFence) || U8(failureReasonCode: 1=cleanup_failed|2=execution_failed|3=context_resolve_failed|4=route_unavailable|5=uncertain_action_outcome|6=unreconciled_owner_loss) || OPT_STR(cleanupEvidenceId) || U8(cleanupVerdict: 0=NONE|1=SEALED_AND_EMPTY|2=SYNTHETIC_NO_WORKER|3=CLEANUP_FAILED) || OPT_STR(safetyBarrierId) || TS(finishedAt)`. `runId` MUST equal `aggregateId`. When `failureReasonCode == 1 (cleanup_failed)`, `cleanupVerdict` MUST be `3 (CLEANUP_FAILED)` and `safetyBarrierId` MUST be non-null; when `failureReasonCode` is `5` or `6`, `safetyBarrierId` MUST be non-null.
12. **`run.cancelled` (`0x1b`)**: `STR(taskId) || STR(runId) || U64BE(controlRevision) || U64BE(canonicalRunEventSeq) || STR(cancellationIntentId) || U8(cancellationDisposition: 2=CONFIRMED_OWNER_CLEANUP|3=CONFIRMED_NEVER_ADMITTED) || OPT_U64BE(ownerGeneration) || OPT_STR(cleanupEvidenceId) || U8(cleanupVerdict: 0=NONE|1=SEALED_AND_EMPTY|2=SYNTHETIC_NO_WORKER) || TS(finishedAt)`. `runId` MUST equal `aggregateId`. When `CONFIRMED_OWNER_CLEANUP`, `ownerGeneration` and `cleanupEvidenceId` MUST be present and `cleanupVerdict` MUST be `1` or `2`; when `CONFIRMED_NEVER_ADMITTED`, `ownerGeneration` and `cleanupEvidenceId` MUST be `null` and `cleanupVerdict` MUST be `0`.

### 3.3 Outbox message-ID derivation, wire envelope, and duplicate identity

- **JetStream message ID:** Every Outbox Entry derives `Nats-Msg-Id` using the unchanged P03-08A §8 preimage:
  ```text
  SHA-256(
    ASCII "threadline.outbox.msg-id/v1\0"
    || U32BE(len(tenant_id))   || utf8(tenant_id)
    || U32BE(len(event_id))    || utf8(event_id)
    || U32BE(len(destination)) || utf8(destination)
    || U64BE(replay_generation)
  )
  ```
- **Wire envelope:** Worker wraps the immutable `domain.domain_events` row into `threadline.outbox.v1.DomainEventEnvelope` (`envelope_version = 1`, exact 8 fields, `payload` byte-exact, positive `outbox_entry_id`) bounded to `<= 327,680` wire bytes including NATS headers.
- **Atomic insert and duplicate identity:** Core inserts the Domain Event and its initial `pending` Outbox Entry for `domain-events` in the same PostgreSQL transaction as the domain mutation and Audit Event. `(tenant_id, event_id)` is the immutable Domain Event identity (`(tenant_id, event_id, destination)` for the Outbox Entry). Repeating an insert with the exact same `eventType`, `schemaVersion`, `aggregateKind`, `aggregateId`, `destination`, `occurredAt`, and byte-exact `payload` yields the existing committed identity (`already-present`); reusing `(tenant_id, event_id)` with ANY changed immutable fact fails closed with `idempotency-conflict` and aborts the transaction. Cross-tenant records are isolated by Tenant-composite keys and never alias.

## 4. Verification and fixture evidence

Declarative fixtures under `test/fixtures/proto/task-control-audit-outbox/` pin synthetic, secret-free positive and negative vectors:

- [manifest.json](../../test/fixtures/proto/task-control-audit-outbox/manifest.json) — SHA-256 integrity hashes, classification `synthetic-no-secrets`, and closed registry declarations.
- [descriptors.json](../../test/fixtures/proto/task-control-audit-outbox/descriptors.json) — all 8 Audit action descriptors and all 12 Domain Event descriptors.
- [audit-vectors.json](../../test/fixtures/proto/task-control-audit-outbox/audit-vectors.json) — valid Task/Run/Approval audit chain covering all 8 actions plus separately durable denied/failed-attempt records, duplicate-identity cases, and negative mutations.
- [domain-event-vectors.json](../../test/fixtures/proto/task-control-audit-outbox/domain-event-vectors.json) — golden C2 binary payloads, `DomainEventEnvelope` wire frames verified with `buf convert --type threadline.outbox.v1.DomainEventEnvelope`, `threadline.outbox.msg-id/v1\0` digests for all 12 event types, duplicate-identity cases, and negative mutations (including `0x01` `message.committed` payload-kind collision and oversized payloads).

Run the registered verifier and mutation suite:

```sh
node proto/tools/verify-task-control-audit-outbox.mjs
node --test proto/tools/task-control-audit-outbox/verify.test.mjs
node proto/tools/verify-contracts.mjs
node scripts/proto.mjs check
```

Existing P03-07A (`verify-audit-retention-contracts.mjs`), P03-08A/wire (`verify-domain-event-contract.mjs`), and Core Go store tests remain untouched and green. Passing these descriptor checks resolves GAP G3 only; Core storage/handler implementation (`#363`–`#366`) and production admission remain separately gated.
