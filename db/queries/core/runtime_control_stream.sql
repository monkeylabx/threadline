-- name: CreateRuntimeControlStream :one
INSERT INTO domain.runtime_control_streams (
  tenant_id, runtime_id, runtime_generation, operator_actor_type,
  operator_actor_id, device_id, credential_id, credential_version, consumer_mode
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(runtime_id), sqlc.arg(runtime_generation), 1,
  sqlc.arg(operator_actor_id), sqlc.arg(device_id), sqlc.arg(credential_id),
  sqlc.arg(credential_version), sqlc.arg(consumer_mode)
)
RETURNING
  tenant_id, runtime_id, runtime_generation, operator_actor_type,
  operator_actor_id, device_id, credential_id, credential_version,
  consumer_mode, connection_epoch, retained_floor_sequence, head_sequence,
  checkpoint_sequence, active_run_reservations, reserved_control_slots,
  state, created_at, updated_at, revoked_at, retired_at;

-- name: GetRuntimeControlStream :one
SELECT
  tenant_id, runtime_id, runtime_generation, operator_actor_type,
  operator_actor_id, device_id, credential_id, credential_version,
  consumer_mode, connection_epoch, retained_floor_sequence, head_sequence,
  checkpoint_sequence, active_run_reservations, reserved_control_slots,
  state, created_at, updated_at, revoked_at, retired_at
FROM domain.runtime_control_streams
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation);

-- name: LockRuntimeControlStreamForUpdate :one
SELECT
  tenant_id, runtime_id, runtime_generation, operator_actor_type,
  operator_actor_id, device_id, credential_id, credential_version,
  consumer_mode, connection_epoch, retained_floor_sequence, head_sequence,
  checkpoint_sequence, active_run_reservations, reserved_control_slots,
  state, created_at, updated_at, revoked_at, retired_at
FROM domain.runtime_control_streams
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
FOR UPDATE;

-- name: OpenRuntimeControlStreamEpoch :one
UPDATE domain.runtime_control_streams
SET consumer_mode = 1, connection_epoch = connection_epoch + 1
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND device_id = sqlc.arg(device_id)
  AND state = 1
  AND consumer_mode IN (0, 1)
RETURNING
  tenant_id, runtime_id, runtime_generation, operator_actor_type,
  operator_actor_id, device_id, credential_id, credential_version,
  consumer_mode, connection_epoch, retained_floor_sequence, head_sequence,
  checkpoint_sequence, active_run_reservations, reserved_control_slots,
  state, created_at, updated_at, revoked_at, retired_at;

-- name: BindLegacyReceiveDispatchConsumer :one
UPDATE domain.runtime_control_streams
SET consumer_mode = 2
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND device_id = sqlc.arg(device_id)
  AND state = 1
  AND consumer_mode IN (0, 2)
RETURNING
  tenant_id, runtime_id, runtime_generation, device_id,
  consumer_mode, connection_epoch, state, updated_at;

-- name: RotateRuntimeControlStreamCredential :one
UPDATE domain.runtime_control_streams
SET
  credential_id = sqlc.arg(credential_id),
  credential_version = sqlc.arg(credential_version),
  connection_epoch = CASE WHEN connection_epoch > 0 THEN connection_epoch + 1 ELSE 0 END
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND state = 1
RETURNING
  tenant_id, runtime_id, runtime_generation, credential_id,
  credential_version, connection_epoch, state, updated_at;

-- name: UpdateRuntimeControlStreamState :one
UPDATE domain.runtime_control_streams
SET state = sqlc.arg(state)
WHERE tenant_id = sqlc.arg(tenant_id)
  AND runtime_id = sqlc.arg(runtime_id)
  AND runtime_generation = sqlc.arg(runtime_generation)
  AND sqlc.arg(state)::smallint IN (2, 3)
RETURNING
  tenant_id, runtime_id, runtime_generation, state,
  active_run_reservations, reserved_control_slots, revoked_at, retired_at;

