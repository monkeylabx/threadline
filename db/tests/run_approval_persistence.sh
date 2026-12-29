#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
RUN_APPROVAL_UP="$DB_DIR/migrations/000015_approval_and_receipts.up.sql"
RUN_APPROVAL_DOWN="$DB_DIR/migrations/000015_approval_and_receipts.down.sql"

. "$TESTS_DIR/postgres_harness.sh"

test -f "$RUN_APPROVAL_UP" || postgres_test_fail "missing 000015 up migration"
test -f "$RUN_APPROVAL_DOWN" || postgres_test_fail "missing 000015 down migration"
if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$RUN_APPROVAL_DOWN"; then
  postgres_test_fail "000015 down must not use CASCADE"
fi

postgres_test_start run_approval

for mig in \
  000001_core_foundation.up.sql \
  000002_organization.up.sql \
  000003_member.up.sql \
  000004_space.up.sql \
  000005_channel_dm.up.sql \
  000011_channel_event.up.sql \
  000013_task_parent.up.sql \
  000014_task_run_barrier.up.sql; do
  psql_test --file="$DB_DIR/migrations/$mig"
done

psql_test --command="
  CREATE TABLE domain.run_approval_down_sentinel (marker text PRIMARY KEY);
  INSERT INTO domain.run_approval_down_sentinel (marker) VALUES ('owned-by-approval-test-synthetic');
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version) VALUES
    ('t-alpha-syn', 'Alpha Syn', 1, 'pol-v1'),
    ('t-beta-syn', 'Beta Syn', 1, 'pol-v1');
  INSERT INTO domain.members (tenant_id, actor_type, actor_id, display_name, role, state) VALUES
    ('t-alpha-syn', 1, 'h-owner-syn', 'Owner Syn', 4, 2),
    ('t-alpha-syn', 1, 'h-approver-syn', 'Approver Syn', 4, 2),
    ('t-alpha-syn', 1, 'h-bystander-syn', 'Bystander Syn', 4, 2),
    ('t-alpha-syn', 2, 'a-worker-syn', 'Agent Syn', 4, 2),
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
    ('t-alpha-syn', 'task-1-syn', 2, 'a-worker-syn', 2),
    ('t-alpha-syn', 'task-1-syn', 1, 'h-approver-syn', 4);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-1-syn';
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
    VALUES ('t-alpha-syn', 'cm-1-syn', 1, 'task-1-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v1');
  INSERT INTO domain.task_runs (tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence, ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version)
    VALUES ('t-alpha-syn', 'run-1-syn', 'task-1-syn', 1, 1, 1, 2, 'a-worker-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1');
  UPDATE domain.task_runs SET ever_admitted = TRUE, state = 2, control_revision = 2 WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  INSERT INTO domain.run_events (tenant_id, run_id, sequence, run_event_id, event_type, fencing_token, owner_generation)
    VALUES ('t-alpha-syn', 'run-1-syn', 1, 'rev-start-1', 1, 1, 1);
  COMMIT;
"

psql_test --file="$RUN_APPROVAL_UP"

# Unsealed eligible approvers commit must fail.
expect_sql_failure_matching "unsealed eligible approvers rejected" "
  INSERT INTO domain.run_approvals (
    tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
    owner_generation, run_fence, requested_action, action_id, action_version,
    adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
    action_commitment, requested_capabilities, scope_tool_ids, authored_profile_mode,
    authored_profile_id, authored_format_version, dev_justification_opaque_payload,
    state, scope, policy_version, expires_at
  ) VALUES (
    't-alpha-syn', 'ap-unsealed', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 'dev-1-syn',
    1, 1, 'action.execute', 'act-u', 1, 'noop', 1, 'noop/1', 'empty', 1,
    decode(repeat('11', 32), 'hex'), ARRAY[10]::smallint[], ARRAY['noop/1']::text[],
    2, 'tl-slice-a-dev-authored', 1, E'\\\\x776879', 1, 1, 'pol-v1', CURRENT_TIMESTAMP + INTERVAL '5 minutes'
  );
" 'must be sealed before commit'

# Sealed PENDING Approval 1 -> second active action blocked -> Approve -> Grant -> Consume -> Reconcile.
psql_test --command="
  BEGIN;
  INSERT INTO domain.run_approvals (
    tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
    owner_generation, run_fence, requested_action, action_id, action_version,
    adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
    action_commitment, requested_capabilities, scope_tool_ids, authored_profile_mode,
    authored_profile_id, authored_format_version, dev_justification_opaque_payload,
    state, scope, policy_version, expires_at
  ) VALUES (
    't-alpha-syn', 'ap-1-syn', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 'dev-1-syn',
    1, 1, 'action.execute', 'act-1', 1, 'noop', 1, 'noop/1', 'empty', 1,
    decode(repeat('aa', 32), 'hex'), ARRAY[9, 10]::smallint[], ARRAY['noop/1']::text[],
    2, 'tl-slice-a-dev-authored', 1, E'\\\\x776879', 1, 1, 'pol-v1', CURRENT_TIMESTAMP + INTERVAL '5 minutes'
  );
  INSERT INTO domain.run_approval_eligible_approvers (tenant_id, run_id, approval_id, actor_type, actor_id)
    VALUES ('t-alpha-syn', 'run-1-syn', 'ap-1-syn', 1, 'h-approver-syn');
  UPDATE domain.run_approvals SET eligible_approvers_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-1-syn';
  COMMIT;
