-- name: CreateRuntimeAuthorityReceipt :one
INSERT INTO domain.runtime_authority_receipts (
  tenant_id, receipt_id, namespace_kind, operator_actor_type, operator_actor_id, reconciliation_assignment_id,
  device_id, runtime_id, runtime_generation, task_id, run_id, owner_generation, worker_incarnation_id,
  rpc_method, operation_id, request_commitment, admission_id, dispatch_id, execution_lease_id, approval_id,
  decision_revision, action_id, action_version, consumption_id, cleanup_evidence_id, committed_terminal_state,
  cancellation_intent_id, cancellation_disposition, safety_barrier_id, safety_barrier_state,
  result_control_revision, receipt_state
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(receipt_id), sqlc.arg(namespace_kind), sqlc.narg(operator_actor_type),
  sqlc.narg(operator_actor_id), sqlc.narg(reconciliation_assignment_id), sqlc.arg(device_id),
  sqlc.arg(runtime_id), sqlc.arg(runtime_generation), sqlc.arg(task_id), sqlc.arg(run_id),
  sqlc.arg(owner_generation), sqlc.narg(worker_incarnation_id), sqlc.arg(rpc_method), sqlc.arg(operation_id),
  sqlc.arg(request_commitment), sqlc.narg(admission_id), sqlc.narg(dispatch_id), sqlc.narg(execution_lease_id),
  sqlc.narg(approval_id), sqlc.narg(decision_revision), sqlc.narg(action_id), sqlc.narg(action_version),
  sqlc.narg(consumption_id), sqlc.narg(cleanup_evidence_id), sqlc.narg(committed_terminal_state),
  sqlc.narg(cancellation_intent_id), sqlc.narg(cancellation_disposition), sqlc.narg(safety_barrier_id),
  sqlc.narg(safety_barrier_state), sqlc.arg(result_control_revision), 1
)
RETURNING *;

-- name: GetRuntimeAdmissionAuthorityReceipt :one
SELECT tenant_id, receipt_id, namespace_kind, operator_actor_type, operator_actor_id, reconciliation_assignment_id,
  device_id, runtime_id, runtime_generation, task_id, run_id, owner_generation, worker_incarnation_id,
  rpc_method, operation_id, request_commitment, admission_id, dispatch_id, execution_lease_id, approval_id,
  decision_revision, action_id, action_version, consumption_id, result_control_revision, receipt_state,
  committed_at, expired_at
FROM domain.runtime_authority_receipts
WHERE tenant_id = sqlc.arg(tenant_id) AND namespace_kind = 1 AND operator_actor_type = 1
  AND operator_actor_id = sqlc.arg(operator_actor_id)::text AND device_id = sqlc.arg(device_id)
  AND runtime_id = sqlc.arg(runtime_id) AND runtime_generation = sqlc.arg(runtime_generation)
  AND run_id = sqlc.arg(run_id) AND owner_generation = sqlc.arg(owner_generation)
  AND rpc_method = sqlc.arg(rpc_method) AND operation_id = sqlc.arg(operation_id);

-- name: GetCleanupAuthorityReceipt :one
SELECT tenant_id, receipt_id, namespace_kind, operator_actor_type, operator_actor_id, reconciliation_assignment_id,
  device_id, runtime_id, runtime_generation, task_id, run_id, owner_generation, worker_incarnation_id,
  rpc_method, operation_id, request_commitment, cleanup_evidence_id, committed_terminal_state,
  cancellation_intent_id, cancellation_disposition, safety_barrier_id, safety_barrier_state,
  result_control_revision, receipt_state, committed_at, expired_at
FROM domain.runtime_authority_receipts
WHERE tenant_id = sqlc.arg(tenant_id) AND namespace_kind = 2
  AND reconciliation_assignment_id = sqlc.arg(reconciliation_assignment_id)::text AND device_id = sqlc.arg(device_id)
  AND runtime_id = sqlc.arg(runtime_id) AND runtime_generation = sqlc.arg(runtime_generation)
  AND run_id = sqlc.arg(run_id) AND owner_generation = sqlc.arg(owner_generation)
  AND worker_incarnation_id = sqlc.arg(worker_incarnation_id)::text AND rpc_method = sqlc.arg(rpc_method)
  AND operation_id = sqlc.arg(operation_id);

-- name: GetRuntimeAuthorityReceiptByID :one
SELECT * FROM domain.runtime_authority_receipts
WHERE tenant_id = sqlc.arg(tenant_id) AND receipt_id = sqlc.arg(receipt_id);

-- name: TombstoneRuntimeAuthorityReceipt :one
UPDATE domain.runtime_authority_receipts SET receipt_state = 2, expired_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id) AND receipt_id = sqlc.arg(receipt_id) AND receipt_state = 1
RETURNING tenant_id, receipt_id, namespace_kind, rpc_method, operation_id, receipt_state, expired_at;
