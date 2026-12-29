-- name: AppendRuntimeControlEnvelope :one
INSERT INTO domain.runtime_control_envelopes (
  tenant_id, runtime_id, runtime_generation, sequence, delivery_id,
  control_profile, task_id, run_id, agent_actor_type, agent_actor_id,
  device_id, owner_generation, run_fence, control_revision, kind, encoded_size_bytes,
  dispatch_id, dispatch_manifest_id, dispatch_manifest_version, dispatch_expires_at,
  approval_id, approval_state, action_id, action_version, decision_revision,
  consumption_id, approval_expires_at,
  invalidation_reason, invalidation_subject_id, invalidation_policy_version,
  cancellation_intent_id, intent_version, cancel_cause, cancel_source_approval_id, cancel_requested_at,
  terminal_state, terminal_failure_reason, terminal_cancellation_intent_id,
  terminal_cancellation_disposition, terminal_safety_barrier_id, terminal_finished_at
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(runtime_id), sqlc.arg(runtime_generation),
  sqlc.arg(sequence), sqlc.arg(delivery_id), 'runtime-control/1',
  sqlc.arg(task_id), sqlc.arg(run_id), 2, sqlc.arg(agent_actor_id),
  sqlc.arg(device_id), sqlc.arg(owner_generation), sqlc.arg(run_fence),
  sqlc.arg(control_revision), sqlc.arg(kind), sqlc.arg(encoded_size_bytes),
  sqlc.narg(dispatch_id), sqlc.narg(dispatch_manifest_id),
  sqlc.narg(dispatch_manifest_version), sqlc.narg(dispatch_expires_at),
  sqlc.narg(approval_id), sqlc.narg(approval_state), sqlc.narg(action_id),
  sqlc.narg(action_version), sqlc.narg(decision_revision),
  sqlc.narg(consumption_id), sqlc.narg(approval_expires_at),
  sqlc.narg(invalidation_reason), sqlc.narg(invalidation_subject_id),
  sqlc.narg(invalidation_policy_version),
  sqlc.narg(cancellation_intent_id), sqlc.narg(intent_version),
  sqlc.narg(cancel_cause), sqlc.narg(cancel_source_approval_id), sqlc.narg(cancel_requested_at),
  sqlc.narg(terminal_state), sqlc.narg(terminal_failure_reason),
  sqlc.narg(terminal_cancellation_intent_id), sqlc.narg(terminal_cancellation_disposition),
  sqlc.narg(terminal_safety_barrier_id), sqlc.narg(terminal_finished_at)
)
RETURNING
  tenant_id, runtime_id, runtime_generation, sequence, delivery_id,
  control_profile, task_id, run_id, agent_actor_type, agent_actor_id,
  device_id, owner_generation, run_fence, control_revision, kind,
  encoded_size_bytes, dispatch_id, dispatch_manifest_id,
  dispatch_manifest_version, dispatch_expires_at, approval_id, approval_state,
  action_id, action_version, decision_revision, consumption_id,
  approval_expires_at, invalidation_reason, invalidation_subject_id,
  invalidation_policy_version, cancellation_intent_id, intent_version,
  cancel_cause, cancel_source_approval_id, cancel_requested_at, terminal_state,
  terminal_failure_reason, terminal_cancellation_intent_id,
  terminal_cancellation_disposition, terminal_safety_barrier_id,
  terminal_finished_at, committed_at;

-- name: ListRuntimeControlEnvelopesAfterSequence :many
SELECT
  tenant_id, runtime_id, runtime_generation, sequence, delivery_id,
  control_profile, task_id, run_id, agent_actor_type, agent_actor_id,
  device_id, owner_generation, run_fence, control_revision, kind,
  encoded_size_bytes, dispatch_id, dispatch_manifest_id,
  dispatch_manifest_version, dispatch_expires_at, approval_id, approval_state,
  action_id, action_version, decision_revision, consumption_id,
  approval_expires_at, invalidation_reason, invalidation_subject_id,
  invalidation_policy_version, cancellation_intent_id, intent_version,
  cancel_cause, cancel_source_approval_id, cancel_requested_at, terminal_state,
  terminal_failure_reason, terminal_cancellation_intent_id,
  terminal_cancellation_disposition, terminal_safety_barrier_id,
  terminal_finished_at, committed_at
FROM domain.runtime_control_envelopes
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND sequence > sqlc.arg(after_sequence)
ORDER BY sequence ASC
LIMIT sqlc.arg(batch_limit);

-- name: PurgeCheckpointedRuntimeControlPrefix :one
SELECT domain.purge_checkpointed_runtime_control_prefix(
  sqlc.arg(tenant_id)::text,
  sqlc.arg(runtime_id)::text,
  sqlc.arg(runtime_generation)::bigint,
  sqlc.arg(new_retained_floor_sequence)::bigint
)::bigint AS purged_count;

-- name: CreateRuntimeControlAckReceipt :one
INSERT INTO domain.runtime_control_ack_receipts (
  tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id,
  device_id, runtime_id, runtime_generation, rpc_method, operation_id,
  connection_epoch, acknowledged_delivery_id, acknowledged_sequence,
  handling_outcome, committed_checkpoint_sequence, request_commitment, receipt_state
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(ack_receipt_id), 1, sqlc.arg(operator_actor_id),
  sqlc.arg(device_id), sqlc.arg(runtime_id), sqlc.arg(runtime_generation),
  'threadline.runtime.v1.RuntimeGatewayService/AcknowledgeControl', sqlc.arg(operation_id),
  sqlc.arg(connection_epoch), sqlc.arg(acknowledged_delivery_id),
  sqlc.arg(acknowledged_sequence), sqlc.arg(handling_outcome),
  sqlc.arg(acknowledged_sequence), sqlc.arg(request_commitment), 1
)
RETURNING
  tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id,
  device_id, runtime_id, runtime_generation, rpc_method, operation_id,
  connection_epoch, acknowledged_delivery_id, acknowledged_sequence,
  handling_outcome, committed_checkpoint_sequence, request_commitment,
  receipt_state, acknowledged_at, expired_at;

-- name: GetRuntimeControlAckReceipt :one
SELECT
  tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id,
  device_id, runtime_id, runtime_generation, rpc_method, operation_id,
  connection_epoch, acknowledged_delivery_id, acknowledged_sequence,
  handling_outcome, committed_checkpoint_sequence, request_commitment,
  receipt_state, acknowledged_at, expired_at
FROM domain.runtime_control_ack_receipts
WHERE tenant_id = sqlc.arg(tenant_id)
  AND operator_actor_type = 1
  AND operator_actor_id = sqlc.arg(operator_actor_id)
  AND device_id = sqlc.arg(device_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AcknowledgeControl'
  AND operation_id = sqlc.arg(operation_id);

-- name: TombstoneRuntimeControlAckReceipt :one
UPDATE domain.runtime_control_ack_receipts
SET receipt_state = 2, expired_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND ack_receipt_id = sqlc.arg(ack_receipt_id)
  AND receipt_state = 1
RETURNING
  tenant_id, ack_receipt_id, operation_id, receipt_state, expired_at;
