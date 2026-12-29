CREATE FUNCTION domain.reconciliation_text_is_minimized(reason_text text, allow_empty boolean)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    reason_text IS NOT NULL
    AND reason_text = btrim(reason_text)
    AND octet_length(reason_text) <= 256
    AND reason_text !~ '[[:cntrl:]]'
    AND (allow_empty OR reason_text <> '')
$$;

CREATE TABLE domain.runtime_reconciliation_assignments (
  tenant_id text NOT NULL,
  assignment_id text NOT NULL,
  assignment_revision bigint NOT NULL DEFAULT 1,
  task_id text NOT NULL,
  run_id text NOT NULL,
  operator_actor_type smallint NOT NULL,
  operator_actor_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  device_id text NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  worker_incarnation_id text NOT NULL,
  audience text NOT NULL DEFAULT 'threadline.runtime-cleanup-report',
  credential_id text NOT NULL,
  token_digest bytea NOT NULL,
  target_cancellation_intent_id text,
  target_safety_barrier_id text,
  state smallint NOT NULL DEFAULT 1,
  issued_at timestamp with time zone NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  revoked_at timestamp with time zone,
  PRIMARY KEY (tenant_id, assignment_id),
  CONSTRAINT runtime_reconciliation_assignments_run_assignment_unique
    UNIQUE (tenant_id, run_id, assignment_id),
  CONSTRAINT runtime_reconciliation_assignments_owner_worker_unique
    UNIQUE (tenant_id, run_id, owner_generation, worker_incarnation_id),
  CONSTRAINT runtime_reconciliation_assignments_credential_unique
    UNIQUE (tenant_id, credential_id),
  CONSTRAINT runtime_reconciliation_assignments_token_digest_unique
    UNIQUE (token_digest),
  CONSTRAINT runtime_reconciliation_assignments_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT runtime_reconciliation_assignments_stream_identity_fk
    FOREIGN KEY (
      tenant_id, runtime_id, runtime_generation,
      operator_actor_type, operator_actor_id, device_id
    )
      REFERENCES domain.runtime_control_streams (
        tenant_id, runtime_id, runtime_generation,
        operator_actor_type, operator_actor_id, device_id
      ),
  CONSTRAINT runtime_reconciliation_assignments_target_intent_fk
    FOREIGN KEY (tenant_id, run_id, target_cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT runtime_reconciliation_assignments_target_barrier_fk
    FOREIGN KEY (tenant_id, task_id, run_id, target_safety_barrier_id)
      REFERENCES domain.run_safety_barriers (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT runtime_reconciliation_assignments_identifiers_valid
    CHECK (
      operator_actor_type = 1
      AND audience = 'threadline.runtime-cleanup-report'
      AND domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(assignment_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(operator_actor_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(worker_incarnation_id)
      AND domain.task_control_id_is_valid(credential_id)
      AND (
        target_cancellation_intent_id IS NULL
        OR domain.task_control_id_is_valid(target_cancellation_intent_id)
      )
      AND (
        target_safety_barrier_id IS NULL
        OR domain.task_control_id_is_valid(target_safety_barrier_id)
      )
    ),
  CONSTRAINT runtime_reconciliation_assignments_bounds_valid
    CHECK (
      assignment_revision > 0
      AND runtime_generation > 0
      AND owner_generation > 0
      AND run_fence > 0
      AND octet_length(token_digest) = 32
      AND token_digest <> decode(repeat('00', 32), 'hex')
      AND expires_at > issued_at
      AND expires_at <= issued_at + INTERVAL '30 minutes'
    ),
  CONSTRAINT runtime_reconciliation_assignments_state_consistent
    CHECK (
      (state IN (1, 2) AND revoked_at IS NULL)
      OR (state = 3 AND revoked_at IS NOT NULL)
    )
);

CREATE TABLE domain.runtime_reconciliation_credential_ledger (
  tenant_id text NOT NULL,
  assignment_id text NOT NULL,
  assignment_revision bigint NOT NULL,
  credential_id text NOT NULL,
  token_digest bytea NOT NULL,
  recorded_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, assignment_id, assignment_revision),
  CONSTRAINT runtime_reconciliation_credential_ledger_credential_unique
    UNIQUE (tenant_id, credential_id),
  CONSTRAINT runtime_reconciliation_credential_ledger_digest_unique
    UNIQUE (token_digest),
  CONSTRAINT runtime_reconciliation_credential_ledger_assignment_fk
    FOREIGN KEY (tenant_id, assignment_id)
      REFERENCES domain.runtime_reconciliation_assignments (tenant_id, assignment_id),
  CONSTRAINT runtime_reconciliation_credential_ledger_bounds_valid
    CHECK (
      assignment_revision > 0
      AND domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(assignment_id)
      AND domain.task_control_id_is_valid(credential_id)
      AND octet_length(token_digest) = 32
      AND token_digest <> decode(repeat('00', 32), 'hex')
    )
);

CREATE TABLE domain.run_cleanup_evidences (
  tenant_id text NOT NULL,
  evidence_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  reconciliation_assignment_id text,
  reconciliation_assignment_revision bigint,
  cancellation_intent_id text,
  safety_barrier_id text,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  device_id text NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  worker_incarnation_id text NOT NULL,
  containment_profile_id text NOT NULL,
  evidence_format_version integer NOT NULL,
  verdict smallint NOT NULL,
  minimized_reason text NOT NULL DEFAULT '',
  recorded_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, evidence_id),
  CONSTRAINT run_cleanup_evidences_run_evidence_unique
    UNIQUE (tenant_id, run_id, evidence_id),
  CONSTRAINT run_cleanup_evidences_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT run_cleanup_evidences_assignment_fk
    FOREIGN KEY (tenant_id, run_id, reconciliation_assignment_id)
      REFERENCES domain.runtime_reconciliation_assignments (tenant_id, run_id, assignment_id),
  CONSTRAINT run_cleanup_evidences_intent_fk
    FOREIGN KEY (tenant_id, run_id, cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT run_cleanup_evidences_barrier_fk
    FOREIGN KEY (tenant_id, task_id, run_id, safety_barrier_id)
      REFERENCES domain.run_safety_barriers (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT run_cleanup_evidences_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(evidence_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(worker_incarnation_id)
      AND domain.task_control_id_is_valid(containment_profile_id)
      AND domain.reconciliation_text_is_minimized(minimized_reason, TRUE)
      AND (
        reconciliation_assignment_id IS NULL
        OR domain.task_control_id_is_valid(reconciliation_assignment_id)
      )
      AND (
        cancellation_intent_id IS NULL
        OR domain.task_control_id_is_valid(cancellation_intent_id)
      )
      AND (
        safety_barrier_id IS NULL
        OR domain.task_control_id_is_valid(safety_barrier_id)
      )
    ),
  CONSTRAINT run_cleanup_evidences_values_valid
    CHECK (
      runtime_generation > 0
      AND owner_generation > 0
      AND run_fence > 0
      AND evidence_format_version > 0
      AND verdict IN (1, 2, 3)
      AND (
        (verdict = 1 AND containment_profile_id <> 'tl-slice-a-synthetic-no-worker')
        OR (verdict = 2 AND containment_profile_id = 'tl-slice-a-synthetic-no-worker')
        OR verdict = 3
      )
      AND (
        (
          reconciliation_assignment_id IS NULL
          AND reconciliation_assignment_revision IS NULL
        )
        OR
        (
          reconciliation_assignment_id IS NOT NULL
          AND reconciliation_assignment_revision IS NOT NULL
          AND reconciliation_assignment_revision > 0
          AND (cancellation_intent_id IS NOT NULL OR safety_barrier_id IS NOT NULL)
        )
      )
    )
);

CREATE TABLE domain.run_safety_barrier_resolutions (
  tenant_id text NOT NULL,
  resolution_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  safety_barrier_id text NOT NULL,
  owner_generation bigint NOT NULL,
  verifier_actor_type smallint NOT NULL,
  verifier_actor_id text NOT NULL,
  verification_source text NOT NULL,
  cleanup_evidence_id text,
  reconciled_approval_id text,
  audit_event_id text NOT NULL,
  minimized_rationale text NOT NULL,
  resolved_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, resolution_id),
  CONSTRAINT run_safety_barrier_resolutions_one_per_barrier
    UNIQUE (tenant_id, safety_barrier_id),
  CONSTRAINT run_safety_barrier_resolutions_task_run_resolution_unique
    UNIQUE (tenant_id, task_id, run_id, resolution_id),
  CONSTRAINT run_safety_barrier_resolutions_barrier_fk
    FOREIGN KEY (tenant_id, task_id, run_id, safety_barrier_id)
      REFERENCES domain.run_safety_barriers (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT run_safety_barrier_resolutions_verifier_member_fk
    FOREIGN KEY (tenant_id, verifier_actor_type, verifier_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_safety_barrier_resolutions_evidence_fk
    FOREIGN KEY (tenant_id, run_id, cleanup_evidence_id)
      REFERENCES domain.run_cleanup_evidences (tenant_id, run_id, evidence_id),
  CONSTRAINT run_safety_barrier_resolutions_approval_fk
    FOREIGN KEY (tenant_id, task_id, run_id, reconciled_approval_id)
      REFERENCES domain.run_approvals (tenant_id, task_id, run_id, approval_id),
  CONSTRAINT run_safety_barrier_resolutions_identifiers_valid
    CHECK (
      verifier_actor_type IN (1, 3)
      AND owner_generation > 0
      AND domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(resolution_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(safety_barrier_id)
      AND domain.task_control_id_is_valid(verifier_actor_id)
      AND domain.task_control_id_is_valid(verification_source)
      AND domain.task_control_id_is_valid(audit_event_id)
      AND domain.reconciliation_text_is_minimized(minimized_rationale, FALSE)
      AND (cleanup_evidence_id IS NULL OR domain.task_control_id_is_valid(cleanup_evidence_id))
      AND (reconciled_approval_id IS NULL OR domain.task_control_id_is_valid(reconciled_approval_id))
    )
);

ALTER TABLE domain.run_safety_barriers
  ADD CONSTRAINT run_safety_barriers_clearance_resolution_fk
  FOREIGN KEY (tenant_id, task_id, run_id, clearance_reconciliation_id)
  REFERENCES domain.run_safety_barrier_resolutions (tenant_id, task_id, run_id, resolution_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE domain.runtime_authority_receipts (
  tenant_id text NOT NULL,
  receipt_id text NOT NULL,
  namespace_kind smallint NOT NULL,
  operator_actor_type smallint,
  operator_actor_id text,
  reconciliation_assignment_id text,
  device_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  owner_generation bigint NOT NULL,
  worker_incarnation_id text,
  rpc_method text NOT NULL,
  operation_id text NOT NULL,
  request_commitment bytea NOT NULL,
  admission_id text,
  dispatch_id text,
  execution_lease_id text,
  approval_id text,
  decision_revision bigint,
  action_id text,
  action_version bigint,
  consumption_id text,
  cleanup_evidence_id text,
  committed_terminal_state smallint,
  cancellation_intent_id text,
  cancellation_disposition smallint,
  safety_barrier_id text,
  safety_barrier_state smallint,
  result_control_revision bigint NOT NULL,
  receipt_state smallint NOT NULL DEFAULT 1,
  committed_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expired_at timestamp with time zone,
  PRIMARY KEY (tenant_id, receipt_id),
  CONSTRAINT runtime_authority_receipts_organization_fk
    FOREIGN KEY (tenant_id)
      REFERENCES domain.organizations (tenant_id),
  CONSTRAINT runtime_authority_receipts_operator_member_fk
    FOREIGN KEY (tenant_id, operator_actor_type, operator_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT runtime_authority_receipts_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT runtime_authority_receipts_stream_fk
    FOREIGN KEY (tenant_id, runtime_id, runtime_generation)
      REFERENCES domain.runtime_control_streams (tenant_id, runtime_id, runtime_generation),
  CONSTRAINT runtime_authority_receipts_assignment_fk
    FOREIGN KEY (tenant_id, run_id, reconciliation_assignment_id)
      REFERENCES domain.runtime_reconciliation_assignments (tenant_id, run_id, assignment_id),
  CONSTRAINT runtime_authority_receipts_dispatch_fk
    FOREIGN KEY (tenant_id, run_id, dispatch_id)
      REFERENCES domain.runtime_run_dispatches (tenant_id, run_id, dispatch_id),
  CONSTRAINT runtime_authority_receipts_lease_fk
    FOREIGN KEY (tenant_id, run_id, execution_lease_id)
      REFERENCES domain.run_execution_leases (tenant_id, run_id, lease_id),
  CONSTRAINT runtime_authority_receipts_approval_fk
    FOREIGN KEY (tenant_id, task_id, run_id, approval_id)
      REFERENCES domain.run_approvals (tenant_id, task_id, run_id, approval_id),
  CONSTRAINT runtime_authority_receipts_evidence_fk
    FOREIGN KEY (tenant_id, run_id, cleanup_evidence_id)
      REFERENCES domain.run_cleanup_evidences (tenant_id, run_id, evidence_id),
  CONSTRAINT runtime_authority_receipts_intent_fk
    FOREIGN KEY (tenant_id, run_id, cancellation_intent_id)
      REFERENCES domain.run_cancellation_intents (tenant_id, run_id, cancellation_intent_id),
  CONSTRAINT runtime_authority_receipts_barrier_fk
    FOREIGN KEY (tenant_id, task_id, run_id, safety_barrier_id)
      REFERENCES domain.run_safety_barriers (tenant_id, task_id, run_id, safety_barrier_id),
  CONSTRAINT runtime_authority_receipts_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(receipt_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(rpc_method)
      AND domain.task_operation_id_is_valid(operation_id)
      AND (operator_actor_id IS NULL OR domain.task_control_id_is_valid(operator_actor_id))
      AND (
        reconciliation_assignment_id IS NULL
        OR domain.task_control_id_is_valid(reconciliation_assignment_id)
      )
      AND (worker_incarnation_id IS NULL OR domain.task_control_id_is_valid(worker_incarnation_id))
      AND (admission_id IS NULL OR domain.task_control_id_is_valid(admission_id))
      AND (dispatch_id IS NULL OR domain.task_control_id_is_valid(dispatch_id))
      AND (execution_lease_id IS NULL OR domain.task_control_id_is_valid(execution_lease_id))
      AND (approval_id IS NULL OR domain.task_control_id_is_valid(approval_id))
      AND (action_id IS NULL OR domain.task_control_id_is_valid(action_id))
      AND (consumption_id IS NULL OR domain.task_control_id_is_valid(consumption_id))
      AND (cleanup_evidence_id IS NULL OR domain.task_control_id_is_valid(cleanup_evidence_id))
      AND (cancellation_intent_id IS NULL OR domain.task_control_id_is_valid(cancellation_intent_id))
      AND (safety_barrier_id IS NULL OR domain.task_control_id_is_valid(safety_barrier_id))
    ),
  CONSTRAINT runtime_authority_receipts_namespace_valid
    CHECK (
      runtime_generation > 0
      AND owner_generation > 0
      AND result_control_revision > 0
      AND octet_length(request_commitment) = 32
      AND (
        (
          namespace_kind = 1
          AND operator_actor_type = 1
          AND operator_actor_id IS NOT NULL
          AND rpc_method IN (
            'threadline.runtime.v1.RuntimeGatewayService/AdmitRun',
            'threadline.runtime.v1.RuntimeGatewayService/AdmitAction'
          )
        )
        OR
        (
          namespace_kind = 2
          AND (
            (operator_actor_type IS NULL AND operator_actor_id IS NULL)
            OR (operator_actor_type = 1 AND operator_actor_id IS NOT NULL)
          )
          AND rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/ReportCleanup'
        )
      )
    ),
  CONSTRAINT runtime_authority_receipts_outcome_valid
    CHECK (
      (
        rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AdmitRun'
        AND worker_incarnation_id IS NOT NULL
        AND admission_id IS NOT NULL
        AND dispatch_id IS NOT NULL
        AND execution_lease_id IS NOT NULL
        AND reconciliation_assignment_id IS NOT NULL
        AND approval_id IS NULL AND decision_revision IS NULL
        AND action_id IS NULL AND action_version IS NULL AND consumption_id IS NULL
        AND cleanup_evidence_id IS NULL AND committed_terminal_state IS NULL
        AND cancellation_intent_id IS NULL AND cancellation_disposition IS NULL
        AND safety_barrier_id IS NULL AND safety_barrier_state IS NULL
      )
      OR
      (
        rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AdmitAction'
        AND worker_incarnation_id IS NULL
        AND admission_id IS NULL AND dispatch_id IS NULL
        AND execution_lease_id IS NULL AND reconciliation_assignment_id IS NULL
        AND approval_id IS NOT NULL
        AND decision_revision IS NOT NULL AND decision_revision > 0
        AND action_id IS NOT NULL
        AND action_version IS NOT NULL AND action_version > 0
        AND consumption_id IS NOT NULL
        AND cleanup_evidence_id IS NULL AND committed_terminal_state IS NULL
        AND cancellation_intent_id IS NULL AND cancellation_disposition IS NULL
        AND safety_barrier_id IS NULL AND safety_barrier_state IS NULL
      )
      OR
      (
        rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/ReportCleanup'
        AND reconciliation_assignment_id IS NOT NULL
        AND worker_incarnation_id IS NOT NULL
        AND cleanup_evidence_id IS NOT NULL
        AND admission_id IS NULL AND dispatch_id IS NULL AND execution_lease_id IS NULL
        AND approval_id IS NULL AND decision_revision IS NULL
        AND action_id IS NULL AND action_version IS NULL AND consumption_id IS NULL
        AND (cancellation_intent_id IS NOT NULL OR safety_barrier_id IS NOT NULL)
        AND (
          (
            committed_terminal_state = 7
            AND cancellation_intent_id IS NOT NULL
            AND cancellation_disposition = 2
            AND safety_barrier_id IS NULL
            AND safety_barrier_state IS NULL
          )
          OR
          (
            committed_terminal_state = 6
            AND (cancellation_disposition IS NULL OR cancellation_disposition = 4)
            AND safety_barrier_id IS NOT NULL
            AND safety_barrier_state IN (1, 2)
          )
        )
      )
    ),
  CONSTRAINT runtime_authority_receipts_tombstone_consistent
    CHECK (
      (receipt_state = 1 AND expired_at IS NULL)
      OR (receipt_state = 2 AND expired_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX runtime_authority_receipts_runtime_ns_unique
ON domain.runtime_authority_receipts (
  tenant_id, operator_actor_type, operator_actor_id, device_id,
  runtime_id, runtime_generation, run_id, owner_generation,
  rpc_method, operation_id
)
WHERE namespace_kind = 1;

CREATE UNIQUE INDEX runtime_authority_receipts_cleanup_ns_unique
ON domain.runtime_authority_receipts (
  tenant_id, reconciliation_assignment_id, device_id,
  runtime_id, runtime_generation, run_id, owner_generation,
  worker_incarnation_id, rpc_method, operation_id
)
WHERE namespace_kind = 2;

CREATE UNIQUE INDEX runtime_authority_receipts_admission_id_unique
ON domain.runtime_authority_receipts (tenant_id, admission_id)
WHERE admission_id IS NOT NULL;

CREATE FUNCTION domain.enforce_runtime_reconciliation_assignment_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_admitted boolean;
  run_runtime text;
  run_runtime_gen bigint;
  run_device text;
  run_owner_gen bigint;
  current_fence bigint;
  stream_state smallint;
BEGIN
  IF NEW.assignment_revision <> 1
      OR NEW.state <> 1
      OR NEW.revoked_at IS NOT NULL
      OR NEW.expires_at > CURRENT_TIMESTAMP + INTERVAL '30 minutes' THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment must be created ACTIVE at revision 1 within 30m of Core time'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Assignment.
  SELECT
    ever_admitted, target_runtime_id, target_runtime_generation,
    execution_device_id, owner_generation, run_fence
  INTO
    run_admitted, run_runtime, run_runtime_gen,
    run_device, run_owner_gen, current_fence
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;
  IF NOT FOUND
      OR NOT run_admitted
      OR NEW.runtime_id <> run_runtime
      OR NEW.runtime_generation <> run_runtime_gen
      OR NEW.device_id <> run_device THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment requires an admitted TaskRun matching Runtime and Device'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT (
    (NEW.owner_generation = run_owner_gen AND NEW.run_fence = current_fence)
    OR EXISTS (
      SELECT 1
      FROM domain.run_execution_leases
      WHERE tenant_id = NEW.tenant_id
        AND run_id = NEW.run_id
        AND runtime_id = NEW.runtime_id
        AND runtime_generation = NEW.runtime_generation
        AND device_id = NEW.device_id
        AND owner_generation = NEW.owner_generation
        AND run_fence = NEW.run_fence
    )
  ) THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment owner_generation and run_fence must match admitted Run ownership'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT state
  INTO stream_state
  FROM domain.runtime_control_streams
  WHERE tenant_id = NEW.tenant_id
    AND runtime_id = NEW.runtime_id
    AND runtime_generation = NEW.runtime_generation
  FOR SHARE;
  IF NOT FOUND OR stream_state = 3 THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment requires a non-retired RuntimeControlStream generation'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_reconciliation_assignments_insert_guard
BEFORE INSERT ON domain.runtime_reconciliation_assignments
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_reconciliation_assignment_insert();

CREATE FUNCTION domain.enforce_runtime_reconciliation_assignment_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  stream_state smallint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignments are immutable audit provenance and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.assignment_id IS DISTINCT FROM NEW.assignment_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.operator_actor_type IS DISTINCT FROM NEW.operator_actor_type
      OR OLD.operator_actor_id IS DISTINCT FROM NEW.operator_actor_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.run_fence IS DISTINCT FROM NEW.run_fence
      OR OLD.worker_incarnation_id IS DISTINCT FROM NEW.worker_incarnation_id
      OR OLD.audience IS DISTINCT FROM NEW.audience THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment owner, worker, and audience binding are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF (
    OLD.target_cancellation_intent_id IS NOT NULL
    AND NEW.target_cancellation_intent_id IS DISTINCT FROM OLD.target_cancellation_intent_id
  ) OR (
    OLD.target_safety_barrier_id IS NOT NULL
    AND NEW.target_safety_barrier_id IS DISTINCT FROM OLD.target_safety_barrier_id
  ) THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment target intent or safety barrier cannot be broadened or retargeted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.assignment_revision = OLD.assignment_revision + 1 THEN
    SELECT state
    INTO stream_state
    FROM domain.runtime_control_streams
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
    FOR SHARE;
    IF NOT FOUND
        OR stream_state = 3
        OR NEW.state <> 1
        OR NEW.revoked_at IS NOT NULL
        OR NEW.credential_id = OLD.credential_id
        OR NEW.token_digest = OLD.token_digest
        OR NEW.issued_at < OLD.issued_at
        OR NEW.expires_at > CURRENT_TIMESTAMP + INTERVAL '30 minutes' THEN
      RAISE EXCEPTION 'RuntimeReconciliationAssignment rotation requires a non-retired stream, fresh credential/digest, and <=30m TTL'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.assignment_revision <> OLD.assignment_revision
      OR OLD.credential_id IS DISTINCT FROM NEW.credential_id
      OR OLD.token_digest IS DISTINCT FROM NEW.token_digest
      OR OLD.issued_at IS DISTINCT FROM NEW.issued_at
      OR OLD.expires_at IS DISTINCT FROM NEW.expires_at
      OR OLD.target_cancellation_intent_id IS DISTINCT FROM NEW.target_cancellation_intent_id
      OR OLD.target_safety_barrier_id IS DISTINCT FROM NEW.target_safety_barrier_id THEN
    RAISE EXCEPTION 'RuntimeReconciliationAssignment credentials and targets cannot change without advancing assignment_revision'
      USING ERRCODE = 'check_violation';
  END IF;

  IF (OLD.state = 1 AND NEW.state NOT IN (2, 3))
      OR (OLD.state = 2 AND NEW.state <> 3)
      OR OLD.state = 3 THEN
    RAISE EXCEPTION 'Illegal RuntimeReconciliationAssignment state transition without rotation'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.state = 3 THEN
    NEW.revoked_at := COALESCE(NEW.revoked_at, CURRENT_TIMESTAMP);
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_reconciliation_assignments_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_reconciliation_assignments
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_reconciliation_assignment_lifecycle();

CREATE FUNCTION domain.record_runtime_reconciliation_credential_ledger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO domain.runtime_reconciliation_credential_ledger (
    tenant_id,
    assignment_id,
    assignment_revision,
    credential_id,
    token_digest
  ) VALUES (
    NEW.tenant_id,
    NEW.assignment_id,
    NEW.assignment_revision,
    NEW.credential_id,
    NEW.token_digest
  );
  RETURN NULL;
END;
$$;

CREATE TRIGGER runtime_reconciliation_assignments_record_credential
AFTER INSERT OR UPDATE OF assignment_revision ON domain.runtime_reconciliation_assignments
FOR EACH ROW
EXECUTE FUNCTION domain.record_runtime_reconciliation_credential_ledger();

CREATE FUNCTION domain.enforce_reconciliation_ledger_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Reconciliation credential ledger and cleanup records are append-only and immutable'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER runtime_reconciliation_credential_ledger_immutable_guard
BEFORE UPDATE OR DELETE ON domain.runtime_reconciliation_credential_ledger
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_reconciliation_ledger_immutability();

CREATE FUNCTION domain.enforce_run_cleanup_evidence_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_admitted boolean;
  run_runtime text;
  run_runtime_gen bigint;
  run_device text;
  run_owner_gen bigint;
  current_fence bigint;
  assign_row domain.runtime_reconciliation_assignments%ROWTYPE;
BEGIN
  -- Deterministic lock order: TaskRun -> ReconciliationAssignment -> CleanupEvidence.
  SELECT
    ever_admitted, target_runtime_id, target_runtime_generation,
    execution_device_id, owner_generation, run_fence
  INTO
    run_admitted, run_runtime, run_runtime_gen,
    run_device, run_owner_gen, current_fence
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;
  IF NOT FOUND
      OR NOT run_admitted
      OR NEW.runtime_id <> run_runtime
      OR NEW.runtime_generation <> run_runtime_gen
      OR NEW.device_id <> run_device THEN
    RAISE EXCEPTION 'RunCleanupEvidence requires an admitted TaskRun matching Runtime and Device'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT (
    (NEW.owner_generation = run_owner_gen AND NEW.run_fence = current_fence)
    OR EXISTS (
      SELECT 1
      FROM domain.run_execution_leases
      WHERE tenant_id = NEW.tenant_id
        AND run_id = NEW.run_id
        AND runtime_id = NEW.runtime_id
        AND runtime_generation = NEW.runtime_generation
        AND device_id = NEW.device_id
        AND owner_generation = NEW.owner_generation
        AND run_fence = NEW.run_fence
    )
  ) THEN
    RAISE EXCEPTION 'RunCleanupEvidence owner_generation and run_fence must match admitted Run ownership'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.run_cleanup_evidences
  WHERE tenant_id = NEW.tenant_id
    AND run_id = NEW.run_id
    AND owner_generation = NEW.owner_generation
    AND (
      worker_incarnation_id <> NEW.worker_incarnation_id
      OR (containment_profile_id = 'tl-slice-a-synthetic-no-worker')
         <> (NEW.containment_profile_id = 'tl-slice-a-synthetic-no-worker')
    );
  IF FOUND THEN
    RAISE EXCEPTION 'RunCleanupEvidence worker_incarnation_id and synthetic-vs-native containment class cannot change within an owner_generation'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.reconciliation_assignment_id IS NOT NULL THEN
    SELECT *
    INTO assign_row
    FROM domain.runtime_reconciliation_assignments
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND assignment_id = NEW.reconciliation_assignment_id
    FOR SHARE;
    IF NOT FOUND
        OR assign_row.state <> 1
        OR CURRENT_TIMESTAMP >= assign_row.expires_at
        OR NEW.reconciliation_assignment_revision <> assign_row.assignment_revision THEN
      RAISE EXCEPTION 'RunCleanupEvidence requires an unexpired ACTIVE RuntimeReconciliationAssignment at the current revision'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.runtime_id <> assign_row.runtime_id
        OR NEW.runtime_generation <> assign_row.runtime_generation
        OR NEW.device_id <> assign_row.device_id
        OR NEW.owner_generation <> assign_row.owner_generation
        OR NEW.run_fence <> assign_row.run_fence
        OR NEW.worker_incarnation_id <> assign_row.worker_incarnation_id
        OR (
          assign_row.target_cancellation_intent_id IS NOT NULL
          AND NEW.cancellation_intent_id IS DISTINCT FROM assign_row.target_cancellation_intent_id
        )
        OR (
          assign_row.target_safety_barrier_id IS NOT NULL
          AND NEW.safety_barrier_id IS DISTINCT FROM assign_row.target_safety_barrier_id
        ) THEN
      RAISE EXCEPTION 'RunCleanupEvidence owner, worker, or target does not match RuntimeReconciliationAssignment'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.recorded_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_cleanup_evidences_insert_guard
BEFORE INSERT ON domain.run_cleanup_evidences
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_cleanup_evidence_insert();

CREATE TRIGGER run_cleanup_evidences_immutable_guard
BEFORE UPDATE OR DELETE ON domain.run_cleanup_evidences
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_reconciliation_ledger_immutability();

CREATE FUNCTION domain.enforce_run_safety_barrier_resolution_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  verifier_state smallint;
  barrier_state smallint;
  barrier_owner_gen bigint;
  barrier_source_approval text;
  barrier_clearance_id text;
  evidence_verdict smallint;
  evidence_owner_gen bigint;
  evidence_profile text;
BEGIN
  -- Deterministic lock order: Member -> Task -> TaskRun -> RunApproval -> CleanupEvidence -> SafetyBarrier -> Resolution.
  SELECT state
  INTO verifier_state
  FROM domain.members
  WHERE tenant_id = NEW.tenant_id
    AND actor_type = NEW.verifier_actor_type
    AND actor_id = NEW.verifier_actor_id
  FOR SHARE;
  IF NOT FOUND OR verifier_state <> 2 THEN
    RAISE EXCEPTION 'RunSafetyBarrierResolution requires an ACTIVE Human or Service verifier Member'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
  FOR SHARE;

  PERFORM 1
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;

  IF NEW.reconciled_approval_id IS NOT NULL THEN
    PERFORM 1
    FROM domain.run_approvals
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
      AND approval_id = NEW.reconciled_approval_id
    FOR SHARE;
  END IF;

  IF NEW.cleanup_evidence_id IS NOT NULL THEN
    SELECT verdict, owner_generation, containment_profile_id
    INTO evidence_verdict, evidence_owner_gen, evidence_profile
    FROM domain.run_cleanup_evidences
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND evidence_id = NEW.cleanup_evidence_id
    FOR SHARE;
    IF NOT FOUND OR evidence_verdict NOT IN (1, 2) THEN
      RAISE EXCEPTION 'RunSafetyBarrierResolution cleanup_evidence_id must have a verified non-failed cleanup verdict'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT state, owner_generation, source_approval_id, clearance_reconciliation_id
  INTO barrier_state, barrier_owner_gen, barrier_source_approval, barrier_clearance_id
  FROM domain.run_safety_barriers
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
    AND safety_barrier_id = NEW.safety_barrier_id
  FOR UPDATE;
  IF NOT FOUND
      OR NEW.owner_generation <> barrier_owner_gen
      OR NOT (
        barrier_state = 1
        OR (barrier_state = 2 AND barrier_clearance_id = NEW.resolution_id)
      ) THEN
    RAISE EXCEPTION 'RunSafetyBarrierResolution requires an ACTIVE RunSafetyBarrier matching owner_generation'
      USING ERRCODE = 'check_violation';
  END IF;

  IF barrier_source_approval IS NOT NULL
      AND NEW.reconciled_approval_id IS DISTINCT FROM barrier_source_approval THEN
    RAISE EXCEPTION 'Approval-sourced RunSafetyBarrierResolution must bind reconciled_approval_id to source_approval_id'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.cleanup_evidence_id IS NOT NULL THEN
    IF evidence_owner_gen <> barrier_owner_gen THEN
      RAISE EXCEPTION 'RunSafetyBarrierResolution cleanup_evidence_id must match barrier owner_generation'
        USING ERRCODE = 'check_violation';
    END IF;
    IF evidence_profile = 'tl-slice-a-synthetic-no-worker'
        AND EXISTS (
          SELECT 1
          FROM domain.run_cleanup_evidences
          WHERE tenant_id = NEW.tenant_id
            AND run_id = NEW.run_id
            AND owner_generation = barrier_owner_gen
            AND containment_profile_id <> 'tl-slice-a-synthetic-no-worker'
        ) THEN
      RAISE EXCEPTION 'Synthetic cleanup evidence cannot clear a native worker RunSafetyBarrier'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.resolved_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_safety_barrier_resolutions_insert_guard
BEFORE INSERT ON domain.run_safety_barrier_resolutions
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_safety_barrier_resolution_insert();

CREATE TRIGGER run_safety_barrier_resolutions_immutable_guard
BEFORE UPDATE OR DELETE ON domain.run_safety_barrier_resolutions
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_reconciliation_ledger_immutability();

CREATE FUNCTION domain.require_safety_barrier_resolution_applied()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
  FROM domain.run_safety_barriers
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
    AND safety_barrier_id = NEW.safety_barrier_id
    AND state = 2
    AND clearance_reconciliation_id = NEW.resolution_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RunSafetyBarrierResolution must atomically clear its target RunSafetyBarrier before commit'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.reconciled_approval_id IS NOT NULL THEN
    PERFORM 1
    FROM domain.run_approvals
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
      AND approval_id = NEW.reconciled_approval_id
      AND (consumption_id IS NULL OR action_reconciled);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'RunSafetyBarrierResolution reconciled_approval_id must be marked action_reconciled before commit'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER run_safety_barrier_resolutions_applied_at_commit
AFTER INSERT ON domain.run_safety_barrier_resolutions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION domain.require_safety_barrier_resolution_applied();

CREATE FUNCTION domain.enforce_runtime_authority_receipt_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_state smallint;
  run_admitted boolean;
  run_runtime text;
  run_runtime_gen bigint;
  run_device text;
  run_owner_gen bigint;
  assign_row domain.runtime_reconciliation_assignments%ROWTYPE;
  disp_state smallint;
  disp_worker text;
  ap_consumption text;
  ap_action_id text;
  ap_action_ver bigint;
  ap_decision_rev bigint;
  ev_worker text;
  ev_verdict smallint;
BEGIN
  IF NEW.receipt_state <> 1 OR NEW.expired_at IS NOT NULL THEN
    RAISE EXCEPTION 'RuntimeAuthorityReceipt must be created ACTIVE'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: TaskRun -> RuntimeControlStream -> Assignment -> Dispatch/Approval/CleanupEvidence -> SafetyBarrier -> Receipt.
  SELECT
    state, ever_admitted, target_runtime_id, target_runtime_generation,
    execution_device_id, owner_generation
  INTO
    run_state, run_admitted, run_runtime, run_runtime_gen,
    run_device, run_owner_gen
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR SHARE;
  IF NOT FOUND
      OR NOT run_admitted
      OR NEW.runtime_id <> run_runtime
      OR NEW.runtime_generation <> run_runtime_gen
      OR NEW.device_id <> run_device
      OR NEW.owner_generation > run_owner_gen THEN
    RAISE EXCEPTION 'RuntimeAuthorityReceipt requires an admitted TaskRun matching Runtime, Device, and owner_generation'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.namespace_kind = 1 THEN
    PERFORM 1
    FROM domain.runtime_control_streams
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
      AND operator_actor_type = NEW.operator_actor_type
      AND operator_actor_id = NEW.operator_actor_id
      AND device_id = NEW.device_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'RuntimeAuthorityReceipt runtime namespace principal must match enrolled RuntimeControlStream identity'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.reconciliation_assignment_id IS NOT NULL THEN
    SELECT *
    INTO assign_row
    FROM domain.runtime_reconciliation_assignments
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND assignment_id = NEW.reconciliation_assignment_id
    FOR SHARE;
    IF NOT FOUND
        OR NEW.runtime_id <> assign_row.runtime_id
        OR NEW.runtime_generation <> assign_row.runtime_generation
        OR NEW.device_id <> assign_row.device_id
        OR NEW.owner_generation <> assign_row.owner_generation
        OR NEW.worker_incarnation_id IS DISTINCT FROM assign_row.worker_incarnation_id THEN
      RAISE EXCEPTION 'RuntimeAuthorityReceipt must match bound RuntimeReconciliationAssignment identity'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AdmitRun' THEN
    SELECT state, admitted_worker_incarnation_id
    INTO disp_state, disp_worker
    FROM domain.runtime_run_dispatches
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND dispatch_id = NEW.dispatch_id
    FOR SHARE;
    IF NOT FOUND OR disp_state <> 2 OR disp_worker IS DISTINCT FROM NEW.worker_incarnation_id THEN
      RAISE EXCEPTION 'AdmitRun receipt requires an ADMITTED dispatch matching worker_incarnation_id'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.rpc_method = 'threadline.runtime.v1.RuntimeGatewayService/AdmitAction' THEN
    SELECT consumption_id, action_id, action_version, decision_revision
    INTO ap_consumption, ap_action_id, ap_action_ver, ap_decision_rev
    FROM domain.run_approvals
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
      AND approval_id = NEW.approval_id
    FOR SHARE;
    IF NOT FOUND
        OR ap_consumption IS DISTINCT FROM NEW.consumption_id
        OR ap_action_id <> NEW.action_id
        OR ap_action_ver <> NEW.action_version
        OR ap_decision_rev IS DISTINCT FROM NEW.decision_revision THEN
      RAISE EXCEPTION 'AdmitAction receipt must match committed ONCE RunApproval consumption'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT worker_incarnation_id, verdict
    INTO ev_worker, ev_verdict
    FROM domain.run_cleanup_evidences
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
      AND evidence_id = NEW.cleanup_evidence_id
    FOR SHARE;
    IF NOT FOUND
        OR ev_worker <> NEW.worker_incarnation_id
        OR run_state <> NEW.committed_terminal_state
        OR (NEW.committed_terminal_state = 7 AND ev_verdict NOT IN (1, 2))
        OR (NEW.committed_terminal_state = 6 AND ev_verdict = 3 AND NEW.safety_barrier_state <> 1) THEN
      RAISE EXCEPTION 'ReportCleanup receipt must match committed terminal TaskRun state and RunCleanupEvidence verdict'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.safety_barrier_id IS NOT NULL THEN
      PERFORM 1
      FROM domain.run_safety_barriers
      WHERE tenant_id = NEW.tenant_id
        AND task_id = NEW.task_id
        AND run_id = NEW.run_id
        AND safety_barrier_id = NEW.safety_barrier_id
        AND state = NEW.safety_barrier_state
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ReportCleanup receipt safety_barrier_state must match committed RunSafetyBarrier state'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  NEW.committed_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_authority_receipts_insert_guard
BEFORE INSERT ON domain.runtime_authority_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_authority_receipt_insert();

CREATE FUNCTION domain.enforce_runtime_authority_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RuntimeAuthorityReceipts and tombstones cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.receipt_id IS DISTINCT FROM NEW.receipt_id
      OR OLD.namespace_kind IS DISTINCT FROM NEW.namespace_kind
      OR OLD.operator_actor_type IS DISTINCT FROM NEW.operator_actor_type
      OR OLD.operator_actor_id IS DISTINCT FROM NEW.operator_actor_id
      OR OLD.reconciliation_assignment_id IS DISTINCT FROM NEW.reconciliation_assignment_id
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.worker_incarnation_id IS DISTINCT FROM NEW.worker_incarnation_id
      OR OLD.rpc_method IS DISTINCT FROM NEW.rpc_method
      OR OLD.operation_id IS DISTINCT FROM NEW.operation_id
      OR OLD.request_commitment IS DISTINCT FROM NEW.request_commitment
      OR OLD.admission_id IS DISTINCT FROM NEW.admission_id
      OR OLD.dispatch_id IS DISTINCT FROM NEW.dispatch_id
      OR OLD.execution_lease_id IS DISTINCT FROM NEW.execution_lease_id
      OR OLD.approval_id IS DISTINCT FROM NEW.approval_id
      OR OLD.decision_revision IS DISTINCT FROM NEW.decision_revision
      OR OLD.action_id IS DISTINCT FROM NEW.action_id
      OR OLD.action_version IS DISTINCT FROM NEW.action_version
      OR OLD.consumption_id IS DISTINCT FROM NEW.consumption_id
      OR OLD.cleanup_evidence_id IS DISTINCT FROM NEW.cleanup_evidence_id
      OR OLD.committed_terminal_state IS DISTINCT FROM NEW.committed_terminal_state
      OR OLD.cancellation_intent_id IS DISTINCT FROM NEW.cancellation_intent_id
      OR OLD.cancellation_disposition IS DISTINCT FROM NEW.cancellation_disposition
      OR OLD.safety_barrier_id IS DISTINCT FROM NEW.safety_barrier_id
      OR OLD.safety_barrier_state IS DISTINCT FROM NEW.safety_barrier_state
      OR OLD.result_control_revision IS DISTINCT FROM NEW.result_control_revision
      OR OLD.committed_at IS DISTINCT FROM NEW.committed_at THEN
    RAISE EXCEPTION 'RuntimeAuthorityReceipt binding, commitment, and outcome fields are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.receipt_state <> 1 OR NEW.receipt_state <> 2 THEN
    RAISE EXCEPTION 'RuntimeAuthorityReceipt may only transition once from ACTIVE to RETENTION_EXPIRED'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.expired_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_authority_receipts_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.runtime_authority_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_authority_receipt_lifecycle();

CREATE FUNCTION domain.enforce_runtime_control_stream_reconciliation_retire()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.state = 3 AND OLD.state <> 3 THEN
    PERFORM 1
    FROM domain.runtime_reconciliation_assignments
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
      AND state = 1;
    IF FOUND THEN
      RAISE EXCEPTION 'RuntimeControlStream cannot retire while ACTIVE RuntimeReconciliationAssignments remain'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_streams_reconciliation_retire_guard
BEFORE UPDATE OF state ON domain.runtime_control_streams
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_stream_reconciliation_retire();

CREATE FUNCTION domain.enforce_runtime_control_reservation_reconciliation_release()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_admitted boolean;
BEGIN
  IF OLD.state = 1 AND NEW.state = 2 THEN
    SELECT ever_admitted
    INTO run_admitted
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
    FOR SHARE;

    IF FOUND AND run_admitted THEN
      IF NOT (
        EXISTS (
          SELECT 1
          FROM domain.run_cleanup_evidences
          WHERE tenant_id = NEW.tenant_id
            AND run_id = NEW.run_id
            AND verdict IN (1, 2)
        )
        OR EXISTS (
          SELECT 1
          FROM domain.run_safety_barriers
          WHERE tenant_id = NEW.tenant_id
            AND task_id = NEW.task_id
            AND run_id = NEW.run_id
            AND state = 2
        )
      ) THEN
        RAISE EXCEPTION 'Admitted TaskRun reservation release requires verified cleanup evidence or cleared safety barrier'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_control_run_reservations_reconciliation_release_guard
BEFORE UPDATE OF state ON domain.runtime_control_run_reservations
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_runtime_control_reservation_reconciliation_release();
