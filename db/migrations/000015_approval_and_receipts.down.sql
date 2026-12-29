BEGIN;

DROP TABLE domain.run_producer_receipts;
DROP TABLE domain.task_command_receipts;
DROP TABLE domain.run_capability_grants;
DROP TABLE domain.run_approval_eligible_approvers;
ALTER TABLE domain.run_safety_barriers
  DROP CONSTRAINT run_safety_barriers_source_approval_fk;
ALTER TABLE domain.run_cancellation_intents
  DROP CONSTRAINT run_cancellation_intents_source_approval_fk;
DROP TABLE domain.run_approvals;
DROP FUNCTION domain.enforce_run_producer_receipt_lifecycle();
DROP FUNCTION domain.enforce_task_command_receipt_lifecycle();
DROP FUNCTION domain.enforce_run_capability_grant_lifecycle();
DROP FUNCTION domain.enforce_run_approval_eligible_approvers_append_only();
DROP FUNCTION domain.require_run_approval_eligible_approvers_sealed();
DROP FUNCTION domain.enforce_run_approval_lifecycle();
DROP FUNCTION domain.enforce_run_approval_creation();
DROP FUNCTION domain.scope_list_is_canonical(text[]);
DROP FUNCTION domain.capability_list_is_canonical(smallint[]);

COMMIT;
