-- name: CreateRunApproval :one
INSERT INTO domain.run_approvals (
  tenant_id,
  approval_id,
  task_id,
  run_id,
  target_runtime_id,
  target_device_id,
  owner_generation,
  run_fence,
  requested_action,
  action_id,
  action_version,
  adapter_id,
  adapter_version,
  action_operation,
  argument_encoding,
  binding_profile,
  action_commitment,
  requested_capabilities,
  scope_channel_ids,
  scope_dm_ids,
  scope_event_ids,
  scope_thread_ids,
  scope_file_ids,
  scope_workspace_binding_ids,
  scope_workspace_path_prefixes,
  scope_tool_ids,
  authored_profile_mode,
  authored_profile_id,
  authored_format_version,
  justification_ciphertext,
  justification_e2ee_group_id,
  justification_epoch,
  justification_crypto_profile,
  justification_envelope_version,
  dev_justification_opaque_payload,
  state,
  scope,
  policy_version,
  expires_at
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(approval_id),
  sqlc.arg(task_id),
  sqlc.arg(run_id),
  sqlc.arg(target_runtime_id),
  sqlc.arg(target_device_id),
  sqlc.arg(owner_generation),
  sqlc.arg(run_fence),
  sqlc.arg(requested_action),
  sqlc.arg(action_id),
  sqlc.arg(action_version),
  sqlc.arg(adapter_id),
  sqlc.arg(adapter_version),
  sqlc.arg(action_operation),
  sqlc.arg(argument_encoding),
  sqlc.arg(binding_profile),
  sqlc.arg(action_commitment),
  sqlc.arg(requested_capabilities),
  sqlc.arg(scope_channel_ids),
  sqlc.arg(scope_dm_ids),
  sqlc.arg(scope_event_ids),
  sqlc.arg(scope_thread_ids),
  sqlc.arg(scope_file_ids),
  sqlc.arg(scope_workspace_binding_ids),
  sqlc.arg(scope_workspace_path_prefixes),
  sqlc.arg(scope_tool_ids),
  sqlc.arg(authored_profile_mode),
  sqlc.arg(authored_profile_id),
  sqlc.arg(authored_format_version),
  sqlc.narg(justification_ciphertext),
  sqlc.narg(justification_e2ee_group_id),
  sqlc.narg(justification_epoch),
  sqlc.narg(justification_crypto_profile),
  sqlc.narg(justification_envelope_version),
  sqlc.narg(dev_justification_opaque_payload),
  1,
  1,
  sqlc.arg(policy_version),
  sqlc.arg(expires_at)
)
RETURNING
  tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
  owner_generation, run_fence, requested_action, action_id, action_version,
  adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
  requested_capabilities, scope_channel_ids, scope_dm_ids, scope_event_ids,
  scope_thread_ids, scope_file_ids, scope_workspace_binding_ids,
  scope_workspace_path_prefixes, scope_tool_ids, authored_profile_mode,
  authored_profile_id, authored_format_version, justification_ciphertext,
  justification_e2ee_group_id, justification_epoch, justification_crypto_profile,
  justification_envelope_version, dev_justification_opaque_payload,
  decision_note_ciphertext, decision_note_e2ee_group_id, decision_note_epoch,
  decision_note_crypto_profile, decision_note_envelope_version,
  dev_decision_note_opaque_payload, state, scope, policy_version,
  eligible_approvers_sealed, decided_by_actor_type, decided_by_actor_id,
  decision_revision, issued_capability_grant_id, consumption_id, action_reconciled,
  requested_at, expires_at, decided_at, consumed_at, revoked_at;

-- name: AddRunApprovalEligibleApprover :one
INSERT INTO domain.run_approval_eligible_approvers (
  tenant_id,
  run_id,
  approval_id,
  actor_type,
  actor_id
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(run_id),
  sqlc.arg(approval_id),
  1,
  sqlc.arg(actor_id)
)
RETURNING tenant_id, run_id, approval_id, actor_type, actor_id, snapshotted_at;

-- name: FinalizeRunApprovalEligibleApprovers :one
UPDATE domain.run_approvals
SET eligible_approvers_sealed = TRUE
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND NOT eligible_approvers_sealed
RETURNING
  tenant_id, approval_id, task_id, run_id, state, scope, policy_version,
  eligible_approvers_sealed, requested_at, expires_at;

