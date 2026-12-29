# Sourced by migration_roundtrip.sh for 000016/000017 static contract assertions.

verify_runtime_control_migrations_static_contract() {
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

  test -f "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "missing 000017 up migration"
  test -f "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "missing 000017 down migration"
  test -f "$RUNTIME_RECONCILIATION_CORE_QUERY" || postgres_test_fail "missing 000017 reconciliation query surface"
  test -f "$RUNTIME_AUTHORITY_RECEIPT_CORE_QUERY" || postgres_test_fail "missing 000017 authority receipt query surface"
  grep -Eq '^CREATE TABLE domain\.runtime_reconciliation_assignments \($' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must create domain.runtime_reconciliation_assignments"
  grep -Eq '^CREATE TABLE domain\.runtime_reconciliation_credential_ledger \($' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must create domain.runtime_reconciliation_credential_ledger"
  grep -Eq '^CREATE TABLE domain\.run_cleanup_evidences \($' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must create domain.run_cleanup_evidences"
  grep -Eq '^CREATE TABLE domain\.run_safety_barrier_resolutions \($' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must create domain.run_safety_barrier_resolutions"
  grep -Eq '^CREATE TABLE domain\.runtime_authority_receipts \($' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must create domain.runtime_authority_receipts"
  grep -Eq '^CREATE CONSTRAINT TRIGGER run_safety_barrier_resolutions_applied_at_commit$' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" || postgres_test_fail "000017 up must defer atomic barrier clearance verification until commit"
  grep -Eq '^  DROP CONSTRAINT run_safety_barriers_clearance_resolution_fk;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop run_safety_barriers_clearance_resolution_fk exactly"
  grep -Eq '^DROP TABLE domain\.runtime_authority_receipts;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop domain.runtime_authority_receipts exactly"
  grep -Eq '^DROP TABLE domain\.run_safety_barrier_resolutions;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop domain.run_safety_barrier_resolutions exactly"
  grep -Eq '^DROP TABLE domain\.run_cleanup_evidences;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop domain.run_cleanup_evidences exactly"
  grep -Eq '^DROP TABLE domain\.runtime_reconciliation_credential_ledger;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop domain.runtime_reconciliation_credential_ledger exactly"
  grep -Eq '^DROP TABLE domain\.runtime_reconciliation_assignments;$' "$RUNTIME_RECONCILIATION_RECEIPTS_DOWN" || postgres_test_fail "000017 down must drop domain.runtime_reconciliation_assignments exactly"
  if grep -Eiq 'DELETE[[:space:]]+FROM[[:space:]]+domain\.(runtime_reconciliation_assignments|runtime_reconciliation_credential_ledger|run_cleanup_evidences|run_safety_barrier_resolutions|runtime_authority_receipts)|UPDATE[[:space:]]+domain\.(runtime_reconciliation_credential_ledger|run_cleanup_evidences|run_safety_barrier_resolutions)|bearer_token|raw_credential' "$RUNTIME_RECONCILIATION_RECEIPTS_UP" "$RUNTIME_RECONCILIATION_CORE_QUERY" "$RUNTIME_AUTHORITY_RECEIPT_CORE_QUERY"; then
    postgres_test_fail "000017 exposes forbidden reconciliation deletion, append-only mutation, or raw credential storage"
  fi
}
