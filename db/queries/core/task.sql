-- name: CreateTask :one
INSERT INTO domain.tasks (
  tenant_id,
  task_id,
  channel_id,
  task_thread_id,
  created_by_actor_type,
  created_by_actor_id,
  state,
  priority,
  target_runtime_id,
  authored_profile_mode,
  authored_profile_id,
  authored_format_version,
  title_ciphertext,
  title_e2ee_group_id,
  title_epoch,
  title_crypto_profile,
  title_envelope_version,
  goal_ciphertext,
  goal_e2ee_group_id,
  goal_epoch,
  goal_crypto_profile,
  goal_envelope_version,
  dev_title_opaque_payload,
  dev_goal_opaque_payload,
  due_at
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(task_id),
  sqlc.arg(channel_id),
  sqlc.arg(task_thread_id),
  sqlc.arg(created_by_actor_type),
  sqlc.arg(created_by_actor_id),
  1,
  sqlc.arg(priority),
  sqlc.arg(target_runtime_id),
  sqlc.arg(authored_profile_mode),
  sqlc.arg(authored_profile_id),
  sqlc.arg(authored_format_version),
  sqlc.narg(title_ciphertext),
  sqlc.narg(title_e2ee_group_id),
  sqlc.narg(title_epoch),
  sqlc.narg(title_crypto_profile),
  sqlc.narg(title_envelope_version),
  sqlc.narg(goal_ciphertext),
  sqlc.narg(goal_e2ee_group_id),
  sqlc.narg(goal_epoch),
  sqlc.narg(goal_crypto_profile),
  sqlc.narg(goal_envelope_version),
  sqlc.narg(dev_title_opaque_payload),
  sqlc.narg(dev_goal_opaque_payload),
  sqlc.narg(due_at)
)
RETURNING
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at;

-- name: FinalizeTaskParticipants :one
UPDATE domain.tasks
SET participants_sealed = TRUE
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
  AND NOT participants_sealed
RETURNING
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at;

-- name: GetTask :one
SELECT
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at
FROM domain.tasks
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id);

-- name: LockTaskForUpdate :one
SELECT
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at
FROM domain.tasks
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
FOR UPDATE;

-- name: LockTaskForShare :one
SELECT
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at
FROM domain.tasks
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
FOR SHARE;

-- name: GetTaskAuthoredProfile :one
SELECT
  tenant_id, task_id, authored_profile_mode, authored_profile_id, authored_format_version
FROM domain.tasks
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id);

-- name: UpdateTaskState :one
UPDATE domain.tasks
SET
  state = sqlc.arg(state),
  completed_at = CASE WHEN sqlc.arg(state)::smallint = 5 THEN CURRENT_TIMESTAMP ELSE NULL END
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
  AND participants_sealed
RETURNING
  tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
  state, priority, target_runtime_id, authored_profile_mode, authored_profile_id,
  authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch,
  title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id,
  goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload,
  dev_goal_opaque_payload, participants_sealed, created_at, due_at, completed_at;

-- name: AddTaskParticipant :one
INSERT INTO domain.task_participants (
  tenant_id,
  task_id,
  actor_type,
  actor_id,
  role
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(task_id),
  sqlc.arg(actor_type),
  sqlc.arg(actor_id),
  sqlc.arg(role)
)
RETURNING tenant_id, task_id, actor_type, actor_id, role, added_at;

-- name: ListTaskParticipants :many
SELECT tenant_id, task_id, actor_type, actor_id, role, added_at
FROM domain.task_participants
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
ORDER BY actor_type ASC, actor_id ASC;

-- name: CreateTaskContextManifest :one
INSERT INTO domain.task_context_manifests (
  tenant_id,
  context_manifest_id,
  manifest_version,
  task_id,
  trigger_event_id,
  created_by_actor_type,
  created_by_actor_id,
  policy_version
) VALUES (
  sqlc.arg(tenant_id),
  sqlc.arg(context_manifest_id),
  sqlc.arg(manifest_version),
  sqlc.arg(task_id),
  sqlc.arg(trigger_event_id),
  sqlc.arg(created_by_actor_type),
  sqlc.arg(created_by_actor_id),
  sqlc.arg(policy_version)
)
RETURNING
  tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id,
  created_by_actor_type, created_by_actor_id, policy_version, created_at;

-- name: GetTaskContextManifest :one
SELECT
  tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id,
  created_by_actor_type, created_by_actor_id, policy_version, created_at
FROM domain.task_context_manifests
WHERE tenant_id = sqlc.arg(tenant_id)
  AND context_manifest_id = sqlc.arg(context_manifest_id)
  AND manifest_version = sqlc.arg(manifest_version);

-- name: GetLatestTaskContextManifest :one
SELECT
  tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id,
  created_by_actor_type, created_by_actor_id, policy_version, created_at
FROM domain.task_context_manifests
WHERE tenant_id = sqlc.arg(tenant_id)
  AND task_id = sqlc.arg(task_id)
ORDER BY manifest_version DESC
LIMIT 1;