-- name: ListRunApprovalEligibleApprovers :many
SELECT tenant_id, run_id, approval_id, actor_type, actor_id, snapshotted_at
FROM domain.run_approval_eligible_approvers
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
ORDER BY actor_id ASC;

-- name: GetRunApproval :one
SELECT
  tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
  owner_generation, run_fence, requested_action, action_id, action_version,
  adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
  requested_capabilities, scope_channel_ids, scope_dm_ids, scope_event_ids,
  scope_thread_ids, scope_file_ids, scope_workspace_binding_ids,
  scope_workspace_path_prefixes, scope_tool_ids, authored_profile_mode,
  authored_profile_id, authored_format_version, justification_ciphertext,
  justification_e2ee_group_id, justification_epoch, justification_crypto_profile,
  justification_envelope_version, dev_justification_opaque_payload,
  decision_note_ciphertext, decision_note_e2ee_group_id, decision_note_epoch,
  decision_note_crypto_profile, decision_note_envelope_version,
  dev_decision_note_opaque_payload, state, scope, policy_version,
  eligible_approvers_sealed, decided_by_actor_type, decided_by_actor_id,
  decision_revision, issued_capability_grant_id, consumption_id, action_reconciled,
  requested_at, expires_at, decided_at, consumed_at, revoked_at
FROM domain.run_approvals
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id);

-- name: LockRunApprovalForAdmission :one
SELECT
  tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
  owner_generation, run_fence, requested_action, action_id, action_version,
  adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
  action_commitment, requested_capabilities, scope_channel_ids, scope_dm_ids,
  scope_event_ids, scope_thread_ids, scope_file_ids, scope_workspace_binding_ids,
  scope_workspace_path_prefixes, scope_tool_ids, state, scope, policy_version,
  eligible_approvers_sealed, decided_by_actor_type, decided_by_actor_id,
  decision_revision, issued_capability_grant_id, consumption_id, action_reconciled,
  requested_at, expires_at, decided_at, consumed_at, revoked_at
FROM domain.run_approvals
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
FOR UPDATE;

-- name: GetRunApprovalC2Summary :one
SELECT
  tenant_id, approval_id, task_id, run_id, state, scope,
  action_id, action_version, adapter_id, adapter_version,
  action_operation, argument_encoding, binding_profile,
  decision_revision, consumption_id, issued_capability_grant_id,
  policy_version, action_reconciled, expires_at, consumed_at, revoked_at
FROM domain.run_approvals
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id);

-- name: ListTaskRunApprovals :many
SELECT
  tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
  owner_generation, run_fence, requested_action, action_id, action_version,
  adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
  requested_capabilities, scope_channel_ids, scope_dm_ids, scope_event_ids,
  scope_thread_ids, scope_file_ids, scope_workspace_binding_ids,
  scope_workspace_path_prefixes, scope_tool_ids, authored_profile_mode,
  authored_profile_id, authored_format_version, justification_ciphertext,
  justification_e2ee_group_id, justification_epoch, justification_crypto_profile,
  justification_envelope_version, dev_justification_opaque_payload,
  decision_note_ciphertext, decision_note_e2ee_group_id, decision_note_epoch,
  decision_note_crypto_profile, decision_note_envelope_version,
  dev_decision_note_opaque_payload, state, scope, policy_version,
  eligible_approvers_sealed, decided_by_actor_type, decided_by_actor_id,
  decision_revision, issued_capability_grant_id, consumption_id, action_reconciled,
  requested_at, expires_at, decided_at, consumed_at, revoked_at
FROM domain.run_approvals
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
ORDER BY requested_at ASC, approval_id ASC
LIMIT sqlc.arg(page_limit)
OFFSET sqlc.arg(page_offset);

