CREATE FUNCTION domain.control_envelope_hint_is_valid(
  p_kind smallint,
  p_dispatch_id text,
  p_dispatch_manifest_id text,
  p_dispatch_manifest_version bigint,
  p_dispatch_expires_at timestamp with time zone,
  p_approval_id text,
  p_approval_state smallint,
  p_action_id text,
  p_action_version bigint,
  p_decision_revision bigint,
  p_consumption_id text,
  p_approval_expires_at timestamp with time zone,
  p_invalidation_reason smallint,
  p_invalidation_subject_id text,
  p_invalidation_policy_version text,
  p_cancellation_intent_id text,
  p_intent_version bigint,
  p_cancel_cause smallint,
  p_cancel_source_approval_id text,
  p_cancel_requested_at timestamp with time zone,
  p_terminal_state smallint,
  p_terminal_failure_reason text,
  p_terminal_cancellation_intent_id text,
  p_terminal_cancellation_disposition smallint,
  p_terminal_safety_barrier_id text,
  p_terminal_finished_at timestamp with time zone
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    (
      CASE WHEN p_kind = 1 THEN
        p_dispatch_id IS NOT NULL
        AND p_dispatch_manifest_id IS NOT NULL
        AND p_dispatch_manifest_version IS NOT NULL AND p_dispatch_manifest_version > 0
        AND p_dispatch_expires_at IS NOT NULL
      ELSE
        p_dispatch_id IS NULL AND p_dispatch_manifest_id IS NULL
        AND p_dispatch_manifest_version IS NULL AND p_dispatch_expires_at IS NULL
      END
    )
    AND (
      CASE WHEN p_kind = 2 THEN
        p_approval_id IS NOT NULL
        AND p_approval_state IN (1, 2, 3, 4, 5)
        AND p_action_id IS NOT NULL
        AND p_action_version IS NOT NULL AND p_action_version > 0
        AND (
          (p_approval_state = 1 AND p_decision_revision IS NULL)
          OR (p_approval_state IN (2, 3, 4, 5) AND p_decision_revision IS NOT NULL AND p_decision_revision > 0)
        )
        AND (p_consumption_id IS NULL OR p_approval_state IN (2, 5))
        AND p_approval_expires_at IS NOT NULL
      ELSE
        p_approval_id IS NULL AND p_approval_state IS NULL AND p_action_id IS NULL
        AND p_action_version IS NULL AND p_decision_revision IS NULL
        AND p_consumption_id IS NULL AND p_approval_expires_at IS NULL
      END
    )
    AND (
      CASE WHEN p_kind = 3 THEN
        p_invalidation_reason IN (1, 2, 3, 4, 5, 6, 7)
        AND p_invalidation_subject_id IS NOT NULL
        AND p_invalidation_policy_version IS NOT NULL
      ELSE
        p_invalidation_reason IS NULL
        AND p_invalidation_subject_id IS NULL
        AND p_invalidation_policy_version IS NULL
      END
    )
    AND (
      CASE WHEN p_kind = 4 THEN
        p_cancellation_intent_id IS NOT NULL
        AND p_intent_version IS NOT NULL AND p_intent_version > 0
        AND p_cancel_cause IN (1, 2)
        AND (
          (p_cancel_cause = 1 AND p_cancel_source_approval_id IS NULL)
          OR (p_cancel_cause = 2 AND p_cancel_source_approval_id IS NOT NULL)
        )
        AND p_cancel_requested_at IS NOT NULL
      ELSE
        p_cancellation_intent_id IS NULL AND p_intent_version IS NULL
        AND p_cancel_cause IS NULL AND p_cancel_source_approval_id IS NULL
        AND p_cancel_requested_at IS NULL
      END
    )
    AND (
      CASE WHEN p_kind = 5 THEN
        p_terminal_state IN (5, 6, 7)
        AND (
          p_terminal_state <> 5
          OR (
            p_terminal_failure_reason IS NULL
            AND p_terminal_cancellation_intent_id IS NULL
            AND p_terminal_cancellation_disposition IS NULL
            AND p_terminal_safety_barrier_id IS NULL
          )
        )
        AND (p_terminal_state <> 6 OR p_terminal_failure_reason IS NOT NULL)
        AND (
          p_terminal_state <> 7
          OR (
            p_terminal_cancellation_intent_id IS NOT NULL
            AND p_terminal_cancellation_disposition IN (2, 3)
          )
        )
        AND (
          p_terminal_cancellation_disposition IS NULL
          OR p_terminal_cancellation_disposition IN (1, 2, 3, 4)
        )
        AND p_terminal_finished_at IS NOT NULL
      ELSE
        p_terminal_state IS NULL AND p_terminal_failure_reason IS NULL
        AND p_terminal_cancellation_intent_id IS NULL
        AND p_terminal_cancellation_disposition IS NULL
        AND p_terminal_safety_barrier_id IS NULL
        AND p_terminal_finished_at IS NULL
      END
    )
    AND p_kind IN (1, 2, 3, 4, 5)
$$;

CREATE TABLE domain.runtime_control_streams (
  tenant_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  operator_actor_type smallint NOT NULL,
  operator_actor_id text NOT NULL,
  device_id text NOT NULL,
  credential_id text NOT NULL,
  credential_version bigint NOT NULL,
  consumer_mode smallint NOT NULL DEFAULT 0,
  connection_epoch bigint NOT NULL DEFAULT 0,
  retained_floor_sequence bigint NOT NULL DEFAULT 1,
  head_sequence bigint NOT NULL DEFAULT 0,
  checkpoint_sequence bigint NOT NULL DEFAULT 0,
  active_run_reservations integer NOT NULL DEFAULT 0,
  reserved_control_slots integer NOT NULL DEFAULT 0,
  state smallint NOT NULL DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at timestamp with time zone,
  retired_at timestamp with time zone,
  PRIMARY KEY (tenant_id, runtime_id, runtime_generation),
  CONSTRAINT runtime_control_streams_identity_binding_unique
    UNIQUE (tenant_id, runtime_id, runtime_generation, operator_actor_type, operator_actor_id, device_id),
  CONSTRAINT runtime_control_streams_organization_fk
    FOREIGN KEY (tenant_id)
      REFERENCES domain.organizations (tenant_id),
  CONSTRAINT runtime_control_streams_operator_member_fk
    FOREIGN KEY (tenant_id, operator_actor_type, operator_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT runtime_control_streams_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(operator_actor_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(credential_id)
    ),
  CONSTRAINT runtime_control_streams_operator_is_human
    CHECK (operator_actor_type = 1),
  CONSTRAINT runtime_control_streams_versions_valid
    CHECK (
      runtime_generation > 0
      AND credential_version > 0
      AND connection_epoch >= 0
    ),
  CONSTRAINT runtime_control_streams_consumer_mode_consistent
    CHECK (
      consumer_mode IN (0, 1, 2)
      AND (
        consumer_mode <> 2
        OR (
          connection_epoch = 0
          AND head_sequence = 0
          AND checkpoint_sequence = 0
          AND active_run_reservations = 0
        )
      )
      AND (connection_epoch = 0 OR consumer_mode = 1)
      AND (head_sequence = 0 OR consumer_mode = 1)
      AND (active_run_reservations = 0 OR consumer_mode = 1)
    ),
  CONSTRAINT runtime_control_streams_sequences_ordered
    CHECK (
      head_sequence >= 0
      AND checkpoint_sequence >= 0
      AND checkpoint_sequence <= head_sequence
      AND retained_floor_sequence >= 1
      AND retained_floor_sequence <= checkpoint_sequence + 1
      AND retained_floor_sequence <= head_sequence + 1
    ),
  CONSTRAINT runtime_control_streams_reservations_bounded
    CHECK (
      active_run_reservations BETWEEN 0 AND 8
      AND reserved_control_slots = active_run_reservations * 128
    ),
  CONSTRAINT runtime_control_streams_state_consistent
    CHECK (
      (state = 1 AND revoked_at IS NULL AND retired_at IS NULL)
      OR (state = 2 AND revoked_at IS NOT NULL AND retired_at IS NULL)
      OR (state = 3 AND retired_at IS NOT NULL AND active_run_reservations = 0)
    )
);

CREATE TABLE domain.runtime_control_run_reservations (
  tenant_id text NOT NULL,
  reservation_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  device_id text NOT NULL,
  reserved_slots integer NOT NULL DEFAULT 128,
  general_slot_limit integer NOT NULL DEFAULT 112,
  stop_reserve_slots integer NOT NULL DEFAULT 16,
  dispatch_issuances integer NOT NULL DEFAULT 0,
  prepared_actions integer NOT NULL DEFAULT 0,
  general_slots_used integer NOT NULL DEFAULT 0,
  stop_slots_used integer NOT NULL DEFAULT 0,
  invalidation_notified boolean NOT NULL DEFAULT FALSE,
  terminal_control_sequence bigint,
  state smallint NOT NULL DEFAULT 1,
  reserved_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at timestamp with time zone,
  PRIMARY KEY (tenant_id, runtime_id, runtime_generation, run_id),
  CONSTRAINT runtime_control_run_reservations_id_unique
    UNIQUE (tenant_id, reservation_id),
  CONSTRAINT runtime_control_run_reservations_one_per_run
    UNIQUE (tenant_id, run_id),
  CONSTRAINT runtime_control_run_reservations_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT runtime_control_run_reservations_stream_fk
    FOREIGN KEY (tenant_id, runtime_id, runtime_generation)
      REFERENCES domain.runtime_control_streams (tenant_id, runtime_id, runtime_generation),
  CONSTRAINT runtime_control_run_reservations_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(reservation_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(device_id)
    ),
  CONSTRAINT runtime_control_run_reservations_bounds_valid
    CHECK (
      runtime_generation > 0
      AND reserved_slots = 128
      AND general_slot_limit = 112
      AND stop_reserve_slots = 16
      AND dispatch_issuances BETWEEN 0 AND 8
      AND prepared_actions BETWEEN 0 AND 16
      AND general_slots_used BETWEEN 0 AND 112
      AND stop_slots_used BETWEEN 0 AND 16
      AND general_slots_used + stop_slots_used <= reserved_slots
      AND (terminal_control_sequence IS NULL OR terminal_control_sequence > 0)
    ),
  CONSTRAINT runtime_control_run_reservations_state_consistent
    CHECK (
      (state = 1 AND released_at IS NULL)
      OR (state = 2 AND released_at IS NOT NULL AND terminal_control_sequence IS NOT NULL)
    )
);

CREATE TABLE domain.runtime_run_dispatches (
  tenant_id text NOT NULL,
  dispatch_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  device_id text NOT NULL,
  dispatch_number integer NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  control_revision bigint NOT NULL,
  context_manifest_id text NOT NULL,
  context_manifest_version bigint NOT NULL,
  state smallint NOT NULL DEFAULT 1,
  admitted_worker_incarnation_id text,
  issued_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp with time zone NOT NULL,
  resolved_at timestamp with time zone,
  PRIMARY KEY (tenant_id, dispatch_id),
  CONSTRAINT runtime_run_dispatches_run_dispatch_unique
    UNIQUE (tenant_id, run_id, dispatch_id),
  CONSTRAINT runtime_run_dispatches_run_number_unique
    UNIQUE (tenant_id, run_id, dispatch_number),
  CONSTRAINT runtime_run_dispatches_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT runtime_run_dispatches_reservation_fk
    FOREIGN KEY (tenant_id, runtime_id, runtime_generation, run_id)
      REFERENCES domain.runtime_control_run_reservations (tenant_id, runtime_id, runtime_generation, run_id),
  CONSTRAINT runtime_run_dispatches_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(dispatch_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(context_manifest_id)
      AND (
        admitted_worker_incarnation_id IS NULL
        OR domain.task_control_id_is_valid(admitted_worker_incarnation_id)
      )
    ),
  CONSTRAINT runtime_run_dispatches_values_valid
    CHECK (
      runtime_generation > 0
      AND dispatch_number BETWEEN 1 AND 8
      AND owner_generation > 0
      AND run_fence > 0
      AND control_revision > 0
      AND context_manifest_version > 0
      AND expires_at > issued_at
    ),
  CONSTRAINT runtime_run_dispatches_state_consistent
    CHECK (
      (state = 1 AND admitted_worker_incarnation_id IS NULL AND resolved_at IS NULL)
      OR (state = 2 AND admitted_worker_incarnation_id IS NOT NULL AND resolved_at IS NOT NULL)
      OR (state IN (3, 4) AND admitted_worker_incarnation_id IS NULL AND resolved_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX runtime_run_dispatches_one_issued_per_run
ON domain.runtime_run_dispatches (tenant_id, run_id)
WHERE state = 1;

CREATE UNIQUE INDEX runtime_run_dispatches_one_admitted_per_run
ON domain.runtime_run_dispatches (tenant_id, run_id)
WHERE state = 2;

CREATE TABLE domain.runtime_control_envelopes (
  tenant_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  sequence bigint NOT NULL,
  delivery_id text NOT NULL,
  control_profile text NOT NULL DEFAULT 'runtime-control/1',
  task_id text NOT NULL,
  run_id text NOT NULL,
  agent_actor_type smallint NOT NULL,
  agent_actor_id text NOT NULL,
  device_id text NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  control_revision bigint NOT NULL,
  kind smallint NOT NULL,
  encoded_size_bytes integer NOT NULL,
  dispatch_id text,
  dispatch_manifest_id text,
  dispatch_manifest_version bigint,
  dispatch_expires_at timestamp with time zone,
  approval_id text,
  approval_state smallint,
  action_id text,
  action_version bigint,
  decision_revision bigint,
  consumption_id text,
  approval_expires_at timestamp with time zone,
  invalidation_reason smallint,
  invalidation_subject_id text,
  invalidation_policy_version text,
  cancellation_intent_id text,
  intent_version bigint,
  cancel_cause smallint,
  cancel_source_approval_id text,
  cancel_requested_at timestamp with time zone,
  terminal_state smallint,
  terminal_failure_reason text,
  terminal_cancellation_intent_id text,
  terminal_cancellation_disposition smallint,
  terminal_safety_barrier_id text,
  terminal_finished_at timestamp with time zone,
  committed_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, runtime_id, runtime_generation, sequence),
  CONSTRAINT runtime_control_envelopes_delivery_id_unique
    UNIQUE (tenant_id, delivery_id),
  CONSTRAINT runtime_control_envelopes_exact_delivery_unique
    UNIQUE (tenant_id, runtime_id, runtime_generation, sequence, delivery_id),
  CONSTRAINT runtime_control_envelopes_reservation_fk
    FOREIGN KEY (tenant_id, runtime_id, runtime_generation, run_id)
      REFERENCES domain.runtime_control_run_reservations (tenant_id, runtime_id, runtime_generation, run_id),
  CONSTRAINT runtime_control_envelopes_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT runtime_control_envelopes_agent_member_fk
    FOREIGN KEY (tenant_id, agent_actor_type, agent_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT runtime_control_envelopes_dispatch_fk
    FOREIGN KEY (tenant_id, run_id, dispatch_id)
      REFERENCES domain.runtime_run_dispatches (tenant_id, run_id, dispatch_id),
  CONSTRAINT runtime_control_envelopes_approval_fk
    FOREIGN KEY (tenant_id, run_id, approval_id)
      REFERENCES domain.run_approvals (tenant_id, run_id, approval_id),
  CONSTRAINT runtime_control_envelopes_cancel_intent_fk
    FOREIGN KEY (tenant_id, run_id, cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT runtime_control_envelopes_terminal_intent_fk
    FOREIGN KEY (tenant_id, run_id, terminal_cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT runtime_control_envelopes_terminal_barrier_fk
    FOREIGN KEY (tenant_id, task_id, run_id, terminal_safety_barrier_id)
      REFERENCES domain.run_safety_barriers (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT runtime_control_envelopes_identifiers_valid
    CHECK (
      control_profile = 'runtime-control/1'
      AND agent_actor_type = 2
      AND domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(delivery_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(agent_actor_id)
      AND domain.task_control_id_is_valid(device_id)
      AND (dispatch_id IS NULL OR domain.task_control_id_is_valid(dispatch_id))
      AND (dispatch_manifest_id IS NULL OR domain.task_control_id_is_valid(dispatch_manifest_id))
      AND (approval_id IS NULL OR domain.task_control_id_is_valid(approval_id))
      AND (action_id IS NULL OR domain.task_control_id_is_valid(action_id))
      AND (consumption_id IS NULL OR domain.task_control_id_is_valid(consumption_id))
      AND (invalidation_subject_id IS NULL OR domain.task_control_id_is_valid(invalidation_subject_id))
      AND (invalidation_policy_version IS NULL OR domain.task_control_id_is_valid(invalidation_policy_version))
      AND (cancellation_intent_id IS NULL OR domain.task_control_id_is_valid(cancellation_intent_id))
      AND (cancel_source_approval_id IS NULL OR domain.task_control_id_is_valid(cancel_source_approval_id))
      AND (terminal_failure_reason IS NULL OR domain.task_control_id_is_valid(terminal_failure_reason))
      AND (terminal_cancellation_intent_id IS NULL OR domain.task_control_id_is_valid(terminal_cancellation_intent_id))
      AND (terminal_safety_barrier_id IS NULL OR domain.task_control_id_is_valid(terminal_safety_barrier_id))
    ),
  CONSTRAINT runtime_control_envelopes_numbers_valid
    CHECK (
      runtime_generation > 0
      AND sequence > 0
      AND owner_generation > 0
      AND run_fence > 0
      AND control_revision > 0
      AND encoded_size_bytes BETWEEN 1 AND 16384
    ),
  CONSTRAINT runtime_control_envelopes_hint_matches_kind
    CHECK (
      domain.control_envelope_hint_is_valid(
        kind,
        dispatch_id, dispatch_manifest_id, dispatch_manifest_version, dispatch_expires_at,
        approval_id, approval_state, action_id, action_version, decision_revision, consumption_id, approval_expires_at,
        invalidation_reason, invalidation_subject_id, invalidation_policy_version,
        cancellation_intent_id, intent_version, cancel_cause, cancel_source_approval_id, cancel_requested_at,
        terminal_state, terminal_failure_reason, terminal_cancellation_intent_id,
        terminal_cancellation_disposition, terminal_safety_barrier_id, terminal_finished_at
      )
    )
);

CREATE TABLE domain.runtime_control_ack_receipts (
  tenant_id text NOT NULL,
  ack_receipt_id text NOT NULL,
  operator_actor_type smallint NOT NULL,
  operator_actor_id text NOT NULL,
  device_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  rpc_method text NOT NULL DEFAULT 'threadline.runtime.v1.RuntimeGatewayService/AcknowledgeControl',
  operation_id text NOT NULL,
  connection_epoch bigint NOT NULL,
  acknowledged_delivery_id text NOT NULL,
  acknowledged_sequence bigint NOT NULL,
  handling_outcome smallint NOT NULL,
  committed_checkpoint_sequence bigint NOT NULL,
  request_commitment bytea NOT NULL,
  receipt_state smallint NOT NULL DEFAULT 1,
  acknowledged_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expired_at timestamp with time zone,
  PRIMARY KEY (tenant_id, ack_receipt_id),
  CONSTRAINT runtime_control_ack_receipts_namespace_unique
    UNIQUE (
      tenant_id, operator_actor_type, operator_actor_id, device_id,
      runtime_id, runtime_generation, rpc_method, operation_id
    ),
  CONSTRAINT runtime_control_ack_receipts_stream_identity_fk
    FOREIGN KEY (
      tenant_id, runtime_id, runtime_generation,
      operator_actor_type, operator_actor_id, device_id
    )
      REFERENCES domain.runtime_control_streams (
        tenant_id, runtime_id, runtime_generation,
        operator_actor_type, operator_actor_id, device_id
      ),
  CONSTRAINT runtime_control_ack_receipts_identifiers_valid
    CHECK (
      operator_actor_type = 1
      AND rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AcknowledgeControl'
      AND domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(ack_receipt_id)
      AND domain.task_control_id_is_valid(operator_actor_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(acknowledged_delivery_id)
      AND domain.task_operation_id_is_valid(operation_id)
    ),
  CONSTRAINT runtime_control_ack_receipts_values_valid
    CHECK (
      runtime_generation > 0
      AND connection_epoch > 0
      AND acknowledged_sequence > 0
      AND handling_outcome IN (1, 2, 3)
      AND committed_checkpoint_sequence >= acknowledged_sequence
      AND octet_length(request_commitment) = 32
    ),
  CONSTRAINT runtime_control_ack_receipts_tombstone_consistent
    CHECK (
      (receipt_state = 1 AND expired_at IS NULL)
      OR (receipt_state = 2 AND expired_at IS NOT NULL)
    )
);

CREATE FUNCTION domain.enforce_runtime_control_stream_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  org_state smallint;
  member_state smallint;
BEGIN
  IF NEW.state <> 1
      OR NEW.revoked_at IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.consumer_mode NOT IN (0, 1, 2)
      OR NEW.connection_epoch <> 0
      OR NEW.retained_floor_sequence <> 1
      OR NEW.head_sequence <> 0
      OR NEW.checkpoint_sequence <> 0
      OR NEW.active_run_reservations <> 0
      OR NEW.reserved_control_slots <> 0 THEN
    RAISE EXCEPTION 'RuntimeControlStream must be created ACTIVE with empty initial sequences and reservations'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Organization -> Member -> RuntimeControlStream.
  SELECT state INTO org_state
  FROM domain.organizations
  WHERE tenant_id = NEW.tenant_id
  FOR SHARE;
  IF NOT FOUND OR org_state <> 1 THEN
    RAISE EXCEPTION 'RuntimeControlStream creation requires an active Organization'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT state INTO member_state
  FROM domain.members
  WHERE tenant_id = NEW.tenant_id
    AND actor_type = NEW.operator_actor_type
    AND actor_id = NEW.operator_actor_id
  FOR SHARE;
  IF NOT FOUND OR member_state <> 2 THEN
    RAISE EXCEPTION 'RuntimeControlStream creation requires an active Human operator Member'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.created_at := CURRENT_TIMESTAMP;
  NEW.updated_at := NEW.created_at;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_streams_creation_guard
BEFORE INSERT ON domain.runtime_control_streams
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_stream_creation();

CREATE FUNCTION domain.enforce_runtime_control_stream_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeControlStreams and retired generations cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.operator_actor_type IS DISTINCT FROM NEW.operator_actor_type
      OR OLD.operator_actor_id IS DISTINCT FROM NEW.operator_actor_id
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'RuntimeControlStream identity, operator, and device binding are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 3 THEN
    RAISE EXCEPTION 'RETIRED RuntimeControlStream generation is permanently closed'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.consumer_mode <> 0 AND NEW.consumer_mode <> OLD.consumer_mode THEN
    RAISE EXCEPTION 'RuntimeControlStream consumer_mode cannot switch between runtime-control/1 and ReceiveDispatch'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.credential_version < OLD.credential_version
      OR (NEW.credential_version = OLD.credential_version AND NEW.credential_id <> OLD.credential_id)
      OR NEW.connection_epoch NOT IN (OLD.connection_epoch, OLD.connection_epoch + 1)
      OR NEW.head_sequence NOT IN (OLD.head_sequence, OLD.head_sequence + 1)
      OR NEW.checkpoint_sequence < OLD.checkpoint_sequence
      OR NEW.retained_floor_sequence < OLD.retained_floor_sequence THEN
    RAISE EXCEPTION 'RuntimeControlStream credentials, epochs, and cursors cannot regress or skip'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 2
      AND (NEW.state NOT IN (2, 3)
        OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at
        OR NEW.connection_epoch > OLD.connection_epoch
        OR NEW.active_run_reservations > OLD.active_run_reservations) THEN
    RAISE EXCEPTION 'REVOKED RuntimeControlStream cannot open new stream epochs or Run reservations'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 1 AND NEW.state = 2 THEN
    NEW.revoked_at := CURRENT_TIMESTAMP;
  END IF;

  IF NEW.state = 3 THEN
    IF NEW.active_run_reservations <> 0 THEN
      RAISE EXCEPTION 'RuntimeControlStream cannot retire while Run reservations remain active'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.retired_at := CURRENT_TIMESTAMP;
  END IF;

  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_streams_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_control_streams
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_stream_lifecycle();

CREATE FUNCTION domain.require_runtime_control_stream_head_covered()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  current_head bigint;
  current_floor bigint;
BEGIN
  SELECT head_sequence, retained_floor_sequence
  INTO current_head, current_floor
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation;

  IF FOUND AND current_head > 0 AND current_head >= current_floor THEN
    PERFORM 1
    FROM domain.runtime_control_envelopes
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
      AND sequence = current_head;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'RuntimeControlStream head_sequence must match a committed ControlEnvelope'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER runtime_control_streams_head_covered_at_commit
AFTER UPDATE OF head_sequence ON domain.runtime_control_streams
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION domain.require_runtime_control_stream_head_covered();

CREATE FUNCTION domain.lock_for_reservation_release(
  p_tenant_id text,
  p_runtime_id text,
  p_runtime_generation bigint,
  p_run_id text
)
RETURNS boolean
LANGUAGE plpgsql
AS $$
BEGIN
  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Reservation.
  PERFORM 1
  FROM domain.task_runs
  WHERE tenant_id = p_tenant_id
    AND run_id = p_run_id
  FOR SHARE;

  PERFORM 1
  FROM domain.runtime_control_streams
  WHERE tenant_id = p_tenant_id
    AND runtime_id = p_runtime_id
    AND runtime_generation = p_runtime_generation
  FOR UPDATE;

  RETURN TRUE;
END;
$$;

CREATE FUNCTION domain.enforce_runtime_control_run_reservation_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_state smallint;
  run_runtime text;
  run_runtime_gen bigint;
  run_device text;
  stream_state smallint;
  stream_mode smallint;
  stream_device text;
  stream_active integer;
BEGIN
  IF NEW.state <> 1
      OR NEW.dispatch_issuances <> 0
      OR NEW.prepared_actions <> 0
      OR NEW.general_slots_used <> 0
      OR NEW.stop_slots_used <> 0
      OR NEW.invalidation_notified
      OR NEW.terminal_control_sequence IS NOT NULL
      OR NEW.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation must start ACTIVE with zero consumed slots'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Reservation.
  SELECT state, target_runtime_id, target_runtime_generation, execution_device_id
  INTO run_state, run_runtime, run_runtime_gen, run_device
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;
  IF NOT FOUND
      OR run_state NOT IN (1, 2, 3, 4)
      OR NEW.runtime_id <> run_runtime
      OR NEW.runtime_generation <> run_runtime_gen
      OR NEW.device_id <> run_device THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation requires a live TaskRun matching target Runtime and Device'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT state, consumer_mode, device_id, active_run_reservations
  INTO stream_state, stream_mode, stream_device, stream_active
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
  FOR UPDATE;
  IF NOT FOUND OR stream_state <> 1 OR stream_mode = 2 OR stream_device <> NEW.device_id THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation requires an ACTIVE runtime-control/1 stream matching Device'
      USING ERRCODE = 'check_violation';
  END IF;

  IF stream_active >= 8 THEN
    RAISE EXCEPTION 'Runtime recipient generation queue reservation capacity (8 Runs / 1024 slots) exhausted'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE domain.runtime_control_streams
  SET
    consumer_mode = 1,
    active_run_reservations = stream_active + 1,
    reserved_control_slots = (stream_active + 1) * 128
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation;

  NEW.reserved_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_run_reservations_insert_guard
BEFORE INSERT ON domain.runtime_control_run_reservations
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_run_reservation_insert();

CREATE FUNCTION domain.verify_run_ready_for_reservation_release(
  p_tenant_id text,
  p_task_id text,
  p_run_id text
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  run_state smallint;
BEGIN
  SELECT state INTO run_state
  FROM domain.task_runs
  WHERE tenant_id = p_tenant_id
    AND task_id = p_task_id
    AND run_id = p_run_id
  FOR SHARE;
  IF NOT FOUND OR run_state NOT IN (5, 6, 7) THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation release requires a terminal TaskRun'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM domain.runtime_run_dispatches
    WHERE tenant_id = p_tenant_id AND run_id = p_run_id AND state = 1
  ) THEN
    RAISE EXCEPTION 'Outstanding ISSUED RuntimeRunDispatch blocks reservation release'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM domain.run_safety_barriers
    WHERE tenant_id = p_tenant_id AND run_id = p_run_id AND state = 1
  ) THEN
    RAISE EXCEPTION 'Active RunSafetyBarrier blocks RuntimeControlRunReservation release'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM domain.run_cancellation_intents
    WHERE tenant_id = p_tenant_id AND run_id = p_run_id AND disposition = 1
  ) THEN
    RAISE EXCEPTION 'Unconfirmed RunCancellationIntent blocks RuntimeControlRunReservation release'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM domain.run_approvals
    WHERE tenant_id = p_tenant_id AND run_id = p_run_id
      AND consumption_id IS NOT NULL AND NOT action_reconciled
  ) THEN
    RAISE EXCEPTION 'Unreconciled consumed RunApproval blocks RuntimeControlRunReservation release'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE FUNCTION domain.enforce_runtime_control_run_reservation_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  stream_active integer;
  stream_checkpoint bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeControlRunReservations are auditable capacity records and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.reservation_id IS DISTINCT FROM NEW.reservation_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.reserved_at IS DISTINCT FROM NEW.reserved_at THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation identity and target Runtime binding are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 2 THEN
    RAISE EXCEPTION 'RELEASED RuntimeControlRunReservation cannot be modified or reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.dispatch_issuances < OLD.dispatch_issuances
      OR NEW.prepared_actions < OLD.prepared_actions
      OR NEW.general_slots_used < OLD.general_slots_used
      OR NEW.stop_slots_used < OLD.stop_slots_used
      OR (OLD.invalidation_notified AND NOT NEW.invalidation_notified)
      OR (OLD.terminal_control_sequence IS NOT NULL AND OLD.terminal_control_sequence IS DISTINCT FROM NEW.terminal_control_sequence) THEN
    RAISE EXCEPTION 'RuntimeControlRunReservation slot counters, invalidation latch, and terminal sequence cannot regress'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.state = 2 THEN
    PERFORM domain.verify_run_ready_for_reservation_release(NEW.tenant_id, NEW.task_id, NEW.run_id);

    SELECT active_run_reservations, checkpoint_sequence
    INTO stream_active, stream_checkpoint
    FROM domain.runtime_control_streams
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
    FOR UPDATE;
    IF NOT FOUND
        OR NEW.terminal_control_sequence IS NULL
        OR stream_checkpoint < NEW.terminal_control_sequence THEN
      RAISE EXCEPTION 'RuntimeControlRunReservation release requires checkpointed terminal ControlEnvelope'
        USING ERRCODE = 'check_violation';
    END IF;

    UPDATE domain.runtime_control_streams
    SET
      active_run_reservations = stream_active - 1,
      reserved_control_slots = (stream_active - 1) * 128
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation;

    NEW.released_at := CURRENT_TIMESTAMP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_run_reservations_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_control_run_reservations
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_run_reservation_lifecycle();

CREATE FUNCTION domain.enforce_runtime_run_dispatch_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_row domain.task_runs%ROWTYPE;
  res_state smallint;
  res_dispatches integer;
  prior_state smallint;
BEGIN
  IF NEW.state <> 1 OR NEW.admitted_worker_incarnation_id IS NOT NULL OR NEW.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'RuntimeRunDispatch must be created in ISSUED state'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Reservation -> Dispatch.
  SELECT * INTO run_row
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR UPDATE;
  IF NOT FOUND OR run_row.state <> 1 OR run_row.ever_admitted THEN
    RAISE EXCEPTION 'RuntimeRunDispatch issuance requires an unadmitted QUEUED TaskRun'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.runtime_id <> run_row.target_runtime_id
      OR NEW.runtime_generation <> run_row.target_runtime_generation
      OR NEW.device_id <> run_row.execution_device_id
      OR NEW.owner_generation <> run_row.owner_generation
      OR NEW.run_fence <> run_row.run_fence
      OR NEW.context_manifest_id <> run_row.context_manifest_id
      OR NEW.context_manifest_version <> run_row.context_manifest_version THEN
    RAISE EXCEPTION 'RuntimeRunDispatch claims must match queued TaskRun target and pinned ContextManifest'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM domain.run_cancellation_intents WHERE tenant_id = NEW.tenant_id AND run_id = NEW.run_id)
      OR EXISTS (SELECT 1 FROM domain.run_safety_barriers WHERE tenant_id = NEW.tenant_id AND task_id = NEW.task_id AND state = 1) THEN
    RAISE EXCEPTION 'Cancellation intent or active RunSafetyBarrier blocks RuntimeRunDispatch issuance'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
  FOR UPDATE;

  SELECT state, dispatch_issuances INTO res_state, res_dispatches
  FROM domain.runtime_control_run_reservations
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
    AND run_id = NEW.run_id
  FOR UPDATE;
  IF NOT FOUND OR res_state <> 1 OR res_dispatches >= 8 OR NEW.dispatch_number <> res_dispatches + 1 THEN
    RAISE EXCEPTION 'RuntimeRunDispatch requires an ACTIVE reservation and contiguous dispatch_number in 1..8'
      USING ERRCODE = 'check_violation';
  END IF;

  IF res_dispatches > 0 THEN
    SELECT state INTO prior_state
    FROM domain.runtime_run_dispatches
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND dispatch_number = res_dispatches;
    IF NOT FOUND OR prior_state <> 3 THEN
      RAISE EXCEPTION 'Redispatch requires the preceding RuntimeRunDispatch to be EXPIRED'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.issued_at := CURRENT_TIMESTAMP;
  IF NEW.expires_at <= NEW.issued_at THEN
    RAISE EXCEPTION 'RuntimeRunDispatch expires_at must be strictly after issued_at'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE domain.runtime_control_run_reservations
  SET dispatch_issuances = res_dispatches + 1
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
    AND run_id = NEW.run_id;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_run_dispatches_insert_guard
BEFORE INSERT ON domain.runtime_run_dispatches
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_run_dispatch_insert();

CREATE FUNCTION domain.enforce_runtime_run_dispatch_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeRunDispatches are immutable audit records and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.dispatch_id IS DISTINCT FROM NEW.dispatch_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.dispatch_number IS DISTINCT FROM NEW.dispatch_number
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.run_fence IS DISTINCT FROM NEW.run_fence
      OR OLD.control_revision IS DISTINCT FROM NEW.control_revision
      OR OLD.context_manifest_id IS DISTINCT FROM NEW.context_manifest_id
      OR OLD.context_manifest_version IS DISTINCT FROM NEW.context_manifest_version
      OR OLD.issued_at IS DISTINCT FROM NEW.issued_at
      OR OLD.expires_at IS DISTINCT FROM NEW.expires_at THEN
    RAISE EXCEPTION 'RuntimeRunDispatch claims and expiry are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state <> 1 OR NEW.state NOT IN (2, 3, 4) THEN
    RAISE EXCEPTION 'Resolved RuntimeRunDispatch state cannot transition'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.state = 2 AND (
    EXISTS (SELECT 1 FROM domain.run_cancellation_intents WHERE tenant_id = NEW.tenant_id AND run_id = NEW.run_id)
    OR EXISTS (SELECT 1 FROM domain.run_safety_barriers WHERE tenant_id = NEW.tenant_id AND task_id = NEW.task_id AND state = 1)
  ) THEN
    RAISE EXCEPTION 'Cancellation intent or active RunSafetyBarrier blocks RuntimeRunDispatch admission'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.resolved_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_run_dispatches_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_run_dispatches
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_run_dispatch_lifecycle();

CREATE FUNCTION domain.invalidate_dispatches_on_never_admitted_cancel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.disposition = 3 THEN
    UPDATE domain.runtime_run_dispatches
    SET state = 4
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND state = 1;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER runtime_run_dispatches_invalidate_on_never_admitted_cancel
AFTER INSERT ON domain.run_cancellation_intents
FOR EACH ROW
EXECUTE FUNCTION domain.invalidate_dispatches_on_never_admitted_cancel();

CREATE FUNCTION domain.charge_runtime_control_envelope_slot(
  p_tenant_id text,
  p_runtime_id text,
  p_runtime_generation bigint,
  p_run_id text,
  p_device_id text,
  p_sequence bigint,
  p_kind smallint,
  p_approval_state smallint
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  res domain.runtime_control_run_reservations%ROWTYPE;
BEGIN
  SELECT * INTO res
  FROM domain.runtime_control_run_reservations
  WHERE tenant_id = p_tenant_id
    AND runtime_id = p_runtime_id
    AND runtime_generation = p_runtime_generation
    AND run_id = p_run_id
  FOR UPDATE;
  IF NOT FOUND OR res.state <> 1 OR res.device_id <> p_device_id THEN
    RAISE EXCEPTION 'ControlEnvelope append requires an ACTIVE Run reservation matching Device'
      USING ERRCODE = 'check_violation';
  END IF;

  IF res.terminal_control_sequence IS NOT NULL THEN
    RAISE EXCEPTION 'ControlEnvelope cannot append after RUN_TERMINAL for the same Run reservation'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_kind = 1 OR (p_kind = 2 AND p_approval_state IN (1, 2)) THEN
    IF res.invalidation_notified THEN
      RAISE EXCEPTION 'General dispatch or approval-grant hints cannot emit after authority invalidation'
        USING ERRCODE = 'check_violation';
    END IF;
    IF res.general_slots_used >= 112 THEN
      RAISE EXCEPTION 'Run control general slot budget (112) exhausted; stop reserve is protected'
        USING ERRCODE = 'check_violation';
    END IF;
    IF p_kind = 2 AND p_approval_state = 1 THEN
      IF res.prepared_actions >= 16 THEN
        RAISE EXCEPTION 'Run prepared-action notification ceiling (16) exhausted'
          USING ERRCODE = 'check_violation';
      END IF;
      res.prepared_actions := res.prepared_actions + 1;
    END IF;
    res.general_slots_used := res.general_slots_used + 1;
  ELSIF p_kind = 2 AND p_approval_state IN (3, 4, 5) AND res.general_slots_used < 112 THEN
    res.general_slots_used := res.general_slots_used + 1;
  ELSE
    IF p_kind = 3 THEN
      IF res.invalidation_notified THEN
        RAISE EXCEPTION 'Repeated AUTHORITY_INVALIDATED hint after first invalidation is forbidden'
          USING ERRCODE = 'check_violation';
      END IF;
      res.invalidation_notified := TRUE;
    END IF;
    IF res.stop_slots_used >= 16 OR res.general_slots_used + res.stop_slots_used >= 128 THEN
      RAISE EXCEPTION 'Run control stop-reserve slot budget (16 / 128 total) exhausted'
        USING ERRCODE = 'check_violation';
    END IF;
    res.stop_slots_used := res.stop_slots_used + 1;
    IF p_kind = 5 THEN
      res.terminal_control_sequence := p_sequence;
    END IF;
  END IF;

  UPDATE domain.runtime_control_run_reservations
  SET
    prepared_actions = res.prepared_actions,
    general_slots_used = res.general_slots_used,
    stop_slots_used = res.stop_slots_used,
    invalidation_notified = res.invalidation_notified,
    terminal_control_sequence = res.terminal_control_sequence
  WHERE tenant_id = p_tenant_id
    AND runtime_id = p_runtime_id
    AND runtime_generation = p_runtime_generation
    AND run_id = p_run_id;
END;
$$;

CREATE FUNCTION domain.prepare_runtime_control_envelope_append()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_row domain.task_runs%ROWTYPE;
  stream_state smallint;
  stream_mode smallint;
  stream_head bigint;
  disp_row domain.runtime_run_dispatches%ROWTYPE;
BEGIN
  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Reservation -> Envelope.
  SELECT * INTO run_row
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;
  IF NOT FOUND
      OR NEW.agent_actor_id <> run_row.agent_actor_id
      OR NEW.device_id <> run_row.execution_device_id
      OR NEW.owner_generation > run_row.owner_generation
      OR NEW.run_fence > run_row.run_fence
      OR NEW.control_revision > run_row.control_revision THEN
    RAISE EXCEPTION 'ControlEnvelope ownership and control_revision must match TaskRun'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT state, consumer_mode, head_sequence
  INTO stream_state, stream_mode, stream_head
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
  FOR UPDATE;
  IF NOT FOUND OR stream_state = 3 OR stream_mode <> 1 THEN
    RAISE EXCEPTION 'ControlEnvelope append requires a non-retired runtime-control/1 stream'
      USING ERRCODE = 'check_violation';
  END IF;

  IF stream_head = 9223372036854775807 OR NEW.sequence <> stream_head + 1 THEN
    RAISE EXCEPTION 'ControlEnvelope sequence must advance contiguously by one'
      USING ERRCODE = 'serialization_failure';
  END IF;

  IF NEW.kind = 1 THEN
    SELECT * INTO disp_row
    FROM domain.runtime_run_dispatches
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND dispatch_id = NEW.dispatch_id;
    IF NOT FOUND
        OR disp_row.context_manifest_id <> NEW.dispatch_manifest_id
        OR disp_row.context_manifest_version <> NEW.dispatch_manifest_version
        OR disp_row.expires_at IS DISTINCT FROM NEW.dispatch_expires_at THEN
      RAISE EXCEPTION 'DispatchAvailableHint must match committed RuntimeRunDispatch metadata'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM domain.charge_runtime_control_envelope_slot(
    NEW.tenant_id, NEW.runtime_id, NEW.runtime_generation, NEW.run_id,
    NEW.device_id, NEW.sequence, NEW.kind, NEW.approval_state
  );

  UPDATE domain.runtime_control_streams
  SET head_sequence = NEW.sequence
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation;

  NEW.committed_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_envelopes_append_guard
BEFORE INSERT ON domain.runtime_control_envelopes
FOR EACH ROW
EXECUTE FUNCTION domain.prepare_runtime_control_envelope_append();

CREATE FUNCTION domain.enforce_runtime_control_envelope_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  stream_floor bigint;
  stream_checkpoint bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ControlEnvelopes are immutable once committed'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT retained_floor_sequence, checkpoint_sequence
  INTO stream_floor, stream_checkpoint
  FROM domain.runtime_control_streams
  WHERE tenant_id = OLD.tenant_id
    AND runtime_id = OLD.runtime_id
    AND runtime_generation = OLD.runtime_generation;

  IF NOT FOUND OR OLD.sequence > stream_checkpoint OR OLD.sequence >= stream_floor THEN
    RAISE EXCEPTION 'Unacknowledged ControlEnvelopes cannot be purged before checkpoint and retained floor advance'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN OLD;
END;
$$;

CREATE TRIGGER runtime_control_envelopes_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_control_envelopes
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_envelope_lifecycle();

CREATE FUNCTION domain.purge_checkpointed_runtime_control_prefix(
  p_tenant_id text,
  p_runtime_id text,
  p_runtime_generation bigint,
  p_new_retained_floor bigint
)
RETURNS bigint
LANGUAGE plpgsql
AS $$
DECLARE
  current_floor bigint;
  current_checkpoint bigint;
  purged bigint;
BEGIN
  SELECT retained_floor_sequence, checkpoint_sequence
  INTO current_floor, current_checkpoint
  FROM domain.runtime_control_streams
  WHERE tenant_id = p_tenant_id
    AND runtime_id = p_runtime_id
    AND runtime_generation = p_runtime_generation
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RuntimeControlStream not found for checkpointed prefix purge'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_new_retained_floor < current_floor OR p_new_retained_floor > current_checkpoint + 1 THEN
    RAISE EXCEPTION 'Retained floor advance must lie within [retained_floor_sequence, checkpoint_sequence + 1]'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_new_retained_floor > current_floor THEN
    UPDATE domain.runtime_control_streams
    SET retained_floor_sequence = p_new_retained_floor
    WHERE tenant_id = p_tenant_id
      AND runtime_id = p_runtime_id
      AND runtime_generation = p_runtime_generation;
  END IF;

  DELETE FROM domain.runtime_control_envelopes
  WHERE tenant_id = p_tenant_id
    AND runtime_id = p_runtime_id
    AND runtime_generation = p_runtime_generation
    AND sequence < p_new_retained_floor;
  GET DIAGNOSTICS purged = ROW_COUNT;

  RETURN purged;
END;
$$;

CREATE FUNCTION domain.enforce_runtime_control_ack_receipt_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  stream_row domain.runtime_control_streams%ROWTYPE;
  next_checkpoint bigint;
BEGIN
  IF NEW.receipt_state <> 1 OR NEW.expired_at IS NOT NULL THEN
    RAISE EXCEPTION 'RuntimeControlAckReceipt must be created ACTIVE'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: RuntimeControlStream -> AckReceipt.
  SELECT * INTO stream_row
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
  FOR UPDATE;
  IF NOT FOUND
      OR stream_row.state <> 1
      OR stream_row.consumer_mode <> 1
      OR stream_row.connection_epoch = 0
      OR NEW.connection_epoch <> stream_row.connection_epoch THEN
    RAISE EXCEPTION 'AcknowledgeControl requires an ACTIVE runtime-control/1 stream matching current connection_epoch'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.acknowledged_sequence < stream_row.retained_floor_sequence
      OR NEW.acknowledged_sequence > stream_row.head_sequence
      OR NEW.acknowledged_sequence > stream_row.checkpoint_sequence + 1 THEN
    RAISE EXCEPTION 'AcknowledgeControl sequence must be retained, delivered, and have all predecessors acknowledged'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.runtime_control_envelopes
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
    AND sequence = NEW.acknowledged_sequence
    AND delivery_id = NEW.acknowledged_delivery_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AcknowledgeControl delivery_id and sequence must match a committed ControlEnvelope'
      USING ERRCODE = 'check_violation';
  END IF;

  next_checkpoint := GREATEST(stream_row.checkpoint_sequence, NEW.acknowledged_sequence);
  NEW.committed_checkpoint_sequence := next_checkpoint;
  NEW.acknowledged_at := CURRENT_TIMESTAMP;

  IF next_checkpoint > stream_row.checkpoint_sequence THEN
    UPDATE domain.runtime_control_streams
    SET checkpoint_sequence = next_checkpoint
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_ack_receipts_insert_guard
BEFORE INSERT ON domain.runtime_control_ack_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_ack_receipt_insert();

CREATE FUNCTION domain.enforce_runtime_control_ack_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeControlAckReceipts and tombstones cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.ack_receipt_id IS DISTINCT FROM NEW.ack_receipt_id
      OR OLD.operator_actor_type IS DISTINCT FROM NEW.operator_actor_type
      OR OLD.operator_actor_id IS DISTINCT FROM NEW.operator_actor_id
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.rpc_method IS DISTINCT FROM NEW.rpc_method
      OR OLD.operation_id IS DISTINCT FROM NEW.operation_id
      OR OLD.connection_epoch IS DISTINCT FROM NEW.connection_epoch
      OR OLD.acknowledged_delivery_id IS DISTINCT FROM NEW.acknowledged_delivery_id
      OR OLD.acknowledged_sequence IS DISTINCT FROM NEW.acknowledged_sequence
      OR OLD.handling_outcome IS DISTINCT FROM NEW.handling_outcome
      OR OLD.committed_checkpoint_sequence IS DISTINCT FROM NEW.committed_checkpoint_sequence
      OR OLD.request_commitment IS DISTINCT FROM NEW.request_commitment
      OR OLD.acknowledged_at IS DISTINCT FROM NEW.acknowledged_at THEN
    RAISE EXCEPTION 'RuntimeControlAckReceipt namespace, sequence, checkpoint, and commitment are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.receipt_state <> 1 OR NEW.receipt_state <> 2 THEN
    RAISE EXCEPTION 'RuntimeControlAckReceipt may only transition once from ACTIVE to RETENTION_EXPIRED tombstone'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.expired_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_ack_receipts_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_control_ack_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_ack_receipt_lifecycle();
