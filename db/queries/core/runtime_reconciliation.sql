-- name: CreateRuntimeReconciliationAssignment :one
INSERT INTO domain.runtime_reconciliation_assignments (
  tenant_id, assignment_id, assignment_revision, task_id, run_id, operator_actor_type, operator_actor_id,
  runtime_id, runtime_generation, device_id, owner_generation, run_fence, worker_incarnation_id,
  credential_id, token_digest, target_cancellation_intent_id, target_safety_barrier_id, state, issued_at, expires_at
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(assignment_id), 1, sqlc.arg(task_id), sqlc.arg(run_id), 1, sqlc.arg(operator_actor_id),
  sqlc.arg(runtime_id), sqlc.arg(runtime_generation), sqlc.arg(device_id), sqlc.arg(owner_generation), sqlc.arg(run_fence),
  sqlc.arg(worker_incarnation_id), sqlc.arg(credential_id), sqlc.arg(token_digest),
  sqlc.narg(target_cancellation_intent_id), sqlc.narg(target_safety_barrier_id), 1, sqlc.arg(issued_at), sqlc.arg(expires_at)
)
RETURNING tenant_id, assignment_id, assignment_revision, task_id, run_id, runtime_id, runtime_generation,
  device_id, owner_generation, run_fence, worker_incarnation_id, target_cancellation_intent_id,
  target_safety_barrier_id, state, issued_at, expires_at, revoked_at;

-- name: RotateRuntimeReconciliationAssignment :one
UPDATE domain.runtime_reconciliation_assignments
SET assignment_revision = assignment_revision + 1, credential_id = sqlc.arg(credential_id),
  token_digest = sqlc.arg(token_digest),
  target_cancellation_intent_id = COALESCE(target_cancellation_intent_id, sqlc.narg(target_cancellation_intent_id)),
  target_safety_barrier_id = COALESCE(target_safety_barrier_id, sqlc.narg(target_safety_barrier_id)),
  state = 1, issued_at = sqlc.arg(issued_at), expires_at = sqlc.arg(expires_at), revoked_at = NULL
WHERE tenant_id = sqlc.arg(tenant_id) AND assignment_id = sqlc.arg(assignment_id)
  AND assignment_revision = sqlc.arg(expected_assignment_revision)
RETURNING tenant_id, assignment_id, assignment_revision, task_id, run_id, runtime_id, runtime_generation,
  device_id, owner_generation, run_fence, worker_incarnation_id, target_cancellation_intent_id,
  target_safety_barrier_id, state, issued_at, expires_at, revoked_at;

-- name: ExpireRuntimeReconciliationAssignment :one
UPDATE domain.runtime_reconciliation_assignments SET state = 2
WHERE tenant_id = sqlc.arg(tenant_id) AND assignment_id = sqlc.arg(assignment_id) AND state = 1
RETURNING tenant_id, assignment_id, assignment_revision, run_id, state, issued_at, expires_at;

-- name: RevokeRuntimeReconciliationAssignment :one
UPDATE domain.runtime_reconciliation_assignments SET state = 3, revoked_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id) AND assignment_id = sqlc.arg(assignment_id) AND state IN (1, 2)
RETURNING tenant_id, assignment_id, assignment_revision, run_id, state, revoked_at;

-- name: GetRuntimeReconciliationAssignmentRef :one
SELECT tenant_id, assignment_id, assignment_revision, task_id, run_id, runtime_id, runtime_generation,
  device_id, owner_generation, run_fence, worker_incarnation_id, target_cancellation_intent_id,
  target_safety_barrier_id, state, issued_at, expires_at, revoked_at
FROM domain.runtime_reconciliation_assignments
WHERE tenant_id = sqlc.arg(tenant_id) AND assignment_id = sqlc.arg(assignment_id);

-- name: GetRuntimeReconciliationAssignmentForAuth :one
SELECT * FROM domain.runtime_reconciliation_assignments
WHERE tenant_id = sqlc.arg(tenant_id) AND assignment_id = sqlc.arg(assignment_id);

-- name: GetRuntimeReconciliationAssignmentByDigest :one
SELECT * FROM domain.runtime_reconciliation_assignments
WHERE token_digest = sqlc.arg(token_digest);

-- name: CreateRunCleanupEvidence :one
INSERT INTO domain.run_cleanup_evidences (
  tenant_id, evidence_id, task_id, run_id, reconciliation_assignment_id, reconciliation_assignment_revision,
  cancellation_intent_id, safety_barrier_id, runtime_id, runtime_generation, device_id, owner_generation,
  run_fence, worker_incarnation_id, containment_profile_id, evidence_format_version, verdict, minimized_reason
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(evidence_id), sqlc.arg(task_id), sqlc.arg(run_id),
  sqlc.narg(reconciliation_assignment_id), sqlc.narg(reconciliation_assignment_revision),
  sqlc.narg(cancellation_intent_id), sqlc.narg(safety_barrier_id), sqlc.arg(runtime_id),
  sqlc.arg(runtime_generation), sqlc.arg(device_id), sqlc.arg(owner_generation), sqlc.arg(run_fence),
  sqlc.arg(worker_incarnation_id), sqlc.arg(containment_profile_id), sqlc.arg(evidence_format_version),
  sqlc.arg(verdict), sqlc.arg(minimized_reason)
)
RETURNING *;

-- name: GetRunCleanupEvidence :one
SELECT * FROM domain.run_cleanup_evidences
WHERE tenant_id = sqlc.arg(tenant_id) AND evidence_id = sqlc.arg(evidence_id);

-- name: ListRunCleanupEvidences :many
SELECT * FROM domain.run_cleanup_evidences
WHERE tenant_id = sqlc.arg(tenant_id) AND run_id = sqlc.arg(run_id)
ORDER BY recorded_at ASC, evidence_id ASC;

-- name: CreateRunSafetyBarrierResolution :one
INSERT INTO domain.run_safety_barrier_resolutions (
  tenant_id, resolution_id, task_id, run_id, safety_barrier_id, owner_generation, verifier_actor_type,
  verifier_actor_id, verification_source, cleanup_evidence_id, reconciled_approval_id, audit_event_id, minimized_rationale
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(resolution_id), sqlc.arg(task_id), sqlc.arg(run_id), sqlc.arg(safety_barrier_id),
  sqlc.arg(owner_generation), sqlc.arg(verifier_actor_type), sqlc.arg(verifier_actor_id), sqlc.arg(verification_source),
  sqlc.narg(cleanup_evidence_id), sqlc.narg(reconciled_approval_id), sqlc.arg(audit_event_id), sqlc.arg(minimized_rationale)
)
RETURNING *;

-- name: GetRunSafetyBarrierResolution :one
SELECT * FROM domain.run_safety_barrier_resolutions
WHERE tenant_id = sqlc.arg(tenant_id) AND resolution_id = sqlc.arg(resolution_id);

-- name: GetRunSafetyBarrierResolutionByBarrier :one
SELECT * FROM domain.run_safety_barrier_resolutions
WHERE tenant_id = sqlc.arg(tenant_id) AND safety_barrier_id = sqlc.arg(safety_barrier_id);
