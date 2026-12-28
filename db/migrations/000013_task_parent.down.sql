BEGIN;

DROP TABLE domain.task_participants;
DROP TABLE domain.task_context_manifests;
DROP TABLE domain.tasks;
DROP FUNCTION domain.enforce_task_participants_append_only();
DROP FUNCTION domain.enforce_task_context_manifest_immutability();
DROP FUNCTION domain.enforce_task_context_manifest_creation();
DROP FUNCTION domain.require_task_participants_sealed();
DROP FUNCTION domain.enforce_task_lifecycle();
DROP FUNCTION domain.enforce_task_creation();

COMMIT;