"

expect_sql_failure_matching "second active action rejected while first is PENDING" "
  BEGIN;
  INSERT INTO domain.run_approvals (
    tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
    owner_generation, run_fence, requested_action, action_id, action_version,
    adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
    action_commitment, requested_capabilities, scope_tool_ids, authored_profile_mode,
    authored_profile_id, authored_format_version, dev_justification_opaque_payload,
    state, scope, policy_version, expires_at
  ) VALUES (
    't-alpha-syn', 'ap-2-dup', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 'dev-1-syn',
    1, 1, 'action.execute', 'act-2', 1, 'noop', 1, 'noop/1', 'empty', 1,
    decode(repeat('bb', 32), 'hex'), ARRAY[10]::smallint[], ARRAY['noop/1']::text[],
    2, 'tl-slice-a-dev-authored', 1, E'\\\\x776879', 1, 1, 'pol-v1', CURRENT_TIMESTAMP + INTERVAL '5 minutes'
  );
  INSERT INTO domain.run_approval_eligible_approvers (tenant_id, run_id, approval_id, actor_type, actor_id)
    VALUES ('t-alpha-syn', 'run-1-syn', 'ap-2-dup', 1, 'h-approver-syn');
  UPDATE domain.run_approvals SET eligible_approvers_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-2-dup';
  COMMIT;
" 'run_approvals_one_active_action_per_run'

expect_sql_failure_matching "non-eligible decider rejected" "
  UPDATE domain.run_approvals
    SET state = 2, decided_by_actor_type = 1, decided_by_actor_id = 'h-bystander-syn',
        decision_revision = 1, issued_capability_grant_id = 'cg-1-syn', decided_at = CURRENT_TIMESTAMP
    WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-1-syn';
" 'eligible-approver snapshot'

psql_test --command="
  UPDATE domain.run_approvals
    SET state = 2, decided_by_actor_type = 1, decided_by_actor_id = 'h-approver-syn',
        decision_revision = 1, issued_capability_grant_id = 'cg-1-syn',
        dev_decision_note_opaque_payload = E'\\\\x', decided_at = CURRENT_TIMESTAMP
    WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-1-syn';
  INSERT INTO domain.run_capability_grants (
    tenant_id, capability_grant_id, task_id, run_id, source_approval_id,
    grantee_actor_type, grantee_actor_id, initiator_actor_type, initiator_actor_id,
    capabilities, scope_tool_ids, state, issued_at, expires_at, nonce, policy_version,
    signature, execution_device_id, signature_profile, signing_key_id, signed_projection_version
  ) VALUES (
    't-alpha-syn', 'cg-1-syn', 'task-1-syn', 'run-1-syn', 'ap-1-syn',
    2, 'a-worker-syn', 1, 'h-approver-syn', ARRAY[10]::smallint[], ARRAY['noop/1']::text[],
    1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '5 minutes', decode(repeat('22', 32), 'hex'),
    'pol-v1', decode(repeat('33', 64), 'hex'), 'dev-1-syn', 1, 'key-1-syn', 1
  );
  UPDATE domain.run_approvals SET consumption_id = 'cons-1-syn', consumed_at = CURRENT_TIMESTAMP
    WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-1-syn';
"

expect_sql_failure_matching "signed CapabilityGrant projection mutation rejected" "
  UPDATE domain.run_capability_grants SET expires_at = expires_at + INTERVAL '5 minutes'
    WHERE tenant_id = 't-alpha-syn' AND capability_grant_id = 'cg-1-syn';
" 'immutable'

expect_sql_failure_matching "unreconciled consumed action still blocks next request" "
  BEGIN;
  INSERT INTO domain.run_approvals (
    tenant_id, approval_id, task_id, run_id, target_runtime_id, target_device_id,
    owner_generation, run_fence, requested_action, action_id, action_version,
    adapter_id, adapter_version, action_operation, argument_encoding, binding_profile,
    action_commitment, requested_capabilities, scope_tool_ids, authored_profile_mode,
    authored_profile_id, authored_format_version, dev_justification_opaque_payload,
    state, scope, policy_version, expires_at
  ) VALUES (
    't-alpha-syn', 'ap-unreconciled', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 'dev-1-syn',
    1, 1, 'action.execute', 'act-2', 1, 'noop', 1, 'noop/1', 'empty', 1,
    decode(repeat('bb', 32), 'hex'), ARRAY[10]::smallint[], ARRAY['noop/1']::text[],
    2, 'tl-slice-a-dev-authored', 1, E'\\\\x776879', 1, 1, 'pol-v1', CURRENT_TIMESTAMP + INTERVAL '5 minutes'
  );
  INSERT INTO domain.run_approval_eligible_approvers (tenant_id, run_id, approval_id, actor_type, actor_id)
    VALUES ('t-alpha-syn', 'run-1-syn', 'ap-unreconciled', 1, 'h-approver-syn');
  UPDATE domain.run_approvals SET eligible_approvers_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-unreconciled';
  COMMIT;
