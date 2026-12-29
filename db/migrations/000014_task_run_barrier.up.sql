CREATE FUNCTION domain.task_control_id_is_valid(identifier text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    identifier IS NOT NULL
    AND identifier <> ''
    AND identifier = btrim(identifier)
    AND octet_length(identifier) <= 128
    AND identifier !~ '[[:cntrl:]]'
    AND identifier !~ '^[[:space:]]|[[:space:]]$'
$$;

CREATE FUNCTION domain.task_operation_id_is_valid(operation_id text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    operation_id IS NOT NULL
    AND octet_length(operation_id) BETWEEN 1 AND 128
    AND operation_id ~ '^[!-~]+$'
$$;

CREATE TABLE domain.task_runs (
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  task_id text NOT NULL,
  attempt integer NOT NULL,
  state smallint NOT NULL,
  control_revision bigint NOT NULL DEFAULT 1,
  agent_actor_type smallint NOT NULL,
  agent_actor_id text NOT NULL,
  target_runtime_id text NOT NULL,
  target_runtime_generation bigint NOT NULL,
  execution_device_id text NOT NULL,
  owner_generation bigint NOT NULL DEFAULT 1,
  run_fence bigint NOT NULL,
  ever_admitted boolean NOT NULL DEFAULT FALSE,
  capability_grant_id text,
  context_manifest_id text NOT NULL,
  context_manifest_version bigint NOT NULL,
  pinned_route_id text NOT NULL,
  pinned_route_revision bigint NOT NULL,
  policy_version text NOT NULL,
  failure_reason text,
  usage_input_tokens bigint,
  usage_output_tokens bigint,
  usage_cost_minor_units bigint,
  usage_currency_code text,
  usage_model_id text,
  usage_model_version text,
  usage_wall_clock_millis bigint,
  last_event_sequence bigint NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  admitted_at timestamp with time zone,
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  PRIMARY KEY (tenant_id, run_id),
  CONSTRAINT task_runs_task_run_unique
    UNIQUE (tenant_id, task_id, run_id),
  CONSTRAINT task_runs_task_attempt_unique
    UNIQUE (tenant_id, task_id, attempt),
  CONSTRAINT task_runs_organization_fk
    FOREIGN KEY (tenant_id)
      REFERENCES domain.organizations (tenant_id),
  CONSTRAINT task_runs_task_fk
    FOREIGN KEY (tenant_id, task_id)
      REFERENCES domain.tasks (tenant_id, task_id),
  CONSTRAINT task_runs_pinned_manifest_fk
    FOREIGN KEY (tenant_id, task_id, context_manifest_id, context_manifest_version)
      REFERENCES domain.task_context_manifests (tenant_id, task_id, context_manifest_id, manifest_version),
  CONSTRAINT task_runs_agent_member_fk
    FOREIGN KEY (tenant_id, agent_actor_type, agent_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT task_runs_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(agent_actor_id)
      AND domain.task_control_id_is_valid(target_runtime_id)
      AND domain.task_control_id_is_valid(execution_device_id)
      AND domain.task_control_id_is_valid(context_manifest_id)
      AND domain.task_control_id_is_valid(pinned_route_id)
      AND domain.task_control_id_is_valid(policy_version)
      AND (capability_grant_id IS NULL OR domain.task_control_id_is_valid(capability_grant_id))
      AND (failure_reason IS NULL OR domain.task_control_id_is_valid(failure_reason))
    ),
  CONSTRAINT task_runs_agent_is_agent_actor
    CHECK (agent_actor_type = 2),
  CONSTRAINT task_runs_attempt_positive
    CHECK (attempt > 0),
  CONSTRAINT task_runs_state_known
    CHECK (state IN (1, 2, 3, 4, 5, 6, 7)),
  CONSTRAINT task_runs_revisions_positive
    CHECK (
      control_revision > 0
      AND target_runtime_generation > 0
      AND owner_generation > 0
      AND run_fence > 0
      AND context_manifest_version > 0
      AND pinned_route_revision > 0
      AND last_event_sequence >= 0
    ),
  CONSTRAINT task_runs_admission_timestamps_consistent
    CHECK (
      (NOT ever_admitted AND admitted_at IS NULL AND started_at IS NULL)
      OR (ever_admitted AND admitted_at IS NOT NULL)
    ),
  CONSTRAINT task_runs_terminal_fields_consistent
    CHECK (
      (state IN (1, 2, 3, 4) AND finished_at IS NULL)
      OR (state = 5 AND ever_admitted AND finished_at IS NOT NULL AND failure_reason IS NULL)
      OR (state = 6 AND finished_at IS NOT NULL AND failure_reason IS NOT NULL)
      OR (state = 7 AND finished_at IS NOT NULL)
    ),
  CONSTRAINT task_runs_failure_reason_allowed_states
    CHECK (failure_reason IS NULL OR state IN (4, 6)),
  CONSTRAINT task_runs_usage_consistent
    CHECK (
      (
        usage_input_tokens IS NULL
        AND usage_output_tokens IS NULL
        AND usage_cost_minor_units IS NULL
        AND usage_currency_code IS NULL
        AND usage_model_id IS NULL
        AND usage_model_version IS NULL
        AND usage_wall_clock_millis IS NULL
      )
      OR
      (
        state IN (5, 6, 7)
        AND usage_input_tokens IS NOT NULL AND usage_input_tokens >= 0
        AND usage_output_tokens IS NOT NULL AND usage_output_tokens >= 0
        AND usage_cost_minor_units IS NOT NULL
        AND usage_currency_code IS NOT NULL AND domain.task_control_id_is_valid(usage_currency_code)
        AND usage_model_id IS NOT NULL AND domain.task_control_id_is_valid(usage_model_id)
        AND usage_model_version IS NOT NULL AND domain.task_control_id_is_valid(usage_model_version)
        AND usage_wall_clock_millis IS NOT NULL AND usage_wall_clock_millis >= 0
      )
    )
);

CREATE UNIQUE INDEX task_runs_one_live_per_task
ON domain.task_runs (tenant_id, task_id)
WHERE state IN (1, 2, 3, 4);

CREATE TABLE domain.run_execution_leases (
  tenant_id text NOT NULL,
  lease_id text NOT NULL,
  run_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  device_id text NOT NULL,
  agent_actor_type smallint NOT NULL,
  agent_actor_id text NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  state smallint NOT NULL,
  issued_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp with time zone NOT NULL,
  ended_at timestamp with time zone,
  PRIMARY KEY (tenant_id, lease_id),
  CONSTRAINT run_execution_leases_run_lease_unique
    UNIQUE (tenant_id, run_id, lease_id),
  CONSTRAINT run_execution_leases_owner_generation_unique
    UNIQUE (tenant_id, run_id, owner_generation),
  CONSTRAINT run_execution_leases_run_fence_unique
    UNIQUE (tenant_id, run_id, run_fence),
  CONSTRAINT run_execution_leases_run_fk
    FOREIGN KEY (tenant_id, run_id)
      REFERENCES domain.task_runs (tenant_id, run_id),
  CONSTRAINT run_execution_leases_agent_member_fk
    FOREIGN KEY (tenant_id, agent_actor_type, agent_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_execution_leases_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(lease_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(agent_actor_id)
    ),
  CONSTRAINT run_execution_leases_agent_is_agent_actor
    CHECK (agent_actor_type = 2),
  CONSTRAINT run_execution_leases_generations_positive
    CHECK (
      runtime_generation > 0
      AND owner_generation > 0
      AND run_fence > 0
    ),
  CONSTRAINT run_execution_leases_state_known
    CHECK (state IN (1, 2, 3)),
  CONSTRAINT run_execution_leases_expiry_order
    CHECK (expires_at > issued_at),
  CONSTRAINT run_execution_leases_ended_consistent
    CHECK (
      (state = 1 AND ended_at IS NULL)
      OR (state IN (2, 3) AND ended_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX run_execution_leases_one_active_per_run
ON domain.run_execution_leases (tenant_id, run_id)
WHERE state = 1;

CREATE TABLE domain.run_cancellation_intents (
  tenant_id text NOT NULL,
  cancellation_intent_id text NOT NULL,
  run_id text NOT NULL,
  cause smallint NOT NULL,
  intent_version bigint NOT NULL DEFAULT 1,
  disposition smallint NOT NULL,
  requested_by_actor_type smallint NOT NULL,
  requested_by_actor_id text NOT NULL,
  source_approval_id text,
  requested_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmed_at timestamp with time zone,
  PRIMARY KEY (tenant_id, cancellation_intent_id),
  CONSTRAINT run_cancellation_intents_one_per_run
    UNIQUE (tenant_id, run_id),
  CONSTRAINT run_cancellation_intents_run_intent_unique
    UNIQUE (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT run_cancellation_intents_run_fk
    FOREIGN KEY (tenant_id, run_id)
      REFERENCES domain.task_runs (tenant_id, run_id),
  CONSTRAINT run_cancellation_intents_requester_member_fk
    FOREIGN KEY (tenant_id, requested_by_actor_type, requested_by_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_cancellation_intents_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(cancellation_intent_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(requested_by_actor_id)
      AND (source_approval_id IS NULL OR domain.task_control_id_is_valid(source_approval_id))
    ),
  CONSTRAINT run_cancellation_intents_requester_is_human
    CHECK (requested_by_actor_type = 1),
  CONSTRAINT run_cancellation_intents_cause_known
    CHECK (cause IN (1, 2)),
  CONSTRAINT run_cancellation_intents_source_approval_matches_cause
    CHECK (
      (cause = 1 AND source_approval_id IS NULL)
      OR (cause = 2 AND source_approval_id IS NOT NULL)
    ),
  CONSTRAINT run_cancellation_intents_version_positive
    CHECK (intent_version > 0),
  CONSTRAINT run_cancellation_intents_disposition_known
    CHECK (disposition IN (1, 2, 3, 4)),
  CONSTRAINT run_cancellation_intents_confirmed_consistent
    CHECK (
      (disposition = 1 AND confirmed_at IS NULL)
      OR (disposition IN (2, 3, 4) AND confirmed_at IS NOT NULL)
    )
);

CREATE TABLE domain.run_safety_barriers (
  tenant_id text NOT NULL,
  safety_barrier_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  owner_generation bigint NOT NULL,
  reason smallint NOT NULL,
  state smallint NOT NULL,
  barrier_version bigint NOT NULL DEFAULT 1,
  source_cancellation_intent_id text,
  source_approval_id text,
  triggering_evidence_id text NOT NULL,
  clearance_reconciliation_id text,
  recorded_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cleared_at timestamp with time zone,
  PRIMARY KEY (tenant_id, safety_barrier_id),
  CONSTRAINT run_safety_barriers_task_run_barrier_unique
    UNIQUE (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT run_safety_barriers_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT run_safety_barriers_source_intent_fk
    FOREIGN KEY (tenant_id, run_id, source_cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT run_safety_barriers_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(safety_barrier_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(triggering_evidence_id)
      AND (source_cancellation_intent_id IS NULL OR domain.task_control_id_is_valid(source_cancellation_intent_id))
      AND (source_approval_id IS NULL OR domain.task_control_id_is_valid(source_approval_id))
      AND (clearance_reconciliation_id IS NULL OR domain.task_control_id_is_valid(clearance_reconciliation_id))
    ),
  CONSTRAINT run_safety_barriers_generations_positive
    CHECK (owner_generation > 0 AND barrier_version > 0),
  CONSTRAINT run_safety_barriers_reason_known
    CHECK (reason IN (1, 2, 3)),
  CONSTRAINT run_safety_barriers_state_known
    CHECK (state IN (1, 2)),
  CONSTRAINT run_safety_barriers_clearance_consistent
    CHECK (
      (state = 1 AND clearance_reconciliation_id IS NULL AND cleared_at IS NULL)
      OR (state = 2 AND clearance_reconciliation_id IS NOT NULL AND cleared_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX run_safety_barriers_one_active_per_task
ON domain.run_safety_barriers (tenant_id, task_id)
WHERE state = 1;

CREATE TABLE domain.run_events (
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  sequence bigint NOT NULL,
  run_event_id text NOT NULL,
  event_type smallint NOT NULL,
  subject_id text,
  fencing_token bigint,
  owner_generation bigint,
  occurred_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, run_id, sequence),
  CONSTRAINT run_events_event_id_unique
    UNIQUE (tenant_id, run_event_id),
  CONSTRAINT run_events_exact_mapping_unique
    UNIQUE (tenant_id, run_id, sequence, run_event_id),
  CONSTRAINT run_events_run_fk
    FOREIGN KEY (tenant_id, run_id)
      REFERENCES domain.task_runs (tenant_id, run_id),
  CONSTRAINT run_events_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(run_event_id)
      AND (subject_id IS NULL OR domain.task_control_id_is_valid(subject_id))
    ),
  CONSTRAINT run_events_sequence_positive
    CHECK (sequence > 0),
  CONSTRAINT run_events_event_type_known
    CHECK (event_type BETWEEN 1 AND 20),
  CONSTRAINT run_events_owner_fence_consistent
    CHECK (
      (fencing_token IS NULL AND owner_generation IS NULL)
      OR (fencing_token IS NOT NULL AND fencing_token > 0 AND owner_generation IS NOT NULL AND owner_generation > 0)
    )
);

CREATE FUNCTION domain.enforce_task_run_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_state smallint;
  parent_sealed boolean;
  parent_target_runtime text;
  previous_attempt integer;
BEGIN
  IF NEW.state <> 1
      OR NEW.ever_admitted
      OR NEW.admitted_at IS NOT NULL
      OR NEW.started_at IS NOT NULL
      OR NEW.finished_at IS NOT NULL
      OR NEW.failure_reason IS NOT NULL
      OR NEW.control_revision <> 1
      OR NEW.owner_generation <> 1
      OR NEW.last_event_sequence <> 0 THEN
    RAISE EXCEPTION 'TaskRun must be created as an unadmitted QUEUED initial revision'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Task -> Run -> SafetyBarrier.
  SELECT state, participants_sealed, target_runtime_id
  INTO parent_state, parent_sealed, parent_target_runtime
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
  FOR UPDATE;
  IF NOT FOUND OR NOT parent_sealed THEN
    RAISE EXCEPTION 'TaskRun creation requires an existing sealed Task'
      USING ERRCODE = 'check_violation';
  END IF;

  IF parent_state IN (5, 6) THEN
    RAISE EXCEPTION 'Terminal Task cannot start a new Run'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.target_runtime_id <> parent_target_runtime THEN
    RAISE EXCEPTION 'TaskRun target_runtime_id must match Task target_runtime_id'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.task_participants
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND role = 2
    AND actor_type = NEW.agent_actor_type
    AND actor_id = NEW.agent_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TaskRun Agent must match the sealed Task ASSIGNEE participant'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.run_safety_barriers
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND state = 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Active RunSafetyBarrier blocks fresh or replacement Run creation'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(MAX(attempt), 0)
  INTO previous_attempt
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id;
  IF NEW.attempt <> previous_attempt + 1 THEN
    RAISE EXCEPTION 'TaskRun attempt must advance monotonically from 1'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.created_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_runs_creation_guard
BEFORE INSERT ON domain.task_runs
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_run_creation();

CREATE FUNCTION domain.enforce_task_run_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'TaskRuns are immutable history and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.attempt IS DISTINCT FROM NEW.attempt
      OR OLD.agent_actor_type IS DISTINCT FROM NEW.agent_actor_type
      OR OLD.agent_actor_id IS DISTINCT FROM NEW.agent_actor_id
      OR OLD.target_runtime_id IS DISTINCT FROM NEW.target_runtime_id
      OR OLD.context_manifest_id IS DISTINCT FROM NEW.context_manifest_id
      OR OLD.context_manifest_version IS DISTINCT FROM NEW.context_manifest_version
      OR OLD.pinned_route_id IS DISTINCT FROM NEW.pinned_route_id
      OR OLD.pinned_route_revision IS DISTINCT FROM NEW.pinned_route_revision
      OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'TaskRun identity, target Runtime, and pinned Manifest/Route are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.control_revision < OLD.control_revision
      OR NEW.owner_generation < OLD.owner_generation
      OR NEW.run_fence < OLD.run_fence
      OR NEW.last_event_sequence NOT IN (OLD.last_event_sequence, OLD.last_event_sequence + 1) THEN
    RAISE EXCEPTION 'TaskRun revisions, fences, and event head cannot regress or skip'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.ever_admitted AND (NOT NEW.ever_admitted OR OLD.admitted_at IS DISTINCT FROM NEW.admitted_at) THEN
    RAISE EXCEPTION 'Admitted TaskRun cannot clear or rewrite admission'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.started_at IS NOT NULL AND OLD.started_at IS DISTINCT FROM NEW.started_at THEN
    RAISE EXCEPTION 'TaskRun started_at is immutable once set'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state IN (5, 6, 7) THEN
    IF NEW.state <> OLD.state
        OR OLD.ever_admitted IS DISTINCT FROM NEW.ever_admitted
        OR OLD.target_runtime_generation IS DISTINCT FROM NEW.target_runtime_generation
        OR OLD.execution_device_id IS DISTINCT FROM NEW.execution_device_id
        OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
        OR OLD.run_fence IS DISTINCT FROM NEW.run_fence
        OR OLD.capability_grant_id IS DISTINCT FROM NEW.capability_grant_id
        OR OLD.policy_version IS DISTINCT FROM NEW.policy_version
        OR OLD.failure_reason IS DISTINCT FROM NEW.failure_reason
        OR OLD.usage_input_tokens IS DISTINCT FROM NEW.usage_input_tokens
        OR OLD.usage_output_tokens IS DISTINCT FROM NEW.usage_output_tokens
        OR OLD.usage_cost_minor_units IS DISTINCT FROM NEW.usage_cost_minor_units
        OR OLD.usage_currency_code IS DISTINCT FROM NEW.usage_currency_code
        OR OLD.usage_model_id IS DISTINCT FROM NEW.usage_model_id
        OR OLD.usage_model_version IS DISTINCT FROM NEW.usage_model_version
        OR OLD.usage_wall_clock_millis IS DISTINCT FROM NEW.usage_wall_clock_millis
        OR OLD.finished_at IS DISTINCT FROM NEW.finished_at THEN
      RAISE EXCEPTION 'Terminal TaskRun outcome and ownership are immutable'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT OLD.ever_admitted AND NEW.ever_admitted THEN
    PERFORM 1
    FROM domain.run_safety_barriers
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND state = 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Active RunSafetyBarrier blocks queued Run admission'
        USING ERRCODE = 'check_violation';
    END IF;

    PERFORM 1
    FROM domain.run_cancellation_intents
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id;
    IF FOUND THEN
      RAISE EXCEPTION 'RunCancellationIntent blocks queued Run admission'
        USING ERRCODE = 'check_violation';
    END IF;

    NEW.admitted_at := CURRENT_TIMESTAMP;
  END IF;

  IF (OLD.state = 1 AND NEW.state NOT IN (1, 2, 4, 6, 7))
      OR (OLD.state = 2 AND NEW.state NOT IN (2, 3, 4, 5, 6, 7))
      OR (OLD.state = 3 AND NEW.state NOT IN (2, 3, 4, 6, 7))
      OR (OLD.state = 4 AND NEW.state NOT IN (4, 6, 7)) THEN
    RAISE EXCEPTION 'Illegal TaskRun state transition'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.state = 2 THEN
    IF NOT NEW.ever_admitted THEN
      RAISE EXCEPTION 'TaskRun cannot enter RUNNING before admission'
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.started_at IS NULL THEN
      NEW.started_at := CURRENT_TIMESTAMP;
    END IF;
  END IF;

  IF NEW.state = 5 THEN
    PERFORM 1
    FROM domain.run_cancellation_intents
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id;
    IF FOUND THEN
      RAISE EXCEPTION 'TaskRun with durable cancellation intent cannot complete as COMPLETED'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.state = 7 THEN
    PERFORM 1
    FROM domain.run_cancellation_intents
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'TaskRun CANCELLED requires an existing RunCancellationIntent'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.state IN (5, 6, 7) THEN
    NEW.finished_at := CURRENT_TIMESTAMP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER task_runs_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.task_runs
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_run_lifecycle();

CREATE FUNCTION domain.require_task_run_event_head_covered()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.last_event_sequence > 0 THEN
    PERFORM 1
    FROM domain.run_events
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND sequence = NEW.last_event_sequence;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'TaskRun last_event_sequence must match a committed RunEvent'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER task_runs_event_head_covered_at_commit
AFTER UPDATE OF last_event_sequence ON domain.task_runs
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION domain.require_task_run_event_head_covered();

CREATE FUNCTION domain.enforce_run_execution_lease_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_task_id text;
  run_state smallint;
  run_agent_id text;
  run_runtime_id text;
  run_runtime_gen bigint;
  run_device_id text;
  run_owner_gen bigint;
  current_run_fence bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunExecutionLeases are immutable audit records and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 1 OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'RunExecutionLease must be created in ACTIVE state'
        USING ERRCODE = 'check_violation';
    END IF;

    -- Deterministic lock order: Run -> Lease.
    SELECT
      task_id, state, agent_actor_id, target_runtime_id,
      target_runtime_generation, execution_device_id, owner_generation, run_fence
    INTO
      run_task_id, run_state, run_agent_id, run_runtime_id,
      run_runtime_gen, run_device_id, run_owner_gen, current_run_fence
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
    FOR UPDATE;
    IF NOT FOUND OR run_state NOT IN (1, 2, 3, 4) THEN
      RAISE EXCEPTION 'RunExecutionLease requires a live TaskRun'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.agent_actor_id <> run_agent_id
        OR NEW.runtime_id <> run_runtime_id
        OR NEW.runtime_generation <> run_runtime_gen
        OR NEW.device_id <> run_device_id
        OR NEW.owner_generation <> run_owner_gen
        OR NEW.run_fence <> current_run_fence THEN
      RAISE EXCEPTION 'RunExecutionLease claims must match current TaskRun ownership'
        USING ERRCODE = 'check_violation';
    END IF;

    PERFORM 1
    FROM domain.run_safety_barriers
    WHERE tenant_id = NEW.tenant_id
      AND task_id = run_task_id
      AND state = 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Active RunSafetyBarrier blocks RunExecutionLease issuance'
        USING ERRCODE = 'check_violation';
    END IF;

    NEW.issued_at := CURRENT_TIMESTAMP;
    IF NEW.expires_at <= NEW.issued_at THEN
      RAISE EXCEPTION 'RunExecutionLease expires_at must be strictly after issued_at'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.lease_id IS DISTINCT FROM NEW.lease_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.agent_actor_type IS DISTINCT FROM NEW.agent_actor_type
      OR OLD.agent_actor_id IS DISTINCT FROM NEW.agent_actor_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.run_fence IS DISTINCT FROM NEW.run_fence
      OR OLD.issued_at IS DISTINCT FROM NEW.issued_at
      OR OLD.expires_at IS DISTINCT FROM NEW.expires_at THEN
    RAISE EXCEPTION 'RunExecutionLease claims and expiry are immutable and cannot be renewed in place'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state <> 1 OR NEW.state NOT IN (2, 3) THEN
    RAISE EXCEPTION 'Terminal RunExecutionLease state cannot transition'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.ended_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_execution_leases_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_execution_leases
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_execution_lease_lifecycle();

CREATE FUNCTION domain.enforce_run_cancellation_intent_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_state smallint;
  run_admitted boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunCancellationIntents are durable and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.intent_version <> 1 OR NEW.disposition NOT IN (1, 3) THEN
      RAISE EXCEPTION 'RunCancellationIntent must start at version 1 as PENDING or CONFIRMED_NEVER_ADMITTED'
        USING ERRCODE = 'check_violation';
    END IF;

    -- Deterministic lock order: Run -> CancellationIntent.
    SELECT state, ever_admitted
    INTO run_state, run_admitted
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
    FOR UPDATE;
    IF NOT FOUND OR run_state IN (5, 6, 7) THEN
      RAISE EXCEPTION 'RunCancellationIntent requires a non-terminal TaskRun'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.disposition = 3 AND (run_admitted OR run_state <> 1) THEN
      RAISE EXCEPTION 'CONFIRMED_NEVER_ADMITTED requires an unadmitted QUEUED TaskRun'
        USING ERRCODE = 'check_violation';
    END IF;

    NEW.requested_at := CURRENT_TIMESTAMP;
    IF NEW.disposition = 3 THEN
      NEW.confirmed_at := CURRENT_TIMESTAMP;
    ELSE
      NEW.confirmed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.cancellation_intent_id IS DISTINCT FROM NEW.cancellation_intent_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.cause IS DISTINCT FROM NEW.cause
      OR OLD.requested_by_actor_type IS DISTINCT FROM NEW.requested_by_actor_type
      OR OLD.requested_by_actor_id IS DISTINCT FROM NEW.requested_by_actor_id
      OR OLD.source_approval_id IS DISTINCT FROM NEW.source_approval_id
      OR OLD.requested_at IS DISTINCT FROM NEW.requested_at THEN
    RAISE EXCEPTION 'RunCancellationIntent identity, cause, and requester are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.disposition <> 1 OR NEW.disposition NOT IN (2, 4)
      OR NEW.intent_version <> OLD.intent_version + 1 THEN
    RAISE EXCEPTION 'RunCancellationIntent may only confirm once from PENDING_OWNER_CONFIRMATION'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.confirmed_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_cancellation_intents_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_cancellation_intents
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_cancellation_intent_lifecycle();

CREATE FUNCTION domain.enforce_run_safety_barrier_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  current_owner_gen bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunSafetyBarriers are immutable safety provenance and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 1
        OR NEW.barrier_version <> 1
        OR NEW.clearance_reconciliation_id IS NOT NULL
        OR NEW.cleared_at IS NOT NULL THEN
      RAISE EXCEPTION 'RunSafetyBarrier must be created ACTIVE at version 1'
        USING ERRCODE = 'check_violation';
    END IF;

    -- Deterministic lock order: Task -> Run -> SafetyBarrier.
    PERFORM 1
    FROM domain.tasks
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'RunSafetyBarrier requires an existing Task'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT owner_generation
    INTO current_owner_gen
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
    FOR UPDATE;
    IF NOT FOUND OR NEW.owner_generation > current_owner_gen THEN
      RAISE EXCEPTION 'RunSafetyBarrier requires a matching TaskRun and valid owner_generation'
        USING ERRCODE = 'check_violation';
    END IF;

    NEW.recorded_at := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.safety_barrier_id IS DISTINCT FROM NEW.safety_barrier_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.reason IS DISTINCT FROM NEW.reason
      OR OLD.source_cancellation_intent_id IS DISTINCT FROM NEW.source_cancellation_intent_id
      OR OLD.source_approval_id IS DISTINCT FROM NEW.source_approval_id
      OR OLD.triggering_evidence_id IS DISTINCT FROM NEW.triggering_evidence_id
      OR OLD.recorded_at IS DISTINCT FROM NEW.recorded_at THEN
    RAISE EXCEPTION 'RunSafetyBarrier identity, reason, and evidence provenance are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state <> 1
      OR NEW.state <> 2
      OR NEW.clearance_reconciliation_id IS NULL
      OR NEW.barrier_version <> OLD.barrier_version + 1 THEN
    RAISE EXCEPTION 'RunSafetyBarrier may only transition once from ACTIVE to CLEARED with reconciliation provenance'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.cleared_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_safety_barriers_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_safety_barriers
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_safety_barrier_lifecycle();

CREATE FUNCTION domain.prepare_run_event_append()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  current_owner_gen bigint;
  current_run_fence bigint;
  current_last_seq bigint;
BEGIN
  -- Deterministic lock order: Run -> RunEvent.
  SELECT owner_generation, run_fence, last_event_sequence
  INTO current_owner_gen, current_run_fence, current_last_seq
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND run_id = NEW.run_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RunEvent append requires an existing TaskRun'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF current_last_seq = 9223372036854775807
      OR NEW.sequence <> current_last_seq + 1 THEN
    RAISE EXCEPTION 'RunEvent sequence must advance contiguously by one'
      USING ERRCODE = 'serialization_failure';
  END IF;

  IF NEW.fencing_token IS NOT NULL
      AND (NEW.fencing_token < current_run_fence OR NEW.owner_generation <> current_owner_gen) THEN
    RAISE EXCEPTION 'RunEvent fencing_token or owner_generation is stale'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE domain.task_runs
  SET last_event_sequence = NEW.sequence
  WHERE tenant_id = NEW.tenant_id
    AND run_id = NEW.run_id;

  NEW.occurred_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_events_append_guard
BEFORE INSERT ON domain.run_events
FOR EACH ROW
EXECUTE FUNCTION domain.prepare_run_event_append();

CREATE FUNCTION domain.enforce_run_event_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'RunEvents are append-only and cannot be modified or deleted'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER run_events_immutable_guard
BEFORE UPDATE OR DELETE ON domain.run_events
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_event_immutability();
