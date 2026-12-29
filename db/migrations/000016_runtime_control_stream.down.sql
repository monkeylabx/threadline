BEGIN;

DROP TRIGGER runtime_run_dispatches_invalidate_on_never_admitted_cancel
  ON domain.run_cancellation_intents;
DROP TABLE domain.runtime_control_ack_receipts;
DROP TABLE domain.runtime_control_envelopes;
DROP TABLE domain.runtime_run_dispatches;
DROP TABLE domain.runtime_control_run_reservations;
DROP TABLE domain.runtime_control_streams;
DROP FUNCTION domain.enforce_runtime_control_ack_receipt_lifecycle();
DROP FUNCTION domain.enforce_runtime_control_ack_receipt_insert();
DROP FUNCTION domain.purge_checkpointed_runtime_control_prefix(text, text, bigint, bigint);
DROP FUNCTION domain.enforce_runtime_control_envelope_lifecycle();
DROP FUNCTION domain.prepare_runtime_control_envelope_append();
DROP FUNCTION domain.charge_runtime_control_envelope_slot(text, text, bigint, text, text, bigint, smallint, smallint);
DROP FUNCTION domain.invalidate_dispatches_on_never_admitted_cancel();
DROP FUNCTION domain.enforce_runtime_run_dispatch_lifecycle();
DROP FUNCTION domain.enforce_runtime_run_dispatch_insert();
DROP FUNCTION domain.enforce_runtime_control_run_reservation_lifecycle();
DROP FUNCTION domain.verify_run_ready_for_reservation_release(text, text, text);
DROP FUNCTION domain.enforce_runtime_control_run_reservation_insert();
DROP FUNCTION domain.lock_for_reservation_release(text, text, bigint, text);
DROP FUNCTION domain.require_runtime_control_stream_head_covered();
DROP FUNCTION domain.enforce_runtime_control_stream_lifecycle();
DROP FUNCTION domain.enforce_runtime_control_stream_creation();
DROP FUNCTION domain.control_envelope_hint_is_valid(
  smallint, text, text, bigint, timestamp with time zone,
  text, smallint, text, bigint, bigint, text, timestamp with time zone,
  smallint, text, text, text, bigint, smallint, text, timestamp with time zone,
  smallint, text, text, smallint, text, timestamp with time zone
);

COMMIT;