-- name: DecideRunApproval :one
UPDATE domain.run_approvals
SET
  state = sqlc.arg(state),
  decided_by_actor_type = 1,
  decided_by_actor_id = sqlc.arg(decided_by_actor_id)::text,
  decision_revision = 1,
  issued_capability_grant_id = sqlc.narg(issued_capability_grant_id),
  decision_note_ciphertext = sqlc.narg(decision_note_ciphertext),
  decision_note_e2ee_group_id = sqlc.narg(decision_note_e2ee_group_id),
  decision_note_epoch = sqlc.narg(decision_note_epoch),
  decision_note_crypto_profile = sqlc.narg(decision_note_crypto_profile),
  decision_note_envelope_version = sqlc.narg(decision_note_envelope_version),
  dev_decision_note_opaque_payload = sqlc.narg(dev_decision_note_opaque_payload),
  decided_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND action_id = sqlc.arg(expected_action_id)
  AND action_version = sqlc.arg(expected_action_version)
  AND state = 1
  AND eligible_approvers_sealed
  AND sqlc.arg(state)::smallint IN (2, 3)
RETURNING
  tenant_id, approval_id, task_id, run_id, state, scope,
  decided_by_actor_type, decided_by_actor_id, decision_revision,
  issued_capability_grant_id, decided_at, expires_at;

-- name: ExpirePendingRunApproval :one
UPDATE domain.run_approvals
SET
  state = 4,
  decision_revision = 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND state = 1
  AND eligible_approvers_sealed
RETURNING
  tenant_id, approval_id, task_id, run_id, state, decision_revision, expires_at;

-- name: ConsumeRunApprovalOnce :one
UPDATE domain.run_approvals
SET
  consumption_id = sqlc.arg(consumption_id)::text,
  consumed_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND run_id = sqlc.arg(run_id)
  AND state = 2
  AND decision_revision = sqlc.arg(expected_decision_revision)::bigint
  AND consumption_id IS NULL
  AND action_commitment = sqlc.arg(expected_action_commitment)::bytea
RETURNING
  tenant_id, approval_id, task_id, run_id, action_id, action_version,
  decision_revision, consumption_id, consumed_at;

-- name: ReconcileConsumedRunApproval :one
UPDATE domain.run_approvals
SET action_reconciled = TRUE
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND consumption_id IS NOT NULL
  AND NOT action_reconciled
RETURNING
  tenant_id, approval_id, run_id, consumption_id, action_reconciled;

-- name: RevokeApprovedRunApproval :one
UPDATE domain.run_approvals
SET
  state = 5,
  decision_revision = decision_revision + 1,
  revoked_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND approval_id = sqlc.arg(approval_id)
  AND state = 2
  AND (
    sqlc.narg(expected_decision_revision)::bigint IS NULL
    OR decision_revision = sqlc.narg(expected_decision_revision)::bigint
  )
RETURNING
  tenant_id, approval_id, task_id, run_id, state, decision_revision,
  issued_capability_grant_id, consumption_id, revoked_at;

-- name: CreateRunCapabilityGrant :one
INSERT INTO domain.run_capability_grants (
  tenant_id,
  capability_grant_id,
  task_id,
  run_id,
  source_approval_id,
  grantee_actor_type,
  grantee_actor_id,
  initiator_actor_type,
  initiator_actor_id,
  capabilities,
  scope_channel_ids,
  scope_dm_ids,
  scope_event_ids,
  scope_thread_ids,
  scope_file_ids,
  scope_workspace_binding_ids,
  scope_workspace_path_prefixes,
  scope_tool_ids,
  state,
  issued_at,
  expires_at,
  nonce,
  policy_version,
  signature,
  execution_device_id,
  signature_profile,
  signing_key_id,
  signed_projection_version
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(capability_grant_id),
  sqlc.arg(task_id),
  sqlc.arg(run_id),
  sqlc.narg(source_approval_id),
  2,
  sqlc.arg(grantee_actor_id),
  1,
  sqlc.arg(initiator_actor_id),
  sqlc.arg(capabilities),
  sqlc.arg(scope_channel_ids),
  sqlc.arg(scope_dm_ids),
  sqlc.arg(scope_event_ids),
  sqlc.arg(scope_thread_ids),
  sqlc.arg(scope_file_ids),
  sqlc.arg(scope_workspace_binding_ids),
  sqlc.arg(scope_workspace_path_prefixes),
  sqlc.arg(scope_tool_ids),
  1,
  sqlc.arg(issued_at),
  sqlc.arg(expires_at),
  sqlc.arg(nonce),
  sqlc.arg(policy_version),
  sqlc.arg(signature),
  sqlc.arg(execution_device_id),
  1,
  sqlc.arg(signing_key_id),
  1
)
RETURNING
  tenant_id, capability_grant_id, task_id, run_id, source_approval_id,
  grantee_actor_type, grantee_actor_id, initiator_actor_type, initiator_actor_id,
  capabilities, scope_channel_ids, scope_dm_ids, scope_event_ids, scope_thread_ids,
  scope_file_ids, scope_workspace_binding_ids, scope_workspace_path_prefixes,
  scope_tool_ids, state, issued_at, expires_at, revoked_at, nonce, policy_version,
  signature, execution_device_id, signature_profile, signing_key_id,
  signed_projection_version;

