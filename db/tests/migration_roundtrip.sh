#!/bin/sh
set -eu

DB_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TESTS_DIR="$DB_DIR/tests"
FOUNDATION_UP="$DB_DIR/migrations/000001_core_foundation.up.sql"
FOUNDATION_DOWN="$DB_DIR/migrations/000001_core_foundation.down.sql"
ORGANIZATION_UP="$DB_DIR/migrations/000002_organization.up.sql"
ORGANIZATION_DOWN="$DB_DIR/migrations/000002_organization.down.sql"
MEMBER_UP="$DB_DIR/migrations/000003_member.up.sql"
MEMBER_DOWN="$DB_DIR/migrations/000003_member.down.sql"
SPACE_UP="$DB_DIR/migrations/000004_space.up.sql"
SPACE_DOWN="$DB_DIR/migrations/000004_space.down.sql"
CHANNEL_DM_UP="$DB_DIR/migrations/000005_channel_dm.up.sql"
CHANNEL_DM_DOWN="$DB_DIR/migrations/000005_channel_dm.down.sql"
CHANNEL_MEMBERSHIP_UP="$DB_DIR/migrations/000006_channel_membership.up.sql"
CHANNEL_MEMBERSHIP_DOWN="$DB_DIR/migrations/000006_channel_membership.down.sql"
RESOURCE_ACL_UP="$DB_DIR/migrations/000007_resource_acl.up.sql"
RESOURCE_ACL_DOWN="$DB_DIR/migrations/000007_resource_acl.down.sql"
OUTBOX_UP="$DB_DIR/migrations/000008_transactional_outbox.up.sql"
OUTBOX_DOWN="$DB_DIR/migrations/000008_transactional_outbox.down.sql"
OUTBOX_WORKER_OPS_UP="$DB_DIR/migrations/000009_transactional_outbox_worker_ops.up.sql"
OUTBOX_WORKER_OPS_DOWN="$DB_DIR/migrations/000009_transactional_outbox_worker_ops.down.sql"
AUDIT_EVENT_UP="$DB_DIR/migrations/000010_audit_event.up.sql"
AUDIT_EVENT_DOWN="$DB_DIR/migrations/000010_audit_event.down.sql"
CHANNEL_EVENT_UP="$DB_DIR/migrations/000011_channel_event.up.sql"
CHANNEL_EVENT_DOWN="$DB_DIR/migrations/000011_channel_event.down.sql"
SYNC_CURSOR_UP="$DB_DIR/migrations/000012_sync_cursor.up.sql"
SYNC_CURSOR_DOWN="$DB_DIR/migrations/000012_sync_cursor.down.sql"
TASK_PARENT_UP="$DB_DIR/migrations/000013_task_parent.up.sql"
TASK_PARENT_DOWN="$DB_DIR/migrations/000013_task_parent.down.sql"
TASK_RUN_BARRIER_UP="$DB_DIR/migrations/000014_task_run_barrier.up.sql"
TASK_RUN_BARRIER_DOWN="$DB_DIR/migrations/000014_task_run_barrier.down.sql"
APPROVAL_RECEIPTS_UP="$DB_DIR/migrations/000015_approval_and_receipts.up.sql"
APPROVAL_RECEIPTS_DOWN="$DB_DIR/migrations/000015_approval_and_receipts.down.sql"
RUNTIME_CONTROL_STREAM_UP="$DB_DIR/migrations/000016_runtime_control_stream.up.sql"
RUNTIME_CONTROL_STREAM_DOWN="$DB_DIR/migrations/000016_runtime_control_stream.down.sql"
OUTBOX_CORE_QUERY="$DB_DIR/queries/core/transactional_outbox.sql"
OUTBOX_WORKER_QUERY="$DB_DIR/queries/worker/transactional_outbox.sql"
AUDIT_EVENT_CORE_QUERY="$DB_DIR/queries/core/audit_event.sql"
CHANNEL_EVENT_CORE_QUERY="$DB_DIR/queries/core/channel_event.sql"
SYNC_CURSOR_CORE_QUERY="$DB_DIR/queries/core/sync_cursor.sql"
TASK_PARENT_CORE_QUERY="$DB_DIR/queries/core/task.sql"
TASK_RUN_CORE_QUERY="$DB_DIR/queries/core/task_run.sql"
RUN_APPROVAL_CORE_QUERY="$DB_DIR/queries/core/run_approval.sql"
RUNTIME_CONTROL_STREAM_CORE_QUERY="$DB_DIR/queries/core/runtime_control_stream.sql"
RUNTIME_CONTROL_ENVELOPE_CORE_QUERY="$DB_DIR/queries/core/runtime_control_envelope.sql"
CORE_DBGEN_DIR="$DB_DIR/../services/core/internal/dbgen"
WORKER_DBGEN_DIR="$DB_DIR/../services/worker/internal/dbgen"

. "$TESTS_DIR/postgres_harness.sh"
POSTGRES_TEST_SUITE=migration

