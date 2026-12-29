BEGIN;

DROP TABLE domain.run_events;
DROP TABLE domain.run_safety_barriers;
DROP TABLE domain.run_cancellation_intents;
DROP TABLE domain.run_execution_leases;
DROP TABLE domain.task_runs;
DROP FUNCTION domain.enforce_run_event_immutability();
DROP FUNCTION domain.prepare_run_event_append();
DROP FUNCTION domain.enforce_run_safety_barrier_lifecycle();
DROP FUNCTION domain.enforce_run_cancellation_intent_lifecycle();
DROP FUNCTION domain.enforce_run_execution_lease_lifecycle();
DROP FUNCTION domain.require_task_run_event_head_covered();
DROP FUNCTION domain.enforce_task_run_lifecycle();
DROP FUNCTION domain.enforce_task_run_creation();
DROP FUNCTION domain.task_operation_id_is_valid(text);
DROP FUNCTION domain.task_control_id_is_valid(text);

COMMIT;