-- name: CreateRuntimeControlRunReservation :one
INSERT INTO domain.runtime_control_run_reservations (
  tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation, device_id
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(reservation_id), sqlc.arg(task_id),
  sqlc.arg(run_id), sqlc.arg(runtime_id), sqlc.arg(runtime_generation), sqlc.arg(device_id)
)
RETURNING
  tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation,
  device_id, reserved_slots, general_slot_limit, stop_reserve_slots,
  dispatch_issuances, prepared_actions, general_slots_used, stop_slots_used,
  invalidation_notified, terminal_control_sequence, state, reserved_at, released_at;

-- name: GetRuntimeControlRunReservation :one
SELECT
  tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation,
  device_id, reserved_slots, general_slot_limit, stop_reserve_slots,
  dispatch_issuances, prepared_actions, general_slots_used, stop_slots_used,
  invalidation_notified, terminal_control_sequence, state, reserved_at, released_at
FROM domain.runtime_control_run_reservations
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id);

-- name: ReleaseRuntimeControlRunReservation :one
WITH prelock AS MATERIALIZED (
  SELECT domain.lock_for_reservation_release(
    sqlc.arg(tenant_id)::text,
    sqlc.arg(runtime_id)::text,
    sqlc.arg(runtime_generation)::bigint,
    sqlc.arg(run_id)::text
  ) AS locked
)
UPDATE domain.runtime_control_run_reservations AS r
SET state = 2
FROM prelock
WHERE prelock.locked
  AND r.tenant_id = sqlc.arg(tenant_id)
  AND r.runtime_id = sqlc.arg(runtime_id)
  AND r.runtime_generation = sqlc.arg(runtime_generation)
  AND r.run_id = sqlc.arg(run_id)
  AND r.state = 1
RETURNING
  r.tenant_id, r.reservation_id, r.task_id, r.run_id, r.runtime_id,
  r.runtime_generation, r.general_slots_used, r.stop_slots_used,
  r.terminal_control_sequence, r.state, r.released_at;

-- name: CreateRuntimeRunDispatch :one
INSERT INTO domain.runtime_run_dispatches (
  tenant_id, dispatch_id, task_id, run_id, runtime_id, runtime_generation,
  device_id, dispatch_number, owner_generation, run_fence, control_revision,
  context_manifest_id, context_manifest_version, expires_at
) VALUES (
  sqlc.arg(tenant_id), sqlc.arg(dispatch_id), sqlc.arg(task_id), sqlc.arg(run_id),
  sqlc.arg(runtime_id), sqlc.arg(runtime_generation), sqlc.arg(device_id),
  sqlc.arg(dispatch_number), sqlc.arg(owner_generation), sqlc.arg(run_fence),
  sqlc.arg(control_revision), sqlc.arg(context_manifest_id),
  sqlc.arg(context_manifest_version), sqlc.arg(expires_at)
)
RETURNING
  tenant_id, dispatch_id, task_id, run_id, runtime_id, runtime_generation,
  device_id, dispatch_number, owner_generation, run_fence, control_revision,
  context_manifest_id, context_manifest_version, state,
  admitted_worker_incarnation_id, issued_at, expires_at, resolved_at;

-- name: GetRuntimeRunDispatch :one
SELECT
  tenant_id, dispatch_id, task_id, run_id, runtime_id, runtime_generation,
  device_id, dispatch_number, owner_generation, run_fence, control_revision,
  context_manifest_id, context_manifest_version, state,
  admitted_worker_incarnation_id, issued_at, expires_at, resolved_at
FROM domain.runtime_run_dispatches
WHERE tenant_id = sqlc.arg(tenant_id)
  AND dispatch_id = sqlc.arg(dispatch_id);

-- name: ResolveRuntimeRunDispatch :one
UPDATE domain.runtime_run_dispatches
SET state = sqlc.arg(state), admitted_worker_incarnation_id = sqlc.narg(admitted_worker_incarnation_id)
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND dispatch_id = sqlc.arg(dispatch_id)
  AND state = 1
  AND sqlc.arg(state)::smallint IN (2, 3, 4)
RETURNING
  tenant_id, dispatch_id, task_id, run_id, dispatch_number, state,
  admitted_worker_incarnation_id, issued_at, expires_at, resolved_at;

-- name: InvalidateIssuedRuntimeRunDispatches :execrows
UPDATE domain.runtime_run_dispatches
SET state = 4
WHERE tenant_id = sqlc.arg(tenant_id)
  AND run_id = sqlc.arg(run_id)
  AND state = 1;
