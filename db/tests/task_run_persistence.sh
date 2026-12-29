#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
TASK_RUN_UP="$DB_DIR/migrations/000014_task_run_barrier.up.sql"
TASK_RUN_DOWN="$DB_DIR/migrations/000014_task_run_barrier.down.sql"

. "$TESTS_DIR/postgres_harness.sh"

test -f "$TASK_RUN_UP" || postgres_test_fail "missing 000014 up migration"
test -f "$TASK_RUN_DOWN" || postgres_test_fail "missing 000014 down migration"
if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$TASK_RUN_DOWN"; then
  postgres_test_fail "000014 down must not use CASCADE"
fi

postgres_test_start task_run

for mig in \
  000001_core_foundation.up.sql \
  000002_organization.up.sql \
  000003_member.up.sql \
  000004_space.up.sql \
  000005_channel_dm.up.sql \
  000011_channel_event.up.sql \
  000013_task_parent.up.sql; do
  psql_test --file="$DB_DIR/migrations/$mig"
done

psql_test --command="
  CREATE TABLE domain.task_run_down_sentinel (marker text PRIMARY KEY);
  INSERT INTO domain.task_run_down_sentinel (marker) VALUES ('owned-by-run-test-synthetic');
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version) VALUES
    ('t-alpha-syn', 'Alpha Syn', 1, 'pol-v1'),
    ('t-beta-syn', 'Beta Syn', 1, 'pol-v1');
  INSERT INTO domain.members (tenant_id, actor_type, actor_id, display_name, role, state) VALUES
    ('t-alpha-syn', 1, 'h-owner-syn', 'Owner Syn', 4, 2),
    ('t-alpha-syn', 2, 'a-worker-syn', 'Agent Syn', 4, 2),
    ('t-alpha-syn', 2, 'a-other-syn', 'Other Agent Syn', 4, 2),
    ('t-beta-syn', 1, 'h-owner-syn', 'Beta Owner Syn', 4, 2),
    ('t-beta-syn', 2, 'a-worker-syn', 'Beta Agent Syn', 4, 2);
  INSERT INTO domain.spaces (tenant_id, space_id, display_name, discoverable) VALUES
    ('t-alpha-syn', 'sp-a-syn', 'Space A', true),
    ('t-beta-syn', 'sp-b-syn', 'Space B', true);
  INSERT INTO domain.channels (tenant_id, channel_id, space_id, name, visibility, state, e2ee_group_id) VALUES
    ('t-alpha-syn', 'ch-active-syn', 'sp-a-syn', 'Active', 1, 1, 'grp-a1-syn'),
    ('t-beta-syn', 'ch-active-syn', 'sp-b-syn', 'Beta Active', 1, 1, 'grp-b1-syn');
  INSERT INTO domain.channel_events (tenant_id, event_id, channel_id, dm_id, channel_seq, sender_actor_type, sender_actor_id, sender_device_id, idempotency_key, category, envelope, content_hash) VALUES
    ('t-alpha-syn', 'ev-a1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-1', 'ik-1', 1, E'\\\\x01', decode(repeat('ab', 32), 'hex')),
    ('t-beta-syn', 'ev-b1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-b1', 'ik-b1', 1, E'\\\\x02', decode(repeat('cd', 32), 'hex'));
  BEGIN;
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
    VALUES ('t-alpha-syn', 'task-1-syn', 'ch-active-syn', 'thr-1-syn', 1, 'h-owner-syn', 1, 2, 'rt-1-syn', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x74', E'\\\\x67');
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
    ('t-alpha-syn', 'task-1-syn', 1, 'h-owner-syn', 1),
    ('t-alpha-syn', 'task-1-syn', 2, 'a-worker-syn', 2);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-1-syn';
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
    VALUES ('t-alpha-syn', 'cm-1-syn', 1, 'task-1-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v1');
  COMMIT;
  BEGIN;
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
    VALUES ('t-beta-syn', 'task-1-syn', 'ch-active-syn', 'thr-1-syn', 1, 'h-owner-syn', 1, 2, 'rt-b1-syn', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x74', E'\\\\x67');
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
    ('t-beta-syn', 'task-1-syn', 1, 'h-owner-syn', 1),
    ('t-beta-syn', 'task-1-syn', 2, 'a-worker-syn', 2);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-beta-syn' AND task_id = 'task-1-syn';
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
    VALUES ('t-beta-syn', 'cm-1-syn', 1, 'task-1-syn', 'ev-b1-syn', 1, 'h-owner-syn', 'pol-v1');
  COMMIT;
"

psql_test --file="$TASK_RUN_UP"

# Attempt 1: QUEUED -> Admit -> Lease -> RunEvents -> Fail with ACTIVE SafetyBarrier.
psql_test --command="
  INSERT INTO domain.task_runs (
    tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id,
    target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence,
    ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version
  ) VALUES (
    't-alpha-syn', 'run-1-syn', 'task-1-syn', 1, 1, 1, 2, 'a-worker-syn',
    'rt-1-syn', 1, 'dev-1-syn', 1, 1, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1'
  );
  INSERT INTO domain.run_events (tenant_id, run_id, sequence, run_event_id, event_type)
    VALUES ('t-alpha-syn', 'run-1-syn', 1, 'rev-1-syn', 13);
"

expect_sql_failure_matching "second live Run rejected" "
  INSERT INTO domain.task_runs (
    tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id,
    target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence,
    ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version
  ) VALUES (
    't-alpha-syn', 'run-dup-syn', 'task-1-syn', 2, 1, 1, 2, 'a-worker-syn',
    'rt-1-syn', 1, 'dev-1-syn', 1, 2, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1'
  );
" 'task_runs_one_live_per_task'

expect_sql_failure_matching "non-contiguous RunEvent sequence rejected" "
  INSERT INTO domain.run_events (tenant_id, run_id, sequence, run_event_id, event_type)
    VALUES ('t-alpha-syn', 'run-1-syn', 3, 'rev-gap-syn', 1);
" 'contiguously'

psql_test --command="
  UPDATE domain.task_runs SET ever_admitted = TRUE, state = 2, control_revision = 2
    WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  INSERT INTO domain.run_execution_leases (
    tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id,
    agent_actor_type, agent_actor_id, owner_generation, run_fence, state, expires_at
  ) VALUES (
    't-alpha-syn', 'lease-1-syn', 'run-1-syn', 'rt-1-syn', 1, 'dev-1-syn',
    2, 'a-worker-syn', 1, 1, 1, CURRENT_TIMESTAMP + INTERVAL '5 minutes'
  );
  INSERT INTO domain.run_events (tenant_id, run_id, sequence, run_event_id, event_type, fencing_token, owner_generation)
    VALUES ('t-alpha-syn', 'run-1-syn', 2, 'rev-2-syn', 1, 1, 1);
"

expect_sql_failure_matching "in-place lease renewal rejected" "
  UPDATE domain.run_execution_leases SET expires_at = expires_at + INTERVAL '5 minutes'
    WHERE tenant_id = 't-alpha-syn' AND lease_id = 'lease-1-syn';
" 'cannot be renewed in place'

expect_sql_failure_matching "never-admitted disposition rejected on admitted Run" "
  INSERT INTO domain.run_cancellation_intents (
    tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition,
    requested_by_actor_type, requested_by_actor_id
  ) VALUES ('t-alpha-syn', 'ci-bad-syn', 'run-1-syn', 1, 1, 3, 1, 'h-owner-syn');
" 'CONFIRMED_NEVER_ADMITTED'

psql_test --command="
  INSERT INTO domain.run_cancellation_intents (
    tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition,
    requested_by_actor_type, requested_by_actor_id
  ) VALUES ('t-alpha-syn', 'ci-1-syn', 'run-1-syn', 1, 1, 1, 1, 'h-owner-syn');
"

expect_sql_failure_matching "COMPLETED rejected when cancellation intent exists" "
  UPDATE domain.task_runs SET state = 5, control_revision = 3
    WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
" 'cancellation intent'

psql_test --command="
  UPDATE domain.run_execution_leases SET state = 3 WHERE tenant_id = 't-alpha-syn' AND lease_id = 'lease-1-syn';
  UPDATE domain.run_cancellation_intents SET disposition = 4, intent_version = 2
    WHERE tenant_id = 't-alpha-syn' AND cancellation_intent_id = 'ci-1-syn';
  UPDATE domain.task_runs SET state = 6, failure_reason = 'cleanup_failed', control_revision = 3
    WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  INSERT INTO domain.run_safety_barriers (
    tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason, state,
    barrier_version, source_cancellation_intent_id, triggering_evidence_id
  ) VALUES (
    't-alpha-syn', 'sb-1-syn', 'task-1-syn', 'run-1-syn', 1, 1, 1, 1, 'ci-1-syn', 'evid-1-syn'
  );
"

expect_sql_failure_matching "ACTIVE safety barrier blocks replacement Run creation" "
  INSERT INTO domain.task_runs (
    tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id,
    target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence,
    ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version
  ) VALUES (
    't-alpha-syn', 'run-2-syn', 'task-1-syn', 2, 1, 1, 2, 'a-worker-syn',
    'rt-1-syn', 1, 'dev-1-syn', 1, 2, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1'
  );
" 'Active RunSafetyBarrier'

expect_sql_failure_matching "safety barrier delete rejected" "
  DELETE FROM domain.run_safety_barriers WHERE tenant_id = 't-alpha-syn' AND safety_barrier_id = 'sb-1-syn';
" 'cannot be deleted'

# Clear safety barrier with reconciliation provenance, then start Attempt 2 cleanly.
psql_test --command="
  UPDATE domain.run_safety_barriers
    SET state = 2, barrier_version = 2, clearance_reconciliation_id = 'recon-1-syn'
    WHERE tenant_id = 't-alpha-syn' AND safety_barrier_id = 'sb-1-syn';
  INSERT INTO domain.task_runs (
    tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id,
    target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence,
    ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version
  ) VALUES (
    't-alpha-syn', 'run-2-syn', 'task-1-syn', 2, 1, 1, 2, 'a-worker-syn',
    'rt-1-syn', 1, 'dev-1-syn', 1, 2, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1'
  );
"

# Down migration ownership & clean re-apply.
psql_test --file="$TASK_RUN_DOWN"
sentinel_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM domain.task_run_down_sentinel WHERE marker = 'owned-by-run-test-synthetic';")
test "$sentinel_count" = "1" || postgres_test_fail "000014 down removed unrelated sentinel"
owned_count=$(psql_test --tuples-only --no-align --command="
  SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
            'task_runs', 'run_execution_leases', 'run_cancellation_intents', 'run_safety_barriers', 'run_events'
          ))
       + (SELECT count(*) FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE nspname = 'domain' AND proname IN (
            'task_control_id_is_valid', 'task_operation_id_is_valid',
            'enforce_task_run_creation', 'enforce_task_run_lifecycle', 'require_task_run_event_head_covered',
            'enforce_run_execution_lease_lifecycle', 'enforce_run_cancellation_intent_lifecycle',
            'enforce_run_safety_barrier_lifecycle', 'prepare_run_event_append', 'enforce_run_event_immutability'
          ));
")
test "$owned_count" = "0" || postgres_test_fail "000014 down left owned objects behind: $owned_count"

psql_test --file="$TASK_RUN_UP"
table_count=$(psql_test --tuples-only --no-align --command="
  SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
    'task_runs', 'run_execution_leases', 'run_cancellation_intents', 'run_safety_barriers', 'run_events'
  );
")
test "$table_count" = "5" || postgres_test_fail "000014 up after down did not restore all five tables"

postgres_test_finish "task run persistence passed"
