#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
RECON_UP="$DB_DIR/migrations/000017_runtime_reconciliation_receipts.up.sql"
RECON_DOWN="$DB_DIR/migrations/000017_runtime_reconciliation_receipts.down.sql"

. "$TESTS_DIR/postgres_harness.sh"

test -f "$RECON_UP" || postgres_test_fail "missing 000017 up migration"
test -f "$RECON_DOWN" || postgres_test_fail "missing 000017 down migration"
if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$RECON_DOWN"; then
  postgres_test_fail "000017 down must not use CASCADE"
fi

postgres_test_start runtime_reconciliation

for mig in \
  000001_core_foundation.up.sql 000002_organization.up.sql 000003_member.up.sql \
  000004_space.up.sql 000005_channel_dm.up.sql 000011_channel_event.up.sql \
  000013_task_parent.up.sql 000014_task_run_barrier.up.sql \
  000015_approval_and_receipts.up.sql 000016_runtime_control_stream.up.sql; do
  psql_test --file="$DB_DIR/migrations/$mig"
done

psql_test --command="
  CREATE TABLE domain.runtime_reconciliation_down_sentinel (marker text PRIMARY KEY);
  INSERT INTO domain.runtime_reconciliation_down_sentinel (marker) VALUES ('owned-by-reconciliation-test-synthetic');
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version) VALUES ('t-alpha-syn', 'Alpha Syn', 1, 'pol-v1');
  INSERT INTO domain.members (tenant_id, actor_type, actor_id, display_name, role, state) VALUES
    ('t-alpha-syn', 1, 'h-owner-syn', 'Owner Syn', 4, 2),
    ('t-alpha-syn', 1, 'h-suspended-syn', 'Suspended Syn', 4, 3),
    ('t-alpha-syn', 2, 'a-worker-syn', 'Agent Syn', 4, 2),
    ('t-alpha-syn', 3, 's-recon-syn', 'Security Verifier Syn', 2, 2);
  INSERT INTO domain.spaces (tenant_id, space_id, display_name, discoverable) VALUES ('t-alpha-syn', 'sp-a-syn', 'Space A', true);
  INSERT INTO domain.channels (tenant_id, channel_id, space_id, name, visibility, state, e2ee_group_id) VALUES
    ('t-alpha-syn', 'ch-active-syn', 'sp-a-syn', 'Active', 1, 1, 'grp-a1-syn');
  INSERT INTO domain.channel_events (tenant_id, event_id, channel_id, dm_id, channel_seq, sender_actor_type, sender_actor_id, sender_device_id, idempotency_key, category, envelope, content_hash) VALUES
    ('t-alpha-syn', 'ev-a1-syn', 'ch-active-syn', NULL, 1, 1, 'h-owner-syn', 'dev-1-syn', 'ik-1', 1, E'\\\\x01', decode(repeat('ab', 32), 'hex'));
  BEGIN;
  INSERT INTO domain.tasks (tenant_id, task_id, channel_id, task_thread_id, created_by_actor_type, created_by_actor_id, state, priority, target_runtime_id, authored_profile_mode, authored_profile_id, authored_format_version, dev_title_opaque_payload, dev_goal_opaque_payload)
    VALUES ('t-alpha-syn', 'task-1-syn', 'ch-active-syn', 'thr-1-syn', 1, 'h-owner-syn', 1, 2, 'rt-1-syn', 2, 'tl-slice-a-dev-authored', 1, E'\\\\x74', E'\\\\x67');
  INSERT INTO domain.task_participants (tenant_id, task_id, actor_type, actor_id, role) VALUES
    ('t-alpha-syn', 'task-1-syn', 1, 'h-owner-syn', 1), ('t-alpha-syn', 'task-1-syn', 2, 'a-worker-syn', 2);
  UPDATE domain.tasks SET participants_sealed = TRUE WHERE tenant_id = 't-alpha-syn' AND task_id = 'task-1-syn';
  INSERT INTO domain.task_context_manifests (tenant_id, context_manifest_id, manifest_version, task_id, trigger_event_id, created_by_actor_type, created_by_actor_id, policy_version)
    VALUES ('t-alpha-syn', 'cm-1-syn', 1, 'task-1-syn', 'ev-a1-syn', 1, 'h-owner-syn', 'pol-v1');
  COMMIT;
  INSERT INTO domain.task_runs (tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence, ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version)
    VALUES ('t-alpha-syn', 'run-1-syn', 'task-1-syn', 1, 1, 1, 2, 'a-worker-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1');
  INSERT INTO domain.runtime_control_streams (tenant_id, runtime_id, runtime_generation, operator_actor_type, operator_actor_id, device_id, credential_id, credential_version)
    VALUES ('t-alpha-syn', 'rt-1-syn', 1, 1, 'h-owner-syn', 'dev-1-syn', 'cred-s1-syn', 1);
  INSERT INTO domain.runtime_control_run_reservations (tenant_id, reservation_id, task_id, run_id, runtime_id, runtime_generation, device_id)
    VALUES ('t-alpha-syn', 'res-1-syn', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 1, 'dev-1-syn');
  INSERT INTO domain.runtime_run_dispatches (tenant_id, dispatch_id, task_id, run_id, runtime_id, runtime_generation, device_id, dispatch_number, owner_generation, run_fence, control_revision, context_manifest_id, context_manifest_version, expires_at)
    VALUES ('t-alpha-syn', 'disp-1-syn', 'task-1-syn', 'run-1-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, 1, 1, 'cm-1-syn', 1, CURRENT_TIMESTAMP + INTERVAL '5 minutes');
"

psql_test --file="$RECON_UP"
psql_test --file="$RECON_DOWN"
sentinel_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM domain.runtime_reconciliation_down_sentinel WHERE marker = 'owned-by-reconciliation-test-synthetic';")
test "$sentinel_count" = "1" || postgres_test_fail "000017 down removed unrelated sentinel"
owned_count=$(psql_test --tuples-only --no-align --command="
  SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'domain' AND table_name IN (
            'runtime_reconciliation_assignments', 'runtime_reconciliation_credential_ledger',
            'run_cleanup_evidences', 'run_safety_barrier_resolutions', 'runtime_authority_receipts'
          ))
       + (SELECT count(*) FROM pg_constraint WHERE conname = 'run_safety_barriers_clearance_resolution_fk')
       + (SELECT count(*) FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE nspname = 'domain' AND proname IN (
            'reconciliation_text_is_minimized',
            'enforce_runtime_reconciliation_assignment_insert', 'enforce_runtime_reconciliation_assignment_lifecycle',
            'record_runtime_reconciliation_credential_ledger', 'enforce_reconciliation_ledger_immutability',
            'enforce_run_cleanup_evidence_insert', 'enforce_run_safety_barrier_resolution_insert',
            'require_safety_barrier_resolution_applied', 'enforce_runtime_authority_receipt_insert',
            'enforce_runtime_authority_receipt_lifecycle', 'enforce_runtime_control_stream_reconciliation_retire',
            'enforce_runtime_control_reservation_reconciliation_release'
          ));
")
test "$owned_count" = "0" || postgres_test_fail "000017 down left owned objects behind: $owned_count"
psql_test --file="$RECON_UP"

psql_test --command="
  UPDATE domain.task_runs SET ever_admitted = TRUE, state = 2, control_revision = 2 WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  UPDATE domain.runtime_run_dispatches SET state = 2, admitted_worker_incarnation_id = 'wrk-1-syn' WHERE tenant_id = 't-alpha-syn' AND dispatch_id = 'disp-1-syn';
  INSERT INTO domain.run_execution_leases (tenant_id, lease_id, run_id, runtime_id, runtime_generation, device_id, agent_actor_type, agent_actor_id, owner_generation, run_fence, state, expires_at)
    VALUES ('t-alpha-syn', 'lease-1-syn', 'run-1-syn', 'rt-1-syn', 1, 'dev-1-syn', 2, 'a-worker-syn', 1, 1, 1, CURRENT_TIMESTAMP + INTERVAL '5 minutes');
  INSERT INTO domain.runtime_reconciliation_assignments (tenant_id, assignment_id, task_id, run_id, operator_actor_type, operator_actor_id, runtime_id, runtime_generation, device_id, owner_generation, run_fence, worker_incarnation_id, credential_id, token_digest, issued_at, expires_at)
    VALUES ('t-alpha-syn', 'ra-1-syn', 'task-1-syn', 'run-1-syn', 1, 'h-owner-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, 'wrk-1-syn', 'rcred-1', decode(repeat('a1', 32), 'hex'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 minutes');
  INSERT INTO domain.runtime_authority_receipts (tenant_id, receipt_id, namespace_kind, operator_actor_type, operator_actor_id, reconciliation_assignment_id, device_id, runtime_id, runtime_generation, task_id, run_id, owner_generation, worker_incarnation_id, rpc_method, operation_id, request_commitment, admission_id, dispatch_id, execution_lease_id, result_control_revision)
    VALUES ('t-alpha-syn', 'rcpt-admit-1', 1, 1, 'h-owner-syn', 'ra-1-syn', 'dev-1-syn', 'rt-1-syn', 1, 'task-1-syn', 'run-1-syn', 1, 'wrk-1-syn', 'threadline.runtime.v1.RuntimeGatewayService/AdmitRun', 'op-admit-1', decode(repeat('b1', 32), 'hex'), 'adm-1-syn', 'disp-1-syn', 'lease-1-syn', 2);
  INSERT INTO domain.run_cancellation_intents (tenant_id, cancellation_intent_id, run_id, cause, intent_version, disposition, requested_by_actor_type, requested_by_actor_id)
    VALUES ('t-alpha-syn', 'ci-1-syn', 'run-1-syn', 1, 1, 1, 1, 'h-owner-syn');
  UPDATE domain.runtime_reconciliation_assignments
    SET assignment_revision = 2, credential_id = 'rcred-2', token_digest = decode(repeat('a2', 32), 'hex'),
        target_cancellation_intent_id = 'ci-1-syn', issued_at = CURRENT_TIMESTAMP, expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    WHERE tenant_id = 't-alpha-syn' AND assignment_id = 'ra-1-syn';
"

expect_sql_failure_matching "broadening pinned target_cancellation_intent_id rejected" "
  UPDATE domain.runtime_reconciliation_assignments
    SET assignment_revision = 3, credential_id = 'rcred-broad', token_digest = decode(repeat('a8', 32), 'hex'),
        target_cancellation_intent_id = NULL, issued_at = CURRENT_TIMESTAMP, expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    WHERE tenant_id = 't-alpha-syn' AND assignment_id = 'ra-1-syn';
" 'cannot be broadened or retargeted'

expect_sql_failure_matching "historical rotated credential reuse rejected" "
  UPDATE domain.runtime_reconciliation_assignments
    SET assignment_revision = 3, credential_id = 'rcred-1', token_digest = decode(repeat('a3', 32), 'hex'),
        issued_at = CURRENT_TIMESTAMP, expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    WHERE tenant_id = 't-alpha-syn' AND assignment_id = 'ra-1-syn';
" 'runtime_reconciliation_credential_ledger_credential_unique'

expect_sql_failure_matching "deleting reconciliation assignment or ledger rejected" "
  DELETE FROM domain.runtime_reconciliation_credential_ledger WHERE tenant_id = 't-alpha-syn';
" 'append-only and immutable'

psql_test --command="
  INSERT INTO domain.run_cleanup_evidences (tenant_id, evidence_id, task_id, run_id, reconciliation_assignment_id, reconciliation_assignment_revision, cancellation_intent_id, runtime_id, runtime_generation, device_id, owner_generation, run_fence, worker_incarnation_id, containment_profile_id, evidence_format_version, verdict, minimized_reason)
    VALUES ('t-alpha-syn', 'ev-fail-1', 'task-1-syn', 'run-1-syn', 'ra-1-syn', 2, 'ci-1-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, 'wrk-1-syn', 'tl-containment-v1', 1, 3, 'cleanup_failed');
  UPDATE domain.run_cancellation_intents SET disposition = 4, intent_version = 2 WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  UPDATE domain.task_runs SET state = 6, failure_reason = 'cleanup_failed', control_revision = 3 WHERE tenant_id = 't-alpha-syn' AND run_id = 'run-1-syn';
  INSERT INTO domain.run_safety_barriers (tenant_id, safety_barrier_id, task_id, run_id, owner_generation, reason, state, barrier_version, source_cancellation_intent_id, triggering_evidence_id)
    VALUES ('t-alpha-syn', 'sb-1-syn', 'task-1-syn', 'run-1-syn', 1, 1, 1, 1, 'ci-1-syn', 'ev-fail-1');
  INSERT INTO domain.runtime_authority_receipts (tenant_id, receipt_id, namespace_kind, reconciliation_assignment_id, device_id, runtime_id, runtime_generation, task_id, run_id, owner_generation, worker_incarnation_id, rpc_method, operation_id, request_commitment, cleanup_evidence_id, committed_terminal_state, cancellation_intent_id, cancellation_disposition, safety_barrier_id, safety_barrier_state, result_control_revision)
    VALUES ('t-alpha-syn', 'rcpt-clean-1', 2, 'ra-1-syn', 'dev-1-syn', 'rt-1-syn', 1, 'task-1-syn', 'run-1-syn', 1, 'wrk-1-syn', 'threadline.runtime.v1.RuntimeGatewayService/ReportCleanup', 'op-clean-1', decode(repeat('c1', 32), 'hex'), 'ev-fail-1', 6, 'ci-1-syn', 4, 'sb-1-syn', 1, 3);
  UPDATE domain.runtime_authority_receipts SET receipt_state = 2 WHERE tenant_id = 't-alpha-syn' AND receipt_id = 'rcpt-clean-1';
"

expect_sql_failure_matching "mutating append-only cleanup evidence rejected" "
  UPDATE domain.run_cleanup_evidences SET verdict = 1 WHERE tenant_id = 't-alpha-syn' AND evidence_id = 'ev-fail-1';
" 'append-only and immutable'

expect_sql_failure_matching "deleting tombstoned authority receipt rejected" "
  DELETE FROM domain.runtime_authority_receipts WHERE tenant_id = 't-alpha-syn' AND receipt_id = 'rcpt-clean-1';
" 'cannot be deleted'

expect_sql_failure_matching "Agent actor or suspended verifier rejected on barrier resolution" "
  INSERT INTO domain.run_safety_barrier_resolutions (tenant_id, resolution_id, task_id, run_id, safety_barrier_id, owner_generation, verifier_actor_type, verifier_actor_id, verification_source, audit_event_id, minimized_rationale)
    VALUES ('t-alpha-syn', 'res-bad-ver', 'task-1-syn', 'run-1-syn', 'sb-1-syn', 1, 1, 'h-suspended-syn', 'operator_attestation', 'aud-bad', 'suspended_verifier');
" 'ACTIVE Human or Service verifier'

expect_sql_failure_matching "switching native Run to synthetic cleanup evidence rejected" "
  INSERT INTO domain.run_cleanup_evidences (tenant_id, evidence_id, task_id, run_id, safety_barrier_id, runtime_id, runtime_generation, device_id, owner_generation, run_fence, worker_incarnation_id, containment_profile_id, evidence_format_version, verdict)
    VALUES ('t-alpha-syn', 'ev-bad-switch', 'task-1-syn', 'run-1-syn', 'sb-1-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, 'wrk-1-syn', 'tl-slice-a-synthetic-no-worker', 1, 2);
" 'containment class cannot change'

psql_test --command="
  INSERT INTO domain.run_cleanup_evidences (tenant_id, evidence_id, task_id, run_id, safety_barrier_id, runtime_id, runtime_generation, device_id, owner_generation, run_fence, worker_incarnation_id, containment_profile_id, evidence_format_version, verdict)
    VALUES ('t-alpha-syn', 'ev-sealed-1', 'task-1-syn', 'run-1-syn', 'sb-1-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 1, 'wrk-1-syn', 'tl-containment-v1', 1, 1);
  BEGIN;
  UPDATE domain.run_safety_barriers SET state = 2, barrier_version = 2, clearance_reconciliation_id = 'res-sb-1'
    WHERE tenant_id = 't-alpha-syn' AND safety_barrier_id = 'sb-1-syn';
  INSERT INTO domain.run_safety_barrier_resolutions (tenant_id, resolution_id, task_id, run_id, safety_barrier_id, owner_generation, verifier_actor_type, verifier_actor_id, verification_source, cleanup_evidence_id, audit_event_id, minimized_rationale)
    VALUES ('t-alpha-syn', 'res-sb-1', 'task-1-syn', 'run-1-syn', 'sb-1-syn', 1, 3, 's-recon-syn', 'supervisor_cleanup_evidence', 'ev-sealed-1', 'aud-sb-1', 'containment_sealed_and_empty');
  COMMIT;
  INSERT INTO domain.task_runs (tenant_id, run_id, task_id, attempt, state, control_revision, agent_actor_type, agent_actor_id, target_runtime_id, target_runtime_generation, execution_device_id, owner_generation, run_fence, ever_admitted, context_manifest_id, context_manifest_version, pinned_route_id, pinned_route_revision, policy_version)
    VALUES ('t-alpha-syn', 'run-2-syn', 'task-1-syn', 2, 1, 1, 2, 'a-worker-syn', 'rt-1-syn', 1, 'dev-1-syn', 1, 2, FALSE, 'cm-1-syn', 1, 'route-1-syn', 1, 'pol-v1');
"

expect_sql_failure_matching "mutating committed safety barrier resolution rejected" "
  DELETE FROM domain.run_safety_barrier_resolutions WHERE tenant_id = 't-alpha-syn' AND resolution_id = 'res-sb-1';
" 'append-only and immutable'

postgres_test_finish "runtime reconciliation persistence passed"