-- name: GetRunCapabilityGrant :one
SELECT
  tenant_id, capability_grant_id, task_id, run_id, source_approval_id,
  grantee_actor_type, grantee_actor_id, initiator_actor_type, initiator_actor_id,
  capabilities, scope_channel_ids, scope_dm_ids, scope_event_ids, scope_thread_ids,
  scope_file_ids, scope_workspace_binding_ids, scope_workspace_path_prefixes,
  scope_tool_ids, state, issued_at, expires_at, revoked_at, nonce, policy_version,
  signature, execution_device_id, signature_profile, signing_key_id,
  signed_projection_version
FROM domain.run_capability_grants
WHERE tenant_id = sqlc.arg(tenant_id)
  AND capability_grant_id = sqlc.arg(capability_grant_id);

-- name: GetRunCapabilityGrantC2Summary :one
SELECT
  tenant_id, capability_grant_id, task_id, run_id, source_approval_id,
  state, policy_version, issued_at, expires_at, revoked_at
FROM domain.run_capability_grants
WHERE tenant_id = sqlc.arg(tenant_id)
  AND capability_grant_id = sqlc.arg(capability_grant_id);

-- name: UpdateRunCapabilityGrantState :one
UPDATE domain.run_capability_grants
SET
  state = sqlc.arg(state),
  revoked_at = CASE WHEN sqlc.arg(state)::smallint = 3 THEN CURRENT_TIMESTAMP ELSE NULL END
WHERE tenant_id = sqlc.arg(tenant_id)
  AND capability_grant_id = sqlc.arg(capability_grant_id)
  AND state = 1
  AND sqlc.arg(state)::smallint IN (2, 3)
RETURNING
  tenant_id, capability_grant_id, task_id, run_id, source_approval_id,
  state, policy_version, issued_at, expires_at, revoked_at;

-- name: CreateTaskCommandReceipt :one
INSERT INTO domain.task_command_receipts (
  tenant_id,
  receipt_id,
  namespace_kind,
  actor_type,
  actor_id,
  device_id,
  runtime_id,
  runtime_generation,
  run_owner_generation,
  rpc_method,
  operation_id,
  request_commitment,
  receipt_state,
  task_id,
  context_manifest_id,
  context_manifest_version,
  run_id,
  approval_id,
  issued_capability_grant_id,
  cancellation_intent_id,
  decision_revision,
  result_revision
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(receipt_id),
  sqlc.arg(namespace_kind),
  1,
  sqlc.arg(actor_id),
  sqlc.arg(device_id),
  sqlc.narg(runtime_id),
  sqlc.narg(runtime_generation),
  sqlc.narg(run_owner_generation),
  sqlc.arg(rpc_method),
  sqlc.arg(operation_id),
  sqlc.arg(request_commitment),
  1,
  sqlc.narg(task_id),
  sqlc.narg(context_manifest_id),
  sqlc.narg(context_manifest_version),
  sqlc.narg(run_id),
  sqlc.narg(approval_id),
  sqlc.narg(issued_capability_grant_id),
  sqlc.narg(cancellation_intent_id),
  sqlc.narg(decision_revision),
  sqlc.narg(result_revision)
)
RETURNING
  tenant_id, receipt_id, namespace_kind, actor_type, actor_id, device_id,
  runtime_id, runtime_generation, run_owner_generation, rpc_method, operation_id,
  request_commitment, receipt_state, task_id, context_manifest_id,
  context_manifest_version, run_id, approval_id, issued_capability_grant_id,
  cancellation_intent_id, decision_revision, result_revision, committed_at, expired_at;

