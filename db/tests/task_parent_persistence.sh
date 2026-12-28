#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
TASK_PARENT_UP="$DB_DIR/migrations/000013_task_parent.up.sql"
TASK_PARENT_DOWN="$DB_DIR/migrations/000013_task_parent.down.sql"

. "$TESTS_DIR/postgres_harness.sh"

test -f "$TASK_PARENT_UP" || postgres_test_fail "missing 000013 up migration"
test -f "$TASK_PARENT_DOWN" || postgres_test_fail "missing 000013 down migration"
if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$TASK_PARENT_DOWN"; then
  postgres_test_fail "000013 down must not use CASCADE"
fi

postgres_test_start task_parent

for mig in \
  000001_core_foundation.up.sql \
  000002_organization.up.sql \
  000003_member.up.sql \
  000004_space.up.sql \
  000005_channel_dm.up.sql \
  000011_channel_event.up.sql; do
  psql_test --file="$DB_DIR/migrations/$mig"
done

psql_test --command="
  CREATE TABLE domain.task_parent_down_sentinel (marker text PRIMARY KEY);
  INSERT INTO domain.task_parent_down_sentinel (marker) VALUES ('owned-by-test-synthetic');
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version) VALUES
    ('t-alpha-syn', 'Alpha Syn', 1, 'pol-v1'),
    ('t-beta-syn', 'Beta Syn', 1, 'pol-v1'),
    ('t-frozen-syn', 'Frozen Syn', 2, 'pol-v1');
  INSERT INTO domain.members (tenant_id, actor_type, actor_id, display_name, role, state) VALUES
    ('t-alpha-syn', 1, 'h-owner-syn', 'Owner Syn', 4, 2),
    ('t-alpha-syn', 1, 'h-approver-syn', 'Approver Syn', 4, 2),
    ('t-alpha-syn', 1, 'h-inactive-syn', 'Inactive Syn', 4, 3),
    ('t-alpha-syn', 2, 'a-worker-syn', 'Agent Syn', 4, 2),
    ('t-alpha-syn', 2, 'a-worker2-syn', 'Agent2 Syn', 4, 2),
    ('t-alpha-syn', 3, 's-svc-syn', 'Svc Syn', 4, 2),
    ('t-beta-syn', 1, 'h-owner-syn', 'Beta Owner Syn', 4, 2),
    ('t-beta-syn', 2, 'a-worker-syn', 'Beta Agent Syn', 4, 2),
    ('t-frozen-syn', 1, 'h-frozen-syn', 'Frozen Human Syn', 4, 2);
  INSERT INTO domain.spaces (tenant_id, space_id, display_name, discoverable) VALUES
    ('t-alpha-syn', 'sp-a-syn', 'Space A', true),
    ('t-beta-syn', 'sp-b-syn', 'Space B', true),
    ('t-frozen-syn', 'sp-f-syn', 'Space F', false);
  INSERT INTO domain.channels (tenant_id, channel_id, space_id, name, visibility, state, e2ee_group_id) VALUES
    ('t-alpha-syn', 'ch-active-syn', 'sp-a-syn', 'Active', 1, 1, 'grp-a1-syn'),
    ('t-alpha-syn', 'ch-other-syn', 'sp-a-syn', 'Other', 1, 1, 'grp-a2-syn'),
    ('t-alpha-syn', 'ch-arch-syn', 'sp-a-syn', 'Archived', 1, 2, 'grp-a3-syn'),
    ('t-beta-syn', 'ch-active-syn', 'sp-b-syn', 'Beta Active', 1, 1, 'grp-b1-syn'),
    ('t-frozen-syn', 'ch-frozen-syn', 'sp-f-syn', 'Frozen Ch', 1, 1, 'grp-f1-syn');
  INSERT INTO domain.direct_messages (tenant_id, dm_id, e2ee_group_id) VALUES ('t-alpha-syn', 'dm-a-syn', 'grp-dm-syn');
  INSERT INTO domain.direct_message_participants (tenant_id, dm_id, actor_type, actor_id) VALUES ('t-alpha-syn', 'dm-a-syn', 1, 'h-owner-syn');
  UPDATE domain.direct_messages SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND dm_id = 'dm-a-syn';
  INSERT INTO domain.channel_events (tenant_id, event_id, channel_id, dm_id, channel_seq, sender_actor_type, sender_actor_id, sender_device_id, idempotency_key, category, envelope, content_hash) VALUES
    ('t-alpha-syn', 'ev-a1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-1', 'ik-1', 1, E'\\\\x01', decode(repeat('ab', 32), 'hex')),
    ('t-alpha-syn', 'ev-other-syn', 'ch-other-syn', NULL, 1, 1, 'h-owner-syn', 'dev-1', 'ik-2', 1, E'\\\\x02', decode(repeat('cd', 32), 'hex')),
    ('t-alpha-syn', 'ev-dm-syn', NULL, 'dm-a-syn', 1, 1, 'h-owner-syn', 'dev-1', 'ik-3', 1, E'\\\\x03', decode(repeat('ef', 32), 'hex')),
    ('t-beta-syn', 'ev-b1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-b1', 'ik-b1', 1, E'\\\\x04', decode(repeat('12', 32), 'hex'));
