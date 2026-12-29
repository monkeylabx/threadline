#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
STREAM_UP="$DB_DIR/migrations/000016_runtime_control_stream.up.sql"
STREAM_DOWN="$DB_DIR/migrations/000016_runtime_control_stream.down.sql"

. "$TESTS_DIR/postgres_harness.sh"

test -f "$STREAM_UP" || postgres_test_fail "missing 000016 up migration"
test -f "$STREAM_DOWN" || postgres_test_fail "missing 000016 down migration"
if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$STREAM_DOWN"; then
  postgres_test_fail "000016 down must not use CASCADE"
fi

postgres_test_start runtime_control_stream

for mig in \
  000001_core_foundation.up.sql 000002_organization.up.sql 000003_member.up.sql \
  000004_space.up.sql 000005_channel_dm.up.sql 000011_channel_event.up.sql \
  000013_task_parent.up.sql 000014_task_run_barrier.up.sql 000015_approval_and_receipts.up.sql; do
  psql_test --file="$DB_DIR/migrations/$mig"
done

psql_test --command="
  CREATE TABLE domain.runtime_control_stream_down_sentinel (marker text PRIMARY KEY);
  INSERT INTO domain.runtime_control_stream_down_sentinel (marker) VALUES ('owned-by-control-stream-test-synthetic');
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version) VALUES ('t-alpha-syn', 'Alpha Syn', 1, 'pol-v1');
  INSERT INTO domain.members (tenant_id, actor_type, actor_id, display_name, role, state) VALUES
    ('t-alpha-syn', 1, 'h-owner-syn', 'Owner Syn', 4, 2),
    ('t-alpha-syn', 2, 'a-worker-syn', 'Agent Syn', 4, 2);
  INSERT INTO domain.spaces (tenant_id, space_id, display_name, discoverable) VALUES ('t-alpha-syn', 'sp-a-syn', 'Space A', true);
  INSERT INTO domain.channels (tenant_id, channel_id, space_id, name, visibility, state, e2ee_group_id) VALUES
    ('t-alpha-syn', 'ch-active-syn', 'sp-a-syn', 'Active', 1, 1, 'grp-a1-syn');
  INSERT INTO domain.channel_events (tenant_id, event_id, channel_id, dm_id, channel_seq, sender_actor_type, sender_actor_id, sender_device_id, idempotency_key, category, envelope, content_hash) VALUES
    ('t-alpha-syn', 'ev-a1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-1-syn', 'ik-1', 1, E'\\\\x01', decode(repeat('ab', 32), 'hex'));
  DO \$\$
  DECLARE i integer;
  BEGIN
    FOR i IN 1..9 LOOP
      INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
        VALUES ('t-alpha-syn', 'task-' || i || '-syn', 'ch-active-syn', 'thr-' || i || '-syn', 1, 'h-owner-syn', 1, 2, 'rt-1-syn', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x74', E'\\\\x67');
      INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
        ('t-alpha-syn', 'task-' || i || '-syn', 1, 'h-owner-syn', 1), ('t-alpha-syn', 'task-' || i || '-syn', 2, 'a-worker-syn', 2);
      UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-' || i || '-syn';
      INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
        VALUES ('t-alpha-syn', 'cm-' || i || '-syn', 1, 'task-' || i || '-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v1');
      INSERT INTO domain.task_runs (tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence, ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version)
        VALUES ('t-alpha-syn', 'run-' || i || '-syn', 'task-' || i || '-syn', 1, 1, 1, 2, 'a-worker-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, FALSE, 'cm-' || i || '-syn', 1, 'route-1-syn', 1, 'pol-v1');
    END LOOP;
  END \$\$;
"

psql_test --file="$STREAM_UP"

psql_test --command="
  INSERT INTO domain.runtime_control_streams (tenant_id, runtime_id, runtime_generation, operator_actor_type, operator_actor_id, device_id, credential_id, credential_version, consumer_mode) VALUES
    ('t-alpha-syn', 'rt-1-syn', 1, 1, 'h-owner-syn', 'dev-1-syn', 'cred-1-syn', 1, 0),
    ('t-alpha-syn', 'rt-1-syn', 2, 1, 'h-owner-syn', 'dev-1-syn', 'cred-2-syn', 2, 2);
  DO \$\$
  DECLARE i integer;
  BEGIN
    FOR i IN 1..8 LOOP
      INSERT INTO domain.runtime_control_run_reservations (tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation, device_id)
        VALUES ('t-alpha-syn', 'res-' || i || '-syn', 'task-' || i || '-syn', 'run-' || i || '-syn', 'rt-1-syn', 1, 'dev-1-syn');
    END LOOP;
  END \$\$;
"

expect_sql_failure_matching "legacy ReceiveDispatch generation rejects ReceiveControl" "
  UPDATE domain.runtime_control_streams SET consumer_mode = 1, connection_epoch = 1
    WHERE tenant_id = 't-alpha-syn' AND runtime_id = 'rt-1-syn' AND runtime_generation = 2;
" 'cannot switch'

expect_sql_failure_matching "9th concurrent Run reservation rejected at 1024-slot cap" "
  INSERT INTO domain.runtime_control_run_reservations (tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation, device_id)
    VALUES ('t-alpha-syn', 'res-9-syn', 'task-9-syn', 'run-9-syn', 'rt-1-syn', 1, 'dev-1-syn');
" '1024 slots'

# 8 dispatch issuances (7 expired + 8th ISSUED), 9th rejected, never-admitted cancel auto-invalidates 8th dispatch.
psql_test --command="
  DO \$\$
  DECLARE i integer;
  BEGIN
    FOR i IN 1..8 LOOP
      INSERT INTO domain.runtime_run_dispatches (tenant_id, dispatch_id, task_id, run_id, runtime_id, runtime_generation, device_id, dispatch_number, owner_generation, run_fence, control_revision, context_manifest_id, context_manifest_version, expires_at)
        VALUES ('t-alpha-syn', 'disp-1-' || i, 'task-1-syn', 'run-1-syn', 'rt-1-syn', 1, 'dev-1-syn', i, 1, 1, 1, 'cm-1-syn', 1, CURRENT_TIMESTAMP + INTERVAL '5 minutes');
      IF i < 8 THEN
        UPDATE domain.runtime_run_dispatches SET state = 3 WHERE tenant_id = 't-alpha-syn' AND dispatch_id = 'disp-1-' || i;
      END IF;
    END LOOP;
  END \$\$;
  INSERT INTO domain.runtime_control_envelopes (tenant_id, runtime_id, runtime_generation, sequence, delivery_id, task_id, run_id, agent_actor_type, agent_actor_id, device_id, owner_generation, run_fence, control_revision, kind, encoded_size_bytes, dispatch_id, dispatch_manifest_id, dispatch_manifest_version, dispatch_expires_at)
    SELECT 't-alpha-syn', 'rt-1-syn', 1, 1, 'deliv-1', 'task-1-syn', 'run-1-syn', 2, 'a-worker-syn', 'dev-1-syn', 1, 1, 1, 1, 256, dispatch_id, context_manifest_id, context_manifest_version, expires_at
    FROM domain.runtime_run_dispatches WHERE tenant_id = 't-alpha-syn' AND dispatch_id = 'disp-1-8';
  UPDATE domain.runtime_control_streams SET connection_epoch = 1 WHERE tenant_id = 't-alpha-syn' AND runtime_id = 'rt-1-syn' AND runtime_generation = 1;
  UPDATE domain.runtime_control_streams SET connection_epoch = 2 WHERE tenant_id = 't-alpha-syn' AND runtime_id = 'rt-1-syn' AND runtime_generation = 1;
  INSERT INTO domain.run_cancellation_intents (tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition, requested_by_actor_type, requested_by_actor_id)
    VALUES ('t-alpha-syn', 'ci-1-syn', 'run-1-syn', 1, 1, 3, 1, 'h-owner-syn');
  UPDATE domain.task_runs SET state = 7, control_revision = 2 WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  INSERT INTO domain.runtime_control_envelopes (tenant_id, runtime_id, runtime_generation, sequence, delivery_id, task_id, run_id, agent_actor_type, agent_actor_id, device_id, owner_generation, run_fence, control_revision, kind, encoded_size_bytes, terminal_state, terminal_cancellation_intent_id, terminal_cancellation_disposition, terminal_finished_at)
    SELECT 't-alpha-syn', 'rt-1-syn', 1, 2, 'deliv-2', 'task-1-syn', 'run-1-syn', 2, 'a-worker-syn', 'dev-1-syn', 1, 1, 2, 5, 208, 7, 'ci-1-syn', 3, finished_at
    FROM domain.task_runs WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
"

disp_state=$(psql_test --tuples-only --no-align --command="SELECT state FROM domain.runtime_run_dispatches WHERE tenant_id = 't-alpha-syn' AND dispatch_id = 'disp-1-8';")
test "$disp_state" = "4" || postgres_test_fail "never-admitted cancellation did not auto-invalidate ISSUED dispatch"

expect_sql_failure_matching "fenced connection_epoch ACK rejected" "
  INSERT INTO domain.runtime_control_ack_receipts (tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id, device_id, runtime_id, runtime_generation, operation_id, connection_epoch, acknowledged_delivery_id, acknowledged_sequence, handling_outcome, committed_checkpoint_sequence, request_commitment)
    VALUES ('t-alpha-syn', 'ack-fenced', 1, 'h-owner-syn', 'dev-1-syn', 'rt-1-syn', 1, 'op-fenced', 1, 'deliv-1', 1, 1, 1, decode(repeat('11', 32), 'hex'));
" 'connection_epoch'

expect_sql_failure_matching "ACK skipping predecessor rejected" "
  INSERT INTO domain.runtime_control_ack_receipts (tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id, device_id, runtime_id, runtime_generation, operation_id, connection_epoch, acknowledged_delivery_id, acknowledged_sequence, handling_outcome, committed_checkpoint_sequence, request_commitment)
    VALUES ('t-alpha-syn', 'ack-skip', 1, 'h-owner-syn', 'dev-1-syn', 'rt-1-syn', 1, 'op-skip', 2, 'deliv-2', 2, 1, 2, decode(repeat('22', 32), 'hex'));
" 'predecessors acknowledged'

expect_sql_failure_matching "release before terminal checkpoint rejected" "
  UPDATE domain.runtime_control_run_reservations SET state = 2
    WHERE tenant_id = 't-alpha-syn' AND runtime_id = 'rt-1-syn' AND runtime_generation = 1 AND run_id = 'run-1-syn';
" 'checkpointed terminal'

psql_test --command="
  INSERT INTO domain.runtime_control_ack_receipts (tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id, device_id, runtime_id, runtime_generation, operation_id, connection_epoch, acknowledged_delivery_id, acknowledged_sequence, handling_outcome, committed_checkpoint_sequence, request_commitment) VALUES
    ('t-alpha-syn', 'ack-1', 1, 'h-owner-syn', 'dev-1-syn', 'rt-1-syn', 1, 'op-ack-1', 2, 'deliv-1', 1, 2, 1, decode(repeat('31', 32), 'hex')),
    ('t-alpha-syn', 'ack-2', 1, 'h-owner-syn', 'dev-1-syn', 'rt-1-syn', 1, 'op-ack-2', 2, 'deliv-2', 2, 1, 2, decode(repeat('32', 32), 'hex'));
  SELECT domain.purge_checkpointed_runtime_control_prefix('t-alpha-syn', 'rt-1-syn', 1, 2);
  UPDATE domain.runtime_control_ack_receipts SET receipt_state = 2 WHERE tenant_id = 't-alpha-syn' AND ack_receipt_id = 'ack-1';
  UPDATE domain.runtime_control_run_reservations SET state = 2 WHERE tenant_id = 't-alpha-syn' AND runtime_id = 'rt-1-syn' AND runtime_generation = 1 AND run_id = 'run-1-syn';
  INSERT INTO domain.runtime_control_run_reservations (tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation, device_id)
    VALUES ('t-alpha-syn', 'res-9-syn', 'task-9-syn', 'run-9-syn', 'rt-1-syn', 1, 'dev-1-syn');
"

expect_sql_failure_matching "tombstoned ACK operation_id cannot reopen" "
  INSERT INTO domain.runtime_control_ack_receipts (tenant_id, ack_receipt_id, operator_actor_type, operator_actor_id, device_id, runtime_id, runtime_generation, operation_id, connection_epoch, acknowledged_delivery_id, acknowledged_sequence, handling_outcome, committed_checkpoint_sequence, request_commitment)
    VALUES ('t-alpha-syn', 'ack-reopen', 1, 'h-owner-syn', 'dev-1-syn', 'rt-1-syn', 1, 'op-ack-1', 2, 'deliv-2', 2, 1, 2, decode(repeat('31', 32), 'hex'));
" 'runtime_control_ack_receipts_namespace_unique'

psql_test --file="$STREAM_DOWN"
sentinel_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM domain.runtime_control_stream_down_sentinel WHERE marker = 'owned-by-control-stream-test-synthetic';")
test "$sentinel_count" = "1" || postgres_test_fail "000016 down removed unrelated sentinel"
owned_count=$(psql_test --tuples-only --no-align --command="
  SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
            'runtime_control_streams', 'runtime_control_run_reservations', 'runtime_run_dispatches',
            'runtime_control_envelopes', 'runtime_control_ack_receipts'
          ))
       + (SELECT count(*) FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE nspname = 'domain' AND proname IN (
            'control_envelope_hint_is_valid', 'enforce_runtime_control_stream_creation',
            'enforce_runtime_control_stream_lifecycle', 'require_runtime_control_stream_head_covered',
            'lock_for_reservation_release', 'enforce_runtime_control_run_reservation_insert',
            'verify_run_ready_for_reservation_release', 'enforce_runtime_control_run_reservation_lifecycle',
            'enforce_runtime_run_dispatch_insert', 'enforce_runtime_run_dispatch_lifecycle',
            'invalidate_dispatches_on_never_admitted_cancel', 'charge_runtime_control_envelope_slot',
            'prepare_runtime_control_envelope_append', 'enforce_runtime_control_envelope_lifecycle',
            'purge_checkpointed_runtime_control_prefix', 'enforce_runtime_control_ack_receipt_insert',
            'enforce_runtime_control_ack_receipt_lifecycle'
          ));
")
test "$owned_count" = "0" || postgres_test_fail "000016 down left owned objects behind: $owned_count"

psql_test --file="$STREAM_UP"
table_count=$(psql_test --tuples-only --no-align --command="
  SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
    'runtime_control_streams', 'runtime_control_run_reservations', 'runtime_run_dispatches',
    'runtime_control_envelopes', 'runtime_control_ack_receipts'
  );
")
test "$table_count" = "5" || postgres_test_fail "000016 up after down did not restore all five tables"

postgres_test_finish "runtime control stream persistence passed"