-- name: GetHumanTaskCommandReceipt :one
SELECT
  tenant_id, receipt_id, namespace_kind, actor_type, actor_id, device_id,
  rpc_method, operation_id, request_commitment, receipt_state, task_id,
  context_manifest_id, context_manifest_version, run_id, approval_id,
  issued_capability_grant_id, cancellation_intent_id, decision_revision,
  result_revision, committed_at, expired_at
FROM domain.task_command_receipts
WHERE tenant_id = sqlc.arg(tenant_id)
  AND namespace_kind = 1
  AND actor_type = 1
  AND actor_id = sqlc.arg(actor_id)
  AND device_id = sqlc.arg(device_id)
  AND rpc_method = sqlc.arg(rpc_method)
  AND operation_id = sqlc.arg(operation_id);

-- name: GetRuntimeTaskCommandReceipt :one
SELECT
  tenant_id, receipt_id, namespace_kind, actor_type, actor_id, device_id,
  runtime_id, runtime_generation, run_owner_generation, rpc_method, operation_id,
  request_commitment, receipt_state, task_id, run_id, approval_id,
  cancellation_intent_id, result_revision, committed_at, expired_at
FROM domain.task_command_receipts
WHERE tenant_id = sqlc.arg(tenant_id)
  AND namespace_kind = 2
  AND actor_type = 1
  AND actor_id = sqlc.arg(actor_id)
  AND device_id = sqlc.arg(device_id)
  AND runtime_id = sqlc.arg(runtime_id)::text
  AND runtime_generation = sqlc.arg(runtime_generation)::bigint
  AND run_id = sqlc.arg(run_id)::text
  AND run_owner_generation = sqlc.arg(run_owner_generation)::bigint
  AND rpc_method = sqlc.arg(rpc_method)
  AND operation_id = sqlc.arg(operation_id);

-- name: TombstoneTaskCommandReceipt :one
UPDATE domain.task_command_receipts
SET
  receipt_state = 2,
  expired_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND receipt_id = sqlc.arg(receipt_id)
  AND receipt_state = 1
RETURNING
  tenant_id, receipt_id, namespace_kind, operation_id, receipt_state, expired_at;

-- name: CreateRunProducerReceipt :one
INSERT INTO domain.run_producer_receipts (
  tenant_id,
  runtime_id,
  runtime_generation,
  run_id,
  owner_generation,
  producer_id,
  producer_position,
  producer_event_id,
  event_type,
  subject_id,
  payload_commitment,
  run_event_id,
  canonical_sequence,
  receipt_state
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(runtime_id),
  sqlc.arg(runtime_generation),
  sqlc.arg(run_id),
  sqlc.arg(owner_generation),
  sqlc.arg(producer_id),
  sqlc.arg(producer_position),
  sqlc.arg(producer_event_id),
  1,
  sqlc.narg(subject_id),
  sqlc.arg(payload_commitment),
  sqlc.arg(run_event_id),
  sqlc.arg(canonical_sequence),
  1
)
RETURNING
  tenant_id, runtime_id, runtime_generation, run_id, owner_generation,
  producer_id, producer_position, producer_event_id, event_type, subject_id,
  payload_commitment, run_event_id, canonical_sequence, receipt_state,
  committed_at, expired_at;

-- name: GetRunProducerReceipt :one
SELECT
  tenant_id, runtime_id, runtime_generation, run_id, owner_generation,
  producer_id, producer_position, producer_event_id, event_type, subject_id,
  payload_commitment, run_event_id, canonical_sequence, receipt_state,
  committed_at, expired_at
FROM domain.run_producer_receipts
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND run_id = sqlc.arg(run_id)
  AND owner_generation = sqlc.arg(owner_generation)
  AND producer_id = sqlc.arg(producer_id)
  AND producer_position = sqlc.arg(producer_position);

-- name: TombstoneRunProducerReceipt :one
UPDATE domain.run_producer_receipts
SET
  receipt_state = 2,
  expired_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND run_id = sqlc.arg(run_id)
  AND owner_generation = sqlc.arg(owner_generation)
  AND producer_id = sqlc.arg(producer_id)
  AND producer_position = sqlc.arg(producer_position)
  AND receipt_state = 1
RETURNING
  tenant_id, runtime_id, runtime_generation, run_id, owner_generation,
  producer_id, producer_position, receipt_state, expired_at;