"

psql_test --file="$TASK_PARENT_UP"

# Positive dev-authored Task + sealed participants + manifest v1.
psql_test --command="
  BEGIN;
  INSERT INTO domain.tasks (
    tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
    state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version,
    dev_title_opaque_payload, dev_goal_opaque_payload
  ) VALUES (
    't-alpha-syn', 'task-shared-syn', 'ch-active-syn', 'thr-shared-syn', 1, 'h-owner-syn',
    1, 2, 'rt-1-syn', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x7469746c65', E'\\\\x676f616c'
  );
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
    ('t-alpha-syn', 'task-shared-syn', 1, 'h-owner-syn', 1),
    ('t-alpha-syn', 'task-shared-syn', 2, 'a-worker-syn', 2),
    ('t-alpha-syn', 'task-shared-syn', 1, 'h-approver-syn', 4);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
  INSERT INTO domain.task_context_manifests (
    tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id,
    created_by_actor_type, created_by_actor_id, policy_version
  ) VALUES (
    't-alpha-syn', 'cm-shared-syn', 1, 'task-shared-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v1'
  );
  COMMIT;
"

# Positive encrypted-only Task with identical IDs in tenant beta (tenant isolation).
psql_test --command="
  BEGIN;
  INSERT INTO domain.tasks (
    tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id,
    state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version,
    title_ciphertext, title_e2ee_group_id, title_epoch, title_crypto_profile, title_envelope_version,
    goal_ciphertext, goal_e2ee_group_id, goal_epoch, goal_crypto_profile, goal_envelope_version
  ) VALUES (
    't-beta-syn', 'task-shared-syn', 'ch-active-syn', 'thr-shared-syn', 1, 'h-owner-syn',
    1, 3, 'rt-b1-syn', 1, 'tl-mls-1', 1,
    E'\\\\xaa', 'grp-b1-syn', 1, 'tl-mls-1', 1, E'\\\\xbb', 'grp-b1-syn', 1, 'tl-mls-1', 1
  );
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
    ('t-beta-syn', 'task-shared-syn', 1, 'h-owner-syn', 1),
    ('t-beta-syn', 'task-shared-syn', 2, 'a-worker-syn', 2);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-beta-syn' AND task_id = 'task-shared-syn';
  INSERT INTO domain.task_context_manifests (
    tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id,
    created_by_actor_type, created_by_actor_id, policy_version
  ) VALUES (
    't-beta-syn', 'cm-shared-syn', 1, 'task-shared-syn', 'ev-b1-syn', 1, 'h-owner-syn', 'pol-v1'
  );
  COMMIT;
"

# Creation & authored-field negative guards.
expect_sql_failure_matching "archived channel rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-alpha-syn', 't-arch', 'ch-arch-syn', 'thr-arch', 1, 'h-owner-syn', 1, 2, 'rt-1', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x61', E'\\\\x62');
" 'active Channel'

expect_sql_failure_matching "frozen org rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-frozen-syn', 't-frz', 'ch-frozen-syn', 'thr-frz', 1, 'h-frozen-syn', 1, 2, 'rt-1', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x61', E'\\\\x62');
" 'active Organization'

expect_sql_failure_matching "inactive creator rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-alpha-syn', 't-inact', 'ch-active-syn', 'thr-inact', 1, 'h-inactive-syn', 1, 2, 'rt-1', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x61', E'\\\\x62');
" 'active Human Member'

expect_sql_failure_matching "dual authored rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch, title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id, goal_epoch, goal_crypto_profile, goal_envelope_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-alpha-syn', 't-dual', 'ch-active-syn', 'thr-dual', 1, 'h-owner-syn', 1, 2, 'rt-1', 1, 'tl-mls-1', 1, E'\\\\xaa', 'g', 1, 'tl-mls-1', 1, E'\\\\xbb', 'g', 1, 'tl-mls-1', 1, E'\\\\x61', E'\\\\x62');
" 'tasks_authored_mode_exclusive'