verify_000016_static_contract() {
  test -f "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "missing 000016 up migration"
  test -f "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "missing 000016 down migration"
  test -f "$RUNTIME_CONTROL_STREAM_CORE_QUERY" || postgres_test_fail "missing 000016 stream query surface"
  test -f "$RUNTIME_CONTROL_ENVELOPE_CORE_QUERY" || postgres_test_fail "missing 000016 envelope query surface"
  grep -Eq '^CREATE TABLE domain\.runtime_control_streams \($' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must create domain.runtime_control_streams"
  grep -Eq '^CREATE TABLE domain\.runtime_control_run_reservations \($' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must create domain.runtime_control_run_reservations"
  grep -Eq '^CREATE TABLE domain\.runtime_run_dispatches \($' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must create domain.runtime_run_dispatches"
  grep -Eq '^CREATE TABLE domain\.runtime_control_envelopes \($' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must create domain.runtime_control_envelopes"
  grep -Eq '^CREATE TABLE domain\.runtime_control_ack_receipts \($' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must create domain.runtime_control_ack_receipts"
  grep -Eq '^CREATE CONSTRAINT TRIGGER runtime_control_streams_head_covered_at_commit$' "$RUNTIME_CONTROL_STREAM_UP" || postgres_test_fail "000016 up must defer stream head envelope coverage until commit"
  grep -Eq '^DROP TABLE domain\.runtime_control_ack_receipts;$' "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "000016 down must drop domain.runtime_control_ack_receipts exactly"
  grep -Eq '^DROP TABLE domain\.runtime_control_envelopes;$' "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "000016 down must drop domain.runtime_control_envelopes exactly"
  grep -Eq '^DROP TABLE domain\.runtime_run_dispatches;$' "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "000016 down must drop domain.runtime_run_dispatches exactly"
  grep -Eq '^DROP TABLE domain\.runtime_control_run_reservations;$' "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "000016 down must drop domain.runtime_control_run_reservations exactly"
  grep -Eq '^DROP TABLE domain\.runtime_control_streams;$' "$RUNTIME_CONTROL_STREAM_DOWN" || postgres_test_fail "000016 down must drop domain.runtime_control_streams exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.(runtime_control_streams|runtime_control_run_reservations|runtime_run_dispatches|runtime_control_envelopes|runtime_control_ack_receipts)|UPDATE[[:space:]]+domain\.runtime_control_envelopes' "$RUNTIME_CONTROL_STREAM_CORE_QUERY" "$RUNTIME_CONTROL_ENVELOPE_CORE_QUERY"; then
    postgres_test_fail "000016 Core query surface exposes forbidden stream/reservation/dispatch/envelope/ACK deletion or envelope mutation"
  fi
}

