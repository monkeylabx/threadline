-- name: CreateTaskRun :one
INSERT INTO domain.task_runs (
  tenant_id,
  run_id,
  task_id,
  attempt,
  state,
  control_revision,
  agent_actor_type,
  agent_actor_id,
  target_runtime_id,
  target_runtime_generation,
  execution_device_id,
  owner_generation,
  run_fence,
  ever_admitted,
  capability_grant_id,
  context_manifest_id,
  context_manifest_version,
  pinned_route_id,
  pinned_route_revision,
  policy_version
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(run_id),
  sqlc.arg(task_id),
  sqlc.arg(attempt),
  1,
  1,
  2,
  sqlc.arg(agent_actor_id),
  sqlc.arg(target_runtime_id),
  sqlc.arg(target_runtime_generation),
  sqlc.arg(execution_device_id),
  1,
  sqlc.arg(run_fence),
  FALSE,
  sqlc.narg(capability_grant_id),
  sqlc.arg(context_manifest_id),
  sqlc.arg(context_manifest_version),
  sqlc.arg(pinned_route_id),
  sqlc.arg(pinned_route_revision),
  sqlc.arg(policy_version)
)
RETURNING
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at;

-- name: GetTaskRun :one
SELECT
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at
FROM domain.task_runs
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id);

-- name: LockTaskRunForUpdate :one
SELECT
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at
FROM domain.task_runs
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
FOR UPDATE;

-- name: LockTaskRunForShare :one
SELECT
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at
FROM domain.task_runs
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
FOR SHARE;

-- name: ListTaskRuns :many
SELECT
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at
FROM domain.task_runs
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
ORDER BY attempt ASC
LIMIT sqlc.arg(page_limit)
OFFSET sqlc.arg(page_offset);

-- name: AdmitTaskRun :one
UPDATE domain.task_runs
SET
  ever_admitted = TRUE,
  admitted_at = CURRENT_TIMESTAMP,
  state = 2,
  started_at = CURRENT_TIMESTAMP,
  capability_grant_id = COALESCE(sqlc.narg(capability_grant_id), capability_grant_id),
  control_revision = control_revision + 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND state = 1
  AND NOT ever_admitted
  AND owner_generation = sqlc.arg(expected_owner_generation)
  AND run_fence = sqlc.arg(expected_run_fence)
  AND control_revision = sqlc.arg(expected_control_revision)
RETURNING
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at;

-- name: UpdateTaskRunLiveState :one
UPDATE domain.task_runs
SET
  state = sqlc.arg(state),
  failure_reason = CASE WHEN sqlc.arg(state)::smallint = 4 THEN sqlc.narg(failure_reason) ELSE NULL END,
  control_revision = control_revision + 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND state IN (1, 2, 3, 4)
RETURNING
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at;

-- name: CompleteTaskRunTerminal :one
UPDATE domain.task_runs
SET
  state = sqlc.arg(state),
  failure_reason = sqlc.narg(failure_reason),
  usage_input_tokens = sqlc.narg(usage_input_tokens),
  usage_output_tokens = sqlc.narg(usage_output_tokens),
  usage_cost_minor_units = sqlc.narg(usage_cost_minor_units),
  usage_currency_code = sqlc.narg(usage_currency_code),
  usage_model_id = sqlc.narg(usage_model_id),
  usage_model_version = sqlc.narg(usage_model_version),
  usage_wall_clock_millis = sqlc.narg(usage_wall_clock_millis),
  finished_at = CURRENT_TIMESTAMP,
  control_revision = control_revision + 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND state IN (1, 2, 3, 4)
  AND sqlc.arg(state)::smallint IN (5, 6, 7)
RETURNING
  tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type,
  agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id,
  owner_generation, run_fence, ever_admitted, capability_grant_id, context_manifest_id,
  context_manifest_version, pinned_route_id, pinned_route_revision, policy_version,
  failure_reason, usage_input_tokens, usage_output_tokens, usage_cost_minor_units,
  usage_currency_code, usage_model_id, usage_model_version, usage_wall_clock_millis,
  last_event_sequence, created_at, admitted_at, started_at, finished_at;

-- name: AdvanceTaskRunControlRevision :one
UPDATE domain.task_runs
SET control_revision = control_revision + 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
RETURNING control_revision;

-- name: CreateRunExecutionLease :one
INSERT INTO domain.run_execution_leases (
  tenant_id,
  lease_id,
  run_id,
  runtime_id,
  runtime_generation,
  device_id,
  agent_actor_type,
  agent_actor_id,
  owner_generation,
  run_fence,
  state,
  expires_at
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(lease_id),
  sqlc.arg(run_id),
  sqlc.arg(runtime_id),
  sqlc.arg(runtime_generation),
  sqlc.arg(device_id),
  2,
  sqlc.arg(agent_actor_id),
  sqlc.arg(owner_generation),
  sqlc.arg(run_fence),
  1,
  sqlc.arg(expires_at)
)
RETURNING
  tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id,
  agent_actor_type, agent_actor_id, owner_generation, run_fence, state,
  issued_at, expires_at, ended_at;

-- name: GetRunExecutionLease :one
SELECT
  tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id,
  agent_actor_type, agent_actor_id, owner_generation, run_fence, state,
  issued_at, expires_at, ended_at
FROM domain.run_execution_leases
WHERE tenant_id = sqlc.arg(tenant_id)
  AND lease_id = sqlc.arg(lease_id);

-- name: GetActiveRunExecutionLease :one
SELECT
  tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id,
  agent_actor_type, agent_actor_id, owner_generation, run_fence, state,
  issued_at, expires_at, ended_at