expect_sql_failure_matching "dev profile spoof in encrypted mode rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, title_ciphertext, title_e2ee_group_id, title_epoch, title_crypto_profile, title_envelope_version, goal_ciphertext, goal_e2ee_group_id, goal_epoch, goal_crypto_profile, goal_envelope_version)
  VALUES ('t-alpha-syn', 't-spoof', 'ch-active-syn', 'thr-spoof', 1, 'h-owner-syn', 1, 2, 'rt-1', 1, 'tl-slice-a-dev-authored', 1, E'\\\\xaa', 'g', 1, 'tl-slice-a-dev-authored', 1, E'\\\\xbb', 'g', 1, 'tl-slice-a-dev-authored', 1);
" 'tasks_authored_mode_exclusive'

expect_sql_failure_matching "non-OPEN initial state rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-alpha-syn', 't-state', 'ch-active-syn', 'thr-state', 1, 'h-owner-syn', 2, 2, 'rt-1', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x61', E'\\\\x62');
" 'OPEN state'

expect_sql_failure_matching "unsealed commit rejected" "
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
  VALUES ('t-alpha-syn', 't-unsealed', 'ch-active-syn', 'thr-unsealed', 1, 'h-owner-syn', 1, 2, 'rt-1', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x61', E'\\\\x62');
" 'must be sealed before commit'

# Participant, manifest, and lifecycle negative guards.
expect_sql_failure_matching "post-seal participant append rejected" "
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role)
  VALUES ('t-alpha-syn', 'task-shared-syn', 2, 'a-worker2-syn', 2);
" 'unsealed Task'

expect_sql_failure_matching "participant mutation rejected" "
  UPDATE domain.task_participants SET role = 3 WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn' AND actor_id = 'h-approver-syn';
" 'append-only'

expect_sql_failure_matching "manifest wrong-channel trigger rejected" "
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
  VALUES ('t-alpha-syn', 'cm-shared-syn', 2, 'task-shared-syn', 'ev-other-syn', 1, 'h-owner-syn', 'pol-v2');
" 'Task Channel'

expect_sql_failure_matching "manifest DM trigger rejected" "
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
  VALUES ('t-alpha-syn', 'cm-shared-syn', 2, 'task-shared-syn', 'ev-dm-syn', 1, 'h-owner-syn', 'pol-v2');
" 'Task Channel'

expect_sql_failure_matching "manifest version gap rejected" "
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
  VALUES ('t-alpha-syn', 'cm-shared-syn', 3, 'task-shared-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v3');
" 'monotonically'

expect_sql_failure_matching "manifest update rejected" "
  UPDATE domain.task_context_manifests SET policy_version = 'pol-v9' WHERE tenant_id = 't-alpha-syn' AND context_manifest_id = 'cm-shared-syn';
" 'immutable'

expect_sql_failure_matching "task authored mutation rejected" "
  UPDATE domain.tasks SET dev_title_opaque_payload = E'\\\\x66' WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
" 'immutable'

expect_sql_failure_matching "task reopen participants rejected" "
  UPDATE domain.tasks SET participants_sealed = FALSE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
" 'cannot be reopened'

expect_sql_failure_matching "task delete rejected" "
  DELETE FROM domain.tasks WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
" 'cannot be deleted'

# State transitions + terminal lock.
psql_test --command="
  UPDATE domain.tasks SET state = 2 WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
  UPDATE domain.tasks SET state = 5, completed_at = CURRENT_TIMESTAMP WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
"
expect_sql_failure_matching "terminal task cannot reopen" "
  UPDATE domain.tasks SET state = 2, completed_at = NULL WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-shared-syn';
" 'Terminal Task state cannot transition'

# Down migration ownership & clean re-apply.
psql_test --file="$TASK_PARENT_DOWN"
sentinel_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM domain.task_parent_down_sentinel WHERE marker = 'owned-by-test-synthetic';")
test "$sentinel_count" = "1" || postgres_test_fail "000013 down removed unrelated sentinel"
owned_count=$(psql_test --tuples-only --no-align --command="
  SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN ('tasks', 'task_context_manifests', 'task_participants'))
       + (SELECT count(*) FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE nspname = 'domain' AND proname IN (
            'enforce_task_creation', 'enforce_task_lifecycle', 'require_task_participants_sealed',
            'enforce_task_context_manifest_creation', 'enforce_task_context_manifest_immutability',
            'enforce_task_participants_append_only'
          ));
")
test "$owned_count" = "0" || postgres_test_fail "000013 down left owned objects behind: $owned_count"

psql_test --file="$TASK_PARENT_UP"
table_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN ('tasks', 'task_context_manifests', 'task_participants');")
test "$table_count" = "3" || postgres_test_fail "000013 up after down did not restore all three tables"

postgres_test_finish "task parent persistence passed"