verify_static_contract() {
  test -f "$TESTS_DIR/postgres_harness.sh" || postgres_test_fail "missing shared PostgreSQL harness"
  test_db=threadline_migration_test_123
  postgres_test_database_is_safe || postgres_test_fail "shared database deletion guard rejected a safe name"
  test_db=threadline_migration_test_123_unexpected
  if postgres_test_database_is_safe; then
    postgres_test_fail "shared database deletion guard accepted an unsafe name"
  fi

  test -f "$FOUNDATION_UP" || postgres_test_fail "missing 000001 up migration"
  test -f "$FOUNDATION_DOWN" || postgres_test_fail "missing 000001 down migration"
  test -f "$ORGANIZATION_UP" || postgres_test_fail "missing 000002 up migration"
  test -f "$ORGANIZATION_DOWN" || postgres_test_fail "missing 000002 down migration"
  test -f "$MEMBER_UP" || postgres_test_fail "missing 000003 up migration"
  test -f "$MEMBER_DOWN" || postgres_test_fail "missing 000003 down migration"
  test -f "$SPACE_UP" || postgres_test_fail "missing 000004 up migration"
  test -f "$SPACE_DOWN" || postgres_test_fail "missing 000004 down migration"
  test -f "$CHANNEL_DM_UP" || postgres_test_fail "missing 000005 up migration"
  test -f "$CHANNEL_DM_DOWN" || postgres_test_fail "missing 000005 down migration"
  test -f "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "missing 000006 up migration"
  test -f "$CHANNEL_MEMBERSHIP_DOWN" || postgres_test_fail "missing 000006 down migration"
  test -f "$RESOURCE_ACL_UP" || postgres_test_fail "missing 000007 up migration"
  test -f "$RESOURCE_ACL_DOWN" || postgres_test_fail "missing 000007 down migration"
  test -f "$OUTBOX_UP" || postgres_test_fail "missing 000008 up migration"
  test -f "$OUTBOX_DOWN" || postgres_test_fail "missing 000008 down migration"
  test -f "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "missing 000009 up migration"
  test -f "$OUTBOX_WORKER_OPS_DOWN" || postgres_test_fail "missing 000009 down migration"
  test -f "$AUDIT_EVENT_UP" || postgres_test_fail "missing 000010 up migration"
  test -f "$AUDIT_EVENT_DOWN" || postgres_test_fail "missing 000010 down migration"
  test -f "$CHANNEL_EVENT_UP" || postgres_test_fail "missing 000011 up migration"
  test -f "$CHANNEL_EVENT_DOWN" || postgres_test_fail "missing 000011 down migration"
  test -f "$SYNC_CURSOR_UP" || postgres_test_fail "missing 000012 up migration"
  test -f "$SYNC_CURSOR_DOWN" || postgres_test_fail "missing 000012 down migration"
  test -f "$TASK_PARENT_UP" || postgres_test_fail "missing 000013 up migration"
  test -f "$TASK_PARENT_DOWN" || postgres_test_fail "missing 000013 down migration"
  test -f "$TASK_RUN_BARRIER_UP" || postgres_test_fail "missing 000014 up migration"
  test -f "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "missing 000014 down migration"
  test -f "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "missing 000015 up migration"
  test -f "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "missing 000015 down migration"
  test -f "$OUTBOX_CORE_QUERY" || postgres_test_fail "missing 000008 Core query surface"
  test -f "$OUTBOX_WORKER_QUERY" || postgres_test_fail "missing 000009 Worker query surface"
  test -f "$AUDIT_EVENT_CORE_QUERY" || postgres_test_fail "missing 000010 Core query surface"
  test -f "$CHANNEL_EVENT_CORE_QUERY" || postgres_test_fail "missing 000011 Core query surface"
  test -f "$SYNC_CURSOR_CORE_QUERY" || postgres_test_fail "missing 000012 Core query surface"
  test -f "$TASK_PARENT_CORE_QUERY" || postgres_test_fail "missing 000013 Core query surface"
  test -f "$TASK_RUN_CORE_QUERY" || postgres_test_fail "missing 000014 Core query surface"
  test -f "$RUN_APPROVAL_CORE_QUERY" || postgres_test_fail "missing 000015 Core query surface"
  grep -Eq '^CREATE SCHEMA domain;$' "$FOUNDATION_UP" || postgres_test_fail "000001 up must create schema domain"
  grep -Eq '^DROP SCHEMA domain;$' "$FOUNDATION_DOWN" || postgres_test_fail "000001 down must drop schema domain"
  grep -Eq '^CREATE TABLE domain\.organizations \($' "$ORGANIZATION_UP" || postgres_test_fail "000002 up must create domain.organizations"
  grep -Eq '^DROP TABLE domain\.organizations;$' "$ORGANIZATION_DOWN" || postgres_test_fail "000002 down must drop domain.organizations exactly"
  grep -Eq '^CREATE TABLE domain\.members \($' "$MEMBER_UP" || postgres_test_fail "000003 up must create domain.members"
  grep -Eq '^DROP TABLE domain\.members;$' "$MEMBER_DOWN" || postgres_test_fail "000003 down must drop domain.members exactly"
  grep -Eq '^CREATE TABLE domain\.spaces \($' "$SPACE_UP" || postgres_test_fail "000004 up must create domain.spaces"
  grep -Eq '^DROP TABLE domain\.spaces;$' "$SPACE_DOWN" || postgres_test_fail "000004 down must drop domain.spaces exactly"
  grep -Eq '^CREATE TABLE domain\.channels \($' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must create domain.channels"
  grep -Eq '^CREATE TABLE domain\.direct_messages \($' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must create domain.direct_messages"
  grep -Eq '^CREATE TABLE domain\.direct_message_participants \($' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must create domain.direct_message_participants"
  grep -Eq '^CREATE CONSTRAINT TRIGGER direct_messages_participants_sealed_at_commit$' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must defer participant sealing validation until commit"
  grep -Eq '^CREATE TRIGGER direct_messages_lifecycle_update_guard$' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must guard immutable Direct Message identity"
  grep -Eq '^  FOR UPDATE;$' "$CHANNEL_DM_UP" || postgres_test_fail "000005 up must serialize participant append with finalization"
  grep -Eq '^DROP TABLE domain\.direct_message_participants;$' "$CHANNEL_DM_DOWN" || postgres_test_fail "000005 down must drop domain.direct_message_participants exactly"
  grep -Eq '^DROP TABLE domain\.direct_messages;$' "$CHANNEL_DM_DOWN" || postgres_test_fail "000005 down must drop domain.direct_messages exactly"
  grep -Eq '^DROP TABLE domain\.channels;$' "$CHANNEL_DM_DOWN" || postgres_test_fail "000005 down must drop domain.channels exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_direct_message_participants_append_only\(\);$' "$CHANNEL_DM_DOWN" || postgres_test_fail "000005 down must drop participant lifecycle function exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_direct_message_lifecycle_update\(\);$' "$CHANNEL_DM_DOWN" || postgres_test_fail "000005 down must drop Direct Message lifecycle function exactly"
  grep -Eq '^CREATE TABLE domain\.channel_memberships \($' "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "000006 up must create domain.channel_memberships"
  grep -Eq '^CREATE UNIQUE INDEX channel_memberships_one_active_actor$' "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "000006 up must enforce one active Channel Membership"
  grep -Eq '^CREATE TRIGGER channel_memberships_require_active_member$' "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "000006 up must enforce active Member creation"
  grep -Eq '^  FOR SHARE;$' "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "000006 up must serialize active Member validation with state updates"
  grep -Eq '^CREATE TRIGGER channel_memberships_interval_lifecycle_guard$' "$CHANNEL_MEMBERSHIP_UP" || postgres_test_fail "000006 up must guard immutable membership intervals"
  grep -Eq '^DROP TABLE domain\.channel_memberships;$' "$CHANNEL_MEMBERSHIP_DOWN" || postgres_test_fail "000006 down must drop domain.channel_memberships exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_channel_membership_interval_lifecycle\(\);$' "$CHANNEL_MEMBERSHIP_DOWN" || postgres_test_fail "000006 down must drop membership lifecycle function exactly"
  grep -Eq '^DROP FUNCTION domain\.require_active_member_for_channel_membership\(\);$' "$CHANNEL_MEMBERSHIP_DOWN" || postgres_test_fail "000006 down must drop active Member validation function exactly"
  grep -Eq '^CREATE TABLE domain\.resource_acl_snapshots \($' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must create domain.resource_acl_snapshots"
  grep -Eq '^CREATE TABLE domain\.resource_acl_entries \($' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must create domain.resource_acl_entries"
  grep -Eq '^CREATE TABLE domain\.resource_acl_heads \($' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must create domain.resource_acl_heads"
  grep -Eq '^  acl_version bigint GENERATED ALWAYS AS IDENTITY,$' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must generate ACL versions server-side"
  grep -Eq '^CREATE CONSTRAINT TRIGGER resource_acl_snapshots_sealed_at_commit$' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must reject partially constructed ACL snapshots at commit"
  grep -Eq '^CREATE TRIGGER resource_acl_snapshots_lifecycle_guard$' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must guard immutable ACL snapshots"
  grep -Eq '^CREATE TRIGGER resource_acl_entries_lifecycle_guard$' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must guard immutable ACL entries"
  grep -Eq '^CREATE TRIGGER resource_acl_heads_lifecycle_guard$' "$RESOURCE_ACL_UP" || postgres_test_fail "000007 up must guard exact current ACL heads"
  grep -Eq '^DROP TABLE domain\.resource_acl_heads;$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop domain.resource_acl_heads exactly"
  grep -Eq '^DROP TABLE domain\.resource_acl_entries;$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop domain.resource_acl_entries exactly"
  grep -Eq '^DROP TABLE domain\.resource_acl_snapshots;$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop domain.resource_acl_snapshots exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_resource_acl_head_lifecycle\(\);$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop ACL head lifecycle function exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_resource_acl_entry_lifecycle\(\);$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop ACL entry lifecycle function exactly"
  grep -Eq '^DROP FUNCTION domain\.require_resource_acl_snapshot_sealed\(\);$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop ACL sealing function exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_resource_acl_snapshot_lifecycle\(\);$' "$RESOURCE_ACL_DOWN" || postgres_test_fail "000007 down must drop ACL snapshot lifecycle function exactly"
  grep -Eq '^CREATE TABLE domain\.domain_events \($' "$OUTBOX_UP" || postgres_test_fail "000008 up must create domain.domain_events"
  grep -Eq '^CREATE TABLE domain\.transactional_outbox \($' "$OUTBOX_UP" || postgres_test_fail "000008 up must create domain.transactional_outbox"
  grep -Eq '^CREATE TABLE domain\.outbox_delivery_attempts \($' "$OUTBOX_UP" || postgres_test_fail "000008 up must create domain.outbox_delivery_attempts"
  grep -Eq '^CREATE TRIGGER domain_events_immutable_guard$' "$OUTBOX_UP" || postgres_test_fail "000008 up must guard immutable Domain Events"
  grep -Eq '^CREATE TRIGGER transactional_outbox_lifecycle_guard$' "$OUTBOX_UP" || postgres_test_fail "000008 up must guard Outbox identity and policy facts"
  grep -Eq '^CREATE TRIGGER outbox_delivery_attempts_lifecycle_guard$' "$OUTBOX_UP" || postgres_test_fail "000008 up must guard Attempt identity and terminal evidence"
  grep -Eq '^DROP TABLE domain\.outbox_delivery_attempts;$' "$OUTBOX_DOWN" || postgres_test_fail "000008 down must drop attempts exactly"
  grep -Eq '^DROP TABLE domain\.transactional_outbox;$' "$OUTBOX_DOWN" || postgres_test_fail "000008 down must drop entries exactly"
  grep -Eq '^DROP TABLE domain\.domain_events;$' "$OUTBOX_DOWN" || postgres_test_fail "000008 down must drop events exactly"
  grep -Eq '^CREATE TYPE domain\.transactional_outbox_claim_result AS \($' "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "000009 up must create the digest-safe claim result type"
  grep -Eq '^CREATE FUNCTION domain\.claim_transactional_outbox_batch\($' "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "000009 up must create ClaimBatch"
  grep -Eq '^CREATE FUNCTION domain\.renew_transactional_outbox_claim\($' "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "000009 up must create RenewClaim"
  grep -Eq '^CREATE FUNCTION domain\.acknowledge_transactional_outbox_published\($' "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "000009 up must create AcknowledgePublished"
  grep -Eq '^CREATE FUNCTION domain\.record_transactional_outbox_publish_failure\($' "$OUTBOX_WORKER_OPS_UP" || postgres_test_fail "000009 up must create RecordPublishFailure"
  if grep -Eiq 'CREATE[[:space:]]+EXTENSION|DROP[[:space:]]+EXTENSION' "$OUTBOX_WORKER_OPS_UP" "$OUTBOX_WORKER_OPS_DOWN"; then
    postgres_test_fail "000009 must not create or drop the deployment-owned pgcrypto extension"
  fi
  if grep -Eiq 'claim_token_digest' "$OUTBOX_WORKER_QUERY"; then
    postgres_test_fail "000009 Worker query surface exposes stored claim-token digests"
  fi
  if grep -Eiq '(FROM|JOIN|UPDATE|INTO|DELETE[[:space:]]+FROM)[[:space:]]+domain\.(domain_events|transactional_outbox|outbox_delivery_attempts)' "$OUTBOX_WORKER_QUERY"; then
    postgres_test_fail "000009 Worker query surface bypasses reviewed database functions"
  fi
  if grep -Eiq 'claim_token_digest|UPDATE[[:space:]]+domain\.(domain_events|transactional_outbox|outbox_delivery_attempts)|DELETE[[:space:]]+FROM[[:space:]]+domain\.(domain_events|transactional_outbox|outbox_delivery_attempts)' "$OUTBOX_CORE_QUERY"; then
    postgres_test_fail "000008 Core query surface exposes claim digests or generic mutation"
  fi
  if grep -REiq 'claim_token_digest|ClaimTokenDigest' "$CORE_DBGEN_DIR"; then
    postgres_test_fail "generated Core surface exposes claim-token digest storage"
  fi
  if grep -REiq 'claim_token_digest|ClaimTokenDigest' "$WORKER_DBGEN_DIR"; then
    postgres_test_fail "generated Worker surface exposes claim-token digest storage"
  fi
  grep -Eq '^CREATE TABLE domain\.audit_events \($' "$AUDIT_EVENT_UP" || postgres_test_fail "000010 up must create domain.audit_events"
  grep -Eq '^CREATE TABLE domain\.audit_tenant_heads \($' "$AUDIT_EVENT_UP" || postgres_test_fail "000010 up must create domain.audit_tenant_heads"
  grep -Eq '^CREATE TRIGGER audit_events_append_guard$' "$AUDIT_EVENT_UP" || postgres_test_fail "000010 must guard database-owned append slots"
  grep -Eq '^CREATE TRIGGER audit_events_immutable_guard$' "$AUDIT_EVENT_UP" || postgres_test_fail "000010 must make Audit Events immutable"
  grep -Eq '^CREATE CONSTRAINT TRIGGER audit_events_covered_by_head_at_commit$' "$AUDIT_EVENT_UP" || postgres_test_fail "000010 must defer final Tenant-head coverage"
  grep -Eq '^DROP TABLE domain\.audit_tenant_heads;$' "$AUDIT_EVENT_DOWN" || postgres_test_fail "000010 down must drop Tenant heads exactly"
  grep -Eq '^DROP TABLE domain\.audit_events;$' "$AUDIT_EVENT_DOWN" || postgres_test_fail "000010 down must drop Audit Events exactly"
  if grep -Eiq '(payload|metadata|details|diagnostic|message_text|file_path|workspace_path)[[:space:]]' "$AUDIT_EVENT_UP"; then
    postgres_test_fail "000010 contains a forbidden arbitrary-data escape hatch"
  fi
  if grep -Eiq 'UPDATE[[:space:]]+domain\.audit_events|DELETE[[:space:]]+FROM[[:space:]]+domain\.audit_events' "$AUDIT_EVENT_CORE_QUERY"; then
    postgres_test_fail "000010 Core query surface exposes generic Audit mutation"
  fi
  grep -Eq '^CREATE TABLE domain\.conversation_sequence_heads \($' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must create domain.conversation_sequence_heads"
  grep -Eq '^CREATE TABLE domain\.channel_events \($' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must create domain.channel_events"
  grep -Eq '^CREATE TABLE domain\.send_commands \($' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must create domain.send_commands"
  grep -Eq '^CREATE TRIGGER conversation_sequence_heads_lifecycle_guard$' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must guard sequence head advancement"
  grep -Eq '^CREATE TRIGGER channel_events_immutable_guard$' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must make channel events immutable"
  grep -Eq '^CREATE TRIGGER send_commands_immutable_guard$' "$CHANNEL_EVENT_UP" || postgres_test_fail "000011 up must make send command bindings immutable"
  grep -Eq '^DROP TABLE domain\.send_commands;$' "$CHANNEL_EVENT_DOWN" || postgres_test_fail "000011 down must drop send commands exactly"
  grep -Eq '^DROP TABLE domain\.channel_events;$' "$CHANNEL_EVENT_DOWN" || postgres_test_fail "000011 down must drop channel events exactly"
  grep -Eq '^DROP TABLE domain\.conversation_sequence_heads;$' "$CHANNEL_EVENT_DOWN" || postgres_test_fail "000011 down must drop sequence heads exactly"
  if grep -Eiq 'UPDATE[[:space:]]+domain\.(channel_events|send_commands)|DELETE[[:space:]]+FROM[[:space:]]+domain\.(channel_events|send_commands|conversation_sequence_heads)' "$CHANNEL_EVENT_CORE_QUERY"; then
    postgres_test_fail "000011 Core query surface exposes generic event or binding mutation"
  fi
  grep -Eq '^CREATE TABLE domain\.sync_cursors \($' "$SYNC_CURSOR_UP" || postgres_test_fail "000012 up must create domain.sync_cursors"
  grep -Eq '^CREATE TRIGGER sync_cursors_lifecycle_guard$' "$SYNC_CURSOR_UP" || postgres_test_fail "000012 up must guard cursor regression and identity"
  grep -Eq '^DROP TABLE domain\.sync_cursors;$' "$SYNC_CURSOR_DOWN" || postgres_test_fail "000012 down must drop sync cursors exactly"
  grep -Eq '^DROP FUNCTION domain\.enforce_sync_cursor_lifecycle\(\);$' "$SYNC_CURSOR_DOWN" || postgres_test_fail "000012 down must drop the cursor lifecycle function exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.sync_cursors' "$SYNC_CURSOR_CORE_QUERY"; then
    postgres_test_fail "000012 Core query surface exposes cursor deletion"
  fi
  grep -Eq '^CREATE TABLE domain\.tasks \($' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must create domain.tasks"
  grep -Eq '^CREATE TABLE domain\.task_context_manifests \($' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must create domain.task_context_manifests"
  grep -Eq '^CREATE TABLE domain\.task_participants \($' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must create domain.task_participants"
  grep -Eq '^CREATE UNIQUE INDEX task_participants_one_owner$' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must enforce single OWNER participant"
  grep -Eq '^CREATE UNIQUE INDEX task_participants_one_assignee$' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must enforce single Agent ASSIGNEE participant"
  grep -Eq '^CREATE CONSTRAINT TRIGGER tasks_participants_sealed_at_commit$' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must defer Task participant sealing validation until commit"
  grep -Eq '^CREATE TRIGGER task_context_manifests_immutable_guard$' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must make Context Manifests immutable"
  grep -Eq '^CREATE TRIGGER task_participants_append_only_during_creation$' "$TASK_PARENT_UP" || postgres_test_fail "000013 up must make Task participants append-only during creation"
  grep -Eq '^DROP TABLE domain\.task_participants;$' "$TASK_PARENT_DOWN" || postgres_test_fail "000013 down must drop domain.task_participants exactly"
  grep -Eq '^DROP TABLE domain\.task_context_manifests;$' "$TASK_PARENT_DOWN" || postgres_test_fail "000013 down must drop domain.task_context_manifests exactly"
  grep -Eq '^DROP TABLE domain\.tasks;$' "$TASK_PARENT_DOWN" || postgres_test_fail "000013 down must drop domain.tasks exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.(tasks|task_context_manifests|task_participants)|UPDATE[[:space:]]+domain\.(task_context_manifests|task_participants)' "$TASK_PARENT_CORE_QUERY"; then
    postgres_test_fail "000013 Core query surface exposes forbidden Task parent mutation or deletion"
  fi
  grep -Eq '^CREATE TABLE domain\.task_runs \($' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must create domain.task_runs"
  grep -Eq '^CREATE UNIQUE INDEX task_runs_one_live_per_task$' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must enforce at most one live Run per Task"
  grep -Eq '^CREATE TABLE domain\.run_execution_leases \($' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must create domain.run_execution_leases"
  grep -Eq '^CREATE TABLE domain\.run_cancellation_intents \($' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must create domain.run_cancellation_intents"
  grep -Eq '^CREATE TABLE domain\.run_safety_barriers \($' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must create domain.run_safety_barriers"
  grep -Eq '^CREATE UNIQUE INDEX run_safety_barriers_one_active_per_task$' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must enforce single active safety barrier per Task"
  grep -Eq '^CREATE TABLE domain\.run_events \($' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must create domain.run_events"
  grep -Eq '^CREATE TRIGGER run_events_immutable_guard$' "$TASK_RUN_BARRIER_UP" || postgres_test_fail "000014 up must make RunEvents immutable"
  grep -Eq '^DROP TABLE domain\.run_events;$' "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "000014 down must drop domain.run_events exactly"
  grep -Eq '^DROP TABLE domain\.run_safety_barriers;$' "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "000014 down must drop domain.run_safety_barriers exactly"
  grep -Eq '^DROP TABLE domain\.run_cancellation_intents;$' "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "000014 down must drop domain.run_cancellation_intents exactly"
  grep -Eq '^DROP TABLE domain\.run_execution_leases;$' "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "000014 down must drop domain.run_execution_leases exactly"
  grep -Eq '^DROP TABLE domain\.task_runs;$' "$TASK_RUN_BARRIER_DOWN" || postgres_test_fail "000014 down must drop domain.task_runs exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.(task_runs|run_execution_leases|run_cancellation_intents|run_safety_barriers|run_events)|UPDATE[[:space:]]+domain\.run_events' "$TASK_RUN_CORE_QUERY"; then
    postgres_test_fail "000014 Core query surface exposes forbidden Run/Event deletion or mutation"
  fi
  grep -Eq '^CREATE TABLE domain\.run_approvals \($' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must create domain.run_approvals"
  grep -Eq '^CREATE UNIQUE INDEX run_approvals_one_active_action_per_run$' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must enforce at most one active action per Run"
  grep -Eq '^CREATE TABLE domain\.run_approval_eligible_approvers \($' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must create domain.run_approval_eligible_approvers"
  grep -Eq '^CREATE CONSTRAINT TRIGGER run_approvals_eligible_approvers_sealed_at_commit$' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must defer eligible approver sealing until commit"
  grep -Eq '^CREATE TABLE domain\.run_capability_grants \($' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must create domain.run_capability_grants"
  grep -Eq '^CREATE TABLE domain\.task_command_receipts \($' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must create domain.task_command_receipts"
  grep -Eq '^CREATE TABLE domain\.run_producer_receipts \($' "$APPROVAL_RECEIPTS_UP" || postgres_test_fail "000015 up must create domain.run_producer_receipts"
  grep -Eq '^DROP TABLE domain\.run_producer_receipts;$' "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "000015 down must drop domain.run_producer_receipts exactly"
  grep -Eq '^DROP TABLE domain\.task_command_receipts;$' "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "000015 down must drop domain.task_command_receipts exactly"
  grep -Eq '^DROP TABLE domain\.run_capability_grants;$' "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "000015 down must drop domain.run_capability_grants exactly"
  grep -Eq '^DROP TABLE domain\.run_approval_eligible_approvers;$' "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "000015 down must drop domain.run_approval_eligible_approvers exactly"
  grep -Eq '^DROP TABLE domain\.run_approvals;$' "$APPROVAL_RECEIPTS_DOWN" || postgres_test_fail "000015 down must drop domain.run_approvals exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.(run_approvals|run_approval_eligible_approvers|run_capability_grants|task_command_receipts|run_producer_receipts)|UPDATE[[:space:]]+domain\.run_approval_eligible_approvers' "$RUN_APPROVAL_CORE_QUERY"; then
    postgres_test_fail "000015 Core query surface exposes forbidden Approval/Grant/Receipt deletion or snapshot mutation"
  fi
  verify_000016_static_contract
  for down_migration in "$DB_DIR"/migrations/*.down.sql; do
    if grep -Eiq '(^|[^[:alnum:]_])CASCADE([^[:alnum:]_]|$)' "$down_migration"; then
      postgres_test_fail "down migration must not use CASCADE: $(basename "$down_migration")"
    fi
  done
  if grep -Eiq 'CREATE[[:space:]]+((UNIQUE[[:space:]]+)?INDEX([[:space:]]+CONCURRENTLY)?|SCHEMA|TABLE|TYPE|FUNCTION|TRIGGER)[[:space:]]+IF[[:space:]]+NOT[[:space:]]+EXISTS' "$DB_DIR"/migrations/*.sql; then
    postgres_test_fail "versioned migrations must fail on an unexpected existing object"
  fi
  if grep -Eiq 'DROP[[:space:]]+(SCHEMA|TABLE|TYPE|FUNCTION|TRIGGER|INDEX)[[:space:]]+IF[[:space:]]+EXISTS' "$DB_DIR"/migrations/*.sql; then
    postgres_test_fail "versioned migrations must fail on an unexpectedly missing object"
  fi
  if grep -Eq '^(BEGIN|COMMIT);$' "$DB_DIR"/migrations/*.up.sql; then
    postgres_test_fail "up migration transactions are owned by Atlas"
  fi
}

verify_static_contract

if test "${1:-}" = "--static"; then
  printf '%s\n' "migration static contract passed"
  exit 0
fi

postgres_test_start migration
psql_test --command='CREATE EXTENSION pgcrypto'

apply_up_migrations() {
  psql_test --file="$FOUNDATION_UP"
  psql_test --file="$ORGANIZATION_UP"
  psql_test --file="$MEMBER_UP"
  psql_test --file="$SPACE_UP"
  psql_test --file="$CHANNEL_DM_UP"
  psql_test --file="$CHANNEL_MEMBERSHIP_UP"
  psql_test --file="$RESOURCE_ACL_UP"
  psql_test --file="$OUTBOX_UP"
  psql_test --file="$OUTBOX_WORKER_OPS_UP"
  psql_test --file="$AUDIT_EVENT_UP"
  psql_test --file="$CHANNEL_EVENT_UP"
  psql_test --file="$SYNC_CURSOR_UP"
  psql_test --file="$TASK_PARENT_UP"
  psql_test --file="$TASK_RUN_BARRIER_UP"
  psql_test --file="$APPROVAL_RECEIPTS_UP"
  psql_test --file="$RUNTIME_CONTROL_STREAM_UP"
}

apply_down_migrations() {
  psql_test --file="$RUNTIME_CONTROL_STREAM_DOWN"
  psql_test --file="$APPROVAL_RECEIPTS_DOWN"
  psql_test --file="$TASK_RUN_BARRIER_DOWN"
  psql_test --file="$TASK_PARENT_DOWN"
  psql_test --file="$SYNC_CURSOR_DOWN"
  psql_test --file="$CHANNEL_EVENT_DOWN"
  psql_test --file="$AUDIT_EVENT_DOWN"
  psql_test --file="$OUTBOX_WORKER_OPS_DOWN"
  psql_test --file="$OUTBOX_DOWN"
  psql_test --file="$RESOURCE_ACL_DOWN"
  psql_test --file="$CHANNEL_MEMBERSHIP_DOWN"
  psql_test --file="$CHANNEL_DM_DOWN"
  psql_test --file="$SPACE_DOWN"
  psql_test --file="$MEMBER_DOWN"
  psql_test --file="$ORGANIZATION_DOWN"
  psql_test --file="$FOUNDATION_DOWN"
}

dump_domain_schema() {
  if "$PG_DUMP" --help | grep -Fq -- '--restrict-key'; then
    "$PG_DUMP" --schema-only --schema=domain --no-owner --no-privileges \
      --restrict-key=threadlinemigrationroundtrip "$test_db"
    return
  fi
  "$PG_DUMP" --schema-only --schema=domain --no-owner --no-privileges "$test_db"
}

schema_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM pg_namespace WHERE nspname = 'domain'")
test "$schema_count" = "0" || postgres_test_fail "disposable database is not clean"

apply_up_migrations
dump_domain_schema >"$temp_dir/first.sql"

psql_test --command="
  INSERT INTO domain.organizations (tenant_id, display_name, state, policy_version)
  VALUES ('tenant-acl-roundtrip-synthetic', 'ACL Roundtrip Synthetic', 1, 'policy-acl-roundtrip-v1')
"
psql_test --file="$OUTBOX_WORKER_OPS_DOWN"
psql_test --file="$OUTBOX_DOWN"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000008 down changed data owned by a prior migration"
psql_test --file="$OUTBOX_UP"
psql_test --file="$OUTBOX_WORKER_OPS_UP"
psql_test --file="$OUTBOX_WORKER_OPS_DOWN"
psql_test --file="$OUTBOX_DOWN"
psql_test --file="$RESOURCE_ACL_DOWN"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000007 down changed data owned by a prior migration"
psql_test --file="$RESOURCE_ACL_UP"
psql_test --file="$OUTBOX_UP"
psql_test --file="$OUTBOX_WORKER_OPS_UP"
psql_test --file="$RUNTIME_CONTROL_STREAM_DOWN"
psql_test --file="$APPROVAL_RECEIPTS_DOWN"
psql_test --file="$TASK_RUN_BARRIER_DOWN"
psql_test --file="$TASK_PARENT_DOWN"
psql_test --file="$SYNC_CURSOR_DOWN"
psql_test --file="$CHANNEL_EVENT_DOWN"
psql_test --file="$AUDIT_EVENT_DOWN"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000010 down changed data owned by a prior migration"
psql_test --file="$AUDIT_EVENT_UP"
psql_test --file="$CHANNEL_EVENT_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000011 up changed data owned by a prior migration"
psql_test --file="$SYNC_CURSOR_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000012 up changed data owned by a prior migration"
psql_test --file="$TASK_PARENT_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000013 up changed data owned by a prior migration"
psql_test --file="$TASK_RUN_BARRIER_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000014 up changed data owned by a prior migration"
psql_test --file="$APPROVAL_RECEIPTS_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000015 up changed data owned by a prior migration"
psql_test --file="$RUNTIME_CONTROL_STREAM_UP"
roundtrip_tenant_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"
)
test "$roundtrip_tenant_count" = "1" || postgres_test_fail "000016 up changed data owned by a prior migration"
psql_test --command="DELETE FROM domain.organizations WHERE tenant_id = 'tenant-acl-roundtrip-synthetic'"

apply_down_migrations
schema_count=$(psql_test --tuples-only --no-align --command="SELECT count(*) FROM pg_namespace WHERE nspname = 'domain'")
test "$schema_count" = "0" || postgres_test_fail "down migration did not remove schema domain"

apply_up_migrations
dump_domain_schema >"$temp_dir/second.sql"
cmp -s "$temp_dir/first.sql" "$temp_dir/second.sql" || postgres_test_fail "up migrations produced different schemas"

psql_test --file="$RUNTIME_CONTROL_STREAM_DOWN"
psql_test --file="$APPROVAL_RECEIPTS_DOWN"
psql_test --file="$TASK_RUN_BARRIER_DOWN"
psql_test --file="$TASK_PARENT_DOWN"
psql_test --file="$SYNC_CURSOR_DOWN"
psql_test --file="$CHANNEL_EVENT_DOWN"
psql_test --file="$AUDIT_EVENT_DOWN"
psql_test --file="$OUTBOX_WORKER_OPS_DOWN"
psql_test --file="$OUTBOX_DOWN"
psql_test --file="$RESOURCE_ACL_DOWN"
psql_test --file="$CHANNEL_MEMBERSHIP_DOWN"
psql_test --file="$CHANNEL_DM_DOWN"
psql_test --file="$SPACE_DOWN"
psql_test --file="$MEMBER_DOWN"
psql_test --file="$ORGANIZATION_DOWN"
psql_test --command='CREATE TABLE domain.down_guard (marker integer NOT NULL)'
if psql_test --file="$FOUNDATION_DOWN" >"$temp_dir/down.out" 2>"$temp_dir/down.err"; then
  postgres_test_fail "down unexpectedly removed a non-empty schema"
fi
guard_count=$(
  psql_test --tuples-only --no-align \
    --command="SELECT count(*) FROM domain.down_guard"
)
test "$guard_count" = "0" || postgres_test_fail "unexpected guard table contents"
psql_test --command='DROP TABLE domain.down_guard'
psql_test --file="$FOUNDATION_DOWN"

postgres_test_finish "migration round trip passed"