FROM domain.run_execution_leases
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND state = 1;

-- name: EndRunExecutionLease :one
UPDATE domain.run_execution_leases
SET
  state = sqlc.arg(state),
  ended_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND lease_id = sqlc.arg(lease_id)
  AND state = 1
  AND sqlc.arg(state)::smallint IN (2, 3)
RETURNING
  tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id,
  agent_actor_type, agent_actor_id, owner_generation, run_fence, state,
  issued_at, expires_at, ended_at;

-- name: CreateRunCancellationIntent :one
INSERT INTO domain.run_cancellation_intents (
  tenant_id,
  cancellation_intent_id,
  run_id,
  cause,
  intent_version,
  disposition,
  requested_by_actor_type,
  requested_by_actor_id,
  source_approval_id,
  confirmed_at
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(cancellation_intent_id),
  sqlc.arg(run_id),
  sqlc.arg(cause),
  1,
  sqlc.arg(disposition),
  1,
  sqlc.arg(requested_by_actor_id),
  sqlc.narg(source_approval_id),
  CASE WHEN sqlc.arg(disposition)::smallint = 3 THEN CURRENT_TIMESTAMP ELSE NULL END
)
RETURNING
  tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition,
  requested_by_actor_type, requested_by_actor_id, source_approval_id,
  requested_at, confirmed_at;

-- name: GetRunCancellationIntent :one
SELECT
  tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition,
  requested_by_actor_type, requested_by_actor_id, source_approval_id,
  requested_at, confirmed_at
FROM domain.run_cancellation_intents
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id);

-- name: UpdateRunCancellationDisposition :one
UPDATE domain.run_cancellation_intents
SET
  disposition = sqlc.arg(disposition),
  intent_version = intent_version + 1,
  confirmed_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND cancellation_intent_id = sqlc.arg(cancellation_intent_id)
  AND disposition = 1
  AND sqlc.arg(disposition)::smallint IN (2, 4)
RETURNING
  tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition,
  requested_by_actor_type, requested_by_actor_id, source_approval_id,
  requested_at, confirmed_at;

-- name: CreateRunSafetyBarrier :one
INSERT INTO domain.run_safety_barriers (
  tenant_id,
  safety_barrier_id,
  task_id,
  run_id,
  owner_generation,
  reason,
  state,
  barrier_version,
  source_cancellation_intent_id,
  source_approval_id,
  triggering_evidence_id
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(safety_barrier_id),
  sqlc.arg(task_id),
  sqlc.arg(run_id),
  sqlc.arg(owner_generation),
  sqlc.arg(reason),
  1,
  1,
  sqlc.narg(source_cancellation_intent_id),
  sqlc.narg(source_approval_id),
  sqlc.arg(triggering_evidence_id)
)
RETURNING
  tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason,
  state, barrier_version, source_cancellation_intent_id, source_approval_id,
  triggering_evidence_id, clearance_reconciliation_id, recorded_at, cleared_at;

-- name: GetRunSafetyBarrier :one
SELECT
  tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason,
  state, barrier_version, source_cancellation_intent_id, source_approval_id,
  triggering_evidence_id, clearance_reconciliation_id, recorded_at, cleared_at
FROM domain.run_safety_barriers
WHERE tenant_id = sqlc.arg(tenant_id)
  AND safety_barrier_id = sqlc.arg(safety_barrier_id);

-- name: GetActiveTaskSafetyBarrier :one
SELECT
  tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason,
  state, barrier_version, source_cancellation_intent_id, source_approval_id,
  triggering_evidence_id, clearance_reconciliation_id, recorded_at, cleared_at
FROM domain.run_safety_barriers
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
  AND state = 1;

-- name: ListTaskSafetyBarriers :many
SELECT
  tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason,
  state, barrier_version, source_cancellation_intent_id, source_approval_id,
  triggering_evidence_id, clearance_reconciliation_id, recorded_at, cleared_at
FROM domain.run_safety_barriers
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
ORDER BY recorded_at ASC, safety_barrier_id ASC;

-- name: ClearRunSafetyBarrier :one
UPDATE domain.run_safety_barriers
SET
  state = 2,
  barrier_version = barrier_version + 1,
  clearance_reconciliation_id = sqlc.arg(clearance_reconciliation_id)::text,
  cleared_at = CURRENT_TIMESTAMP
WHERE tenant_id = sqlc.arg(tenant_id)
  AND safety_barrier_id = sqlc.arg(safety_barrier_id)
  AND state = 1
RETURNING
  tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason,
  state, barrier_version, source_cancellation_intent_id, source_approval_id,
  triggering_evidence_id, clearance_reconciliation_id, recorded_at, cleared_at;

-- name: AppendRunEvent :one
INSERT INTO domain.run_events (
  tenant_id,
  run_id,
  sequence,
  run_event_id,
  event_type,
  subject_id,
  fencing_token,
  owner_generation
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(run_id),
  sqlc.arg(sequence),
  sqlc.arg(run_event_id),
  sqlc.arg(event_type),
  sqlc.narg(subject_id),
  sqlc.narg(fencing_token),
  sqlc.narg(owner_generation)
)
RETURNING
  tenant_id, run_id, sequence, run_event_id, event_type, subject_id,
  fencing_token, owner_generation, occurred_at;

-- name: ListRunEventsAfterSequence :many
SELECT
  tenant_id, run_id, sequence, run_event_id, event_type, subject_id,
  fencing_token, owner_generation, occurred_at
FROM domain.run_events
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND sequence > sqlc.arg(after_sequence)
ORDER BY sequence ASC
LIMIT sqlc.arg(batch_limit);