" 'run_approvals_one_active_action_per_run'

# Command & producer receipts + tombstones preventing retired-key recreation.
psql_test --command="
  UPDATE domain.run_approvals SET action_reconciled = TRUE WHERE tenant_id = 't-alpha-syn' AND approval_id = 'ap-1-syn';
  INSERT INTO domain.task_command_receipts (
    tenant_id, receipt_id, namespace_kind, actor_type, actor_id, device_id,
    rpc_method, operation_id, request_commitment, receipt_state, task_id
  ) VALUES (
    't-alpha-syn', 'rcpt-h1-syn', 1, 1, 'h-owner-syn', 'dev-1-syn',
    'threadline.task.v1.TaskService/CreateTask', 'op-create-1', decode(repeat('44', 32), 'hex'), 1, 'task-1-syn'
  );
  UPDATE domain.task_command_receipts SET receipt_state = 2 WHERE tenant_id = 't-alpha-syn' AND receipt_id = 'rcpt-h1-syn';
  INSERT INTO domain.run_producer_receipts (
    tenant_id, runtime_id, runtime_generation, run_id, owner_generation,
    producer_id, producer_position, producer_event_id, event_type,
    payload_commitment, run_event_id, canonical_sequence, receipt_state
  ) VALUES (
    't-alpha-syn', 'rt-1-syn', 1, 'run-1-syn', 1,
    'prod-1-syn', 1, 'pev-1-syn', 1, decode(repeat('55', 32), 'hex'), 'rev-start-1', 1, 1
  );
"

expect_sql_failure_matching "tombstoned command receipt cannot be deleted" "
  DELETE FROM domain.task_command_receipts WHERE tenant_id = 't-alpha-syn' AND receipt_id = 'rcpt-h1-syn';
" 'cannot be deleted'

expect_sql_failure_matching "tombstoned operation_id cannot be recreated" "
  INSERT INTO domain.task_command_receipts (
    tenant_id, receipt_id, namespace_kind, actor_type, actor_id, device_id,
    rpc_method, operation_id, request_commitment, receipt_state, task_id
  ) VALUES (
    't-alpha-syn', 'rcpt-h1-reopen', 1, 1, 'h-owner-syn', 'dev-1-syn',
    'threadline.task.v1.TaskService/CreateTask', 'op-create-1', decode(repeat('44', 32), 'hex'), 1, 'task-1-syn'
  );
" 'task_command_receipts_human_namespace_unique'

expect_sql_failure_matching "producer position gap rejected" "
  INSERT INTO domain.run_producer_receipts (
    tenant_id, runtime_id, runtime_generation, run_id, owner_generation,
    producer_id, producer_position, producer_event_id, event_type,
    payload_commitment, run_event_id, canonical_sequence, receipt_state
  ) VALUES (
    't-alpha-syn', 'rt-1-syn', 1, 'run-1-syn', 1,
    'prod-1-syn', 3, 'pev-3-syn', 1, decode(repeat('66', 32), 'hex'), 'rev-start-1', 1, 1
  );
" 'contiguously'

# Down migration ownership & clean re-apply.
psql_test --file="$RUN_APPROVAL_DOWN"
sentinel_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM domain.run_approval_down_sentinel WHERE marker = 'owned-by-approval-test-synthetic';")
test "$sentinel_count" = "1" || postgres_test_fail "000015 down removed unrelated sentinel"
owned_count=$(psql_test --tuples-only --no-align --command="
  SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
            'run_approvals', 'run_approval_eligible_approvers', 'run_capability_grants',
            'task_command_receipts', 'run_producer_receipts'
          ))
       + (SELECT count(*) FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE nspname = 'domain' AND proname IN (
            'capability_list_is_canonical', 'scope_list_is_canonical',
            'enforce_run_approval_creation', 'enforce_run_approval_lifecycle',
            'require_run_approval_eligible_approvers_sealed', 'enforce_run_approval_eligible_approvers_append_only',
            'enforce_run_capability_grant_lifecycle', 'enforce_task_command_receipt_lifecycle',
            'enforce_run_producer_receipt_lifecycle'
          ));
")
test "$owned_count" = "0" || postgres_test_fail "000015 down left owned objects behind: $owned_count"

psql_test --file="$RUN_APPROVAL_UP"
table_count=$(psql_test --tuples-only --no-align --command="
  SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
    'run_approvals', 'run_approval_eligible_approvers', 'run_capability_grants',
    'task_command_receipts', 'run_producer_receipts'
  );
")
test "$table_count" = "5" || postgres_test_fail "000015 up after down did not restore all five tables"

postgres_test_finish "run approval and receipt persistence passed"
