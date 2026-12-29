CREATE FUNCTION domain.capability_list_is_canonical(caps smallint[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    caps IS NOT NULL
    AND array_ndims(caps) = 1
    AND array_lower(caps, 1) = 1
    AND cardinality(caps) BETWEEN 1 AND 14
    AND NOT EXISTS (
      SELECT 1
      FROM generate_subscripts(caps, 1) AS i
      WHERE caps[i] IS NULL
        OR caps[i] NOT BETWEEN 1 AND 14
        OR (i > 1 AND caps[i] <= caps[i - 1])
    )
$$;

CREATE FUNCTION domain.scope_list_is_canonical(entries text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT
    entries IS NOT NULL
    AND (
      cardinality(entries) = 0
      OR (
        array_ndims(entries) = 1
        AND array_lower(entries, 1) = 1
        AND cardinality(entries) <= 64
        AND NOT EXISTS (
          SELECT 1
          FROM generate_subscripts(entries, 1) AS i
          WHERE entries[i] IS NULL
            OR entries[i] = ''
            OR entries[i] <> btrim(entries[i])
            OR octet_length(entries[i]) > 256
            OR entries[i] ~ '[*?[:cntrl:]]'
            OR entries[i] ~ '^[[:space:]]|[[:space:]]$'
            OR (
              i > 1
              AND convert_to(entries[i], 'UTF8') <= convert_to(entries[i - 1], 'UTF8')
            )
        )
      )
    )
$$;

CREATE TABLE domain.run_approvals (
  tenant_id text NOT NULL,
  approval_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  target_runtime_id text NOT NULL,
  target_device_id text NOT NULL,
  owner_generation bigint NOT NULL,
  run_fence bigint NOT NULL,
  requested_action text NOT NULL,
  action_id text NOT NULL,
  action_version bigint NOT NULL,
  adapter_id text NOT NULL,
  adapter_version bigint NOT NULL,
  action_operation text NOT NULL,
  argument_encoding text NOT NULL,
  binding_profile smallint NOT NULL,
  action_commitment bytea NOT NULL,
  requested_capabilities smallint[] NOT NULL,
  scope_channel_ids text[] NOT NULL DEFAULT '{}',
  scope_dm_ids text[] NOT NULL DEFAULT '{}',
  scope_event_ids text[] NOT NULL DEFAULT '{}',
  scope_thread_ids text[] NOT NULL DEFAULT '{}',
  scope_file_ids text[] NOT NULL DEFAULT '{}',
  scope_workspace_binding_ids text[] NOT NULL DEFAULT '{}',
  scope_workspace_path_prefixes text[] NOT NULL DEFAULT '{}',
  scope_tool_ids text[] NOT NULL DEFAULT '{}',
  authored_profile_mode smallint NOT NULL,
  authored_profile_id text NOT NULL,
  authored_format_version integer NOT NULL,
  justification_ciphertext bytea,
  justification_e2ee_group_id text,
  justification_epoch bigint,
  justification_crypto_profile text,
  justification_envelope_version integer,
  dev_justification_opaque_payload bytea,
  decision_note_ciphertext bytea,
  decision_note_e2ee_group_id text,
  decision_note_epoch bigint,
  decision_note_crypto_profile text,
  decision_note_envelope_version integer,
  dev_decision_note_opaque_payload bytea,
  state smallint NOT NULL,
  scope smallint NOT NULL,
  policy_version text NOT NULL,
  eligible_approvers_sealed boolean NOT NULL DEFAULT FALSE,
  decided_by_actor_type smallint,
  decided_by_actor_id text,
  decision_revision bigint,
  issued_capability_grant_id text,
  consumption_id text,
  action_reconciled boolean NOT NULL DEFAULT FALSE,
  requested_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp with time zone NOT NULL,
  decided_at timestamp with time zone,
  consumed_at timestamp with time zone,
  revoked_at timestamp with time zone,
  PRIMARY KEY (tenant_id, approval_id),
  CONSTRAINT run_approvals_run_approval_unique
    UNIQUE (tenant_id, run_id, approval_id),
  CONSTRAINT run_approvals_task_run_approval_unique
    UNIQUE (tenant_id, task_id, run_id, approval_id),
  CONSTRAINT run_approvals_action_version_unique
    UNIQUE (tenant_id, run_id, action_id, action_version),
  CONSTRAINT run_approvals_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT run_approvals_decider_member_fk
    FOREIGN KEY (tenant_id, decided_by_actor_type, decided_by_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_approvals_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(approval_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(target_runtime_id)
      AND domain.task_control_id_is_valid(target_device_id)
      AND domain.task_control_id_is_valid(requested_action)
      AND domain.task_control_id_is_valid(action_id)
      AND domain.task_control_id_is_valid(adapter_id)
      AND domain.task_control_id_is_valid(action_operation)
      AND domain.task_control_id_is_valid(argument_encoding)
      AND domain.task_control_id_is_valid(policy_version)
      AND (decided_by_actor_id IS NULL OR domain.task_control_id_is_valid(decided_by_actor_id))
      AND (issued_capability_grant_id IS NULL OR domain.task_control_id_is_valid(issued_capability_grant_id))
      AND (consumption_id IS NULL OR domain.task_control_id_is_valid(consumption_id))
    ),
  CONSTRAINT run_approvals_generations_positive
    CHECK (
      owner_generation > 0
      AND run_fence > 0
      AND action_version > 0
      AND adapter_version > 0
    ),
  CONSTRAINT run_approvals_binding_commitment_valid
    CHECK (
      binding_profile = 1
      AND octet_length(action_commitment) = 32
    ),
  CONSTRAINT run_approvals_capabilities_and_scope_canonical
    CHECK (
      domain.capability_list_is_canonical(requested_capabilities)
      AND domain.scope_list_is_canonical(scope_channel_ids)
      AND domain.scope_list_is_canonical(scope_dm_ids)
      AND domain.scope_list_is_canonical(scope_event_ids)
      AND domain.scope_list_is_canonical(scope_thread_ids)
      AND domain.scope_list_is_canonical(scope_file_ids)
      AND domain.scope_list_is_canonical(scope_workspace_binding_ids)
      AND domain.scope_list_is_canonical(scope_workspace_path_prefixes)
      AND domain.scope_list_is_canonical(scope_tool_ids)
    ),
  CONSTRAINT run_approvals_authored_mode_exclusive
    CHECK (
      (
        authored_profile_mode = 1
        AND authored_profile_id <> 'tl-slice-a-dev-authored'
        AND authored_profile_id <> 'tl-plaintext-slice-a'
        AND authored_format_version > 0
        AND justification_ciphertext IS NOT NULL
        AND octet_length(justification_ciphertext) BETWEEN 1 AND 65536
        AND justification_e2ee_group_id IS NOT NULL
        AND domain.task_control_id_is_valid(justification_e2ee_group_id)
        AND justification_epoch IS NOT NULL AND justification_epoch > 0
        AND justification_crypto_profile IS NOT NULL AND justification_crypto_profile = authored_profile_id
        AND justification_envelope_version IS NOT NULL AND justification_envelope_version = authored_format_version
        AND dev_justification_opaque_payload IS NULL
        AND dev_decision_note_opaque_payload IS NULL
        AND (
          (
            decision_note_ciphertext IS NULL
            AND decision_note_e2ee_group_id IS NULL
            AND decision_note_epoch IS NULL
            AND decision_note_crypto_profile IS NULL
            AND decision_note_envelope_version IS NULL
          )
          OR
          (
            decision_note_ciphertext IS NOT NULL
            AND octet_length(decision_note_ciphertext) BETWEEN 1 AND 65536
            AND decision_note_e2ee_group_id IS NOT NULL
            AND domain.task_control_id_is_valid(decision_note_e2ee_group_id)
            AND decision_note_epoch IS NOT NULL AND decision_note_epoch > 0
            AND decision_note_crypto_profile IS NOT NULL AND decision_note_crypto_profile = authored_profile_id
            AND decision_note_envelope_version IS NOT NULL AND decision_note_envelope_version = authored_format_version
          )
        )
      )
      OR
      (
        authored_profile_mode = 2
        AND authored_profile_id = 'tl-slice-a-dev-authored'
        AND authored_format_version = 1
        AND dev_justification_opaque_payload IS NOT NULL
        AND octet_length(dev_justification_opaque_payload) BETWEEN 1 AND 8192
        AND (dev_decision_note_opaque_payload IS NULL OR octet_length(dev_decision_note_opaque_payload) BETWEEN 0 AND 8192)
        AND justification_ciphertext IS NULL
        AND justification_e2ee_group_id IS NULL
        AND justification_epoch IS NULL
        AND justification_crypto_profile IS NULL
        AND justification_envelope_version IS NULL
        AND decision_note_ciphertext IS NULL
        AND decision_note_e2ee_group_id IS NULL
        AND decision_note_epoch IS NULL
        AND decision_note_crypto_profile IS NULL
        AND decision_note_envelope_version IS NULL
      )
    ),
  CONSTRAINT run_approvals_state_and_scope_known
    CHECK (
      state IN (1, 2, 3, 4, 5)
      AND scope = 1
      AND expires_at > requested_at
    ),
  CONSTRAINT run_approvals_decision_fields_consistent
    CHECK (
      (
        state = 1
        AND decided_by_actor_type IS NULL
        AND decided_by_actor_id IS NULL
        AND decision_revision IS NULL
        AND decided_at IS NULL
        AND issued_capability_grant_id IS NULL
        AND consumption_id IS NULL
        AND consumed_at IS NULL
        AND revoked_at IS NULL
        AND NOT action_reconciled
        AND decision_note_ciphertext IS NULL
        AND dev_decision_note_opaque_payload IS NULL
      )
      OR
      (
        state = 2
        AND decided_by_actor_type = 1
        AND decided_by_actor_id IS NOT NULL
        AND decision_revision IS NOT NULL AND decision_revision > 0
        AND decided_at IS NOT NULL
        AND issued_capability_grant_id IS NOT NULL
        AND revoked_at IS NULL
      )
      OR
      (
        state = 3
        AND decided_by_actor_type = 1
        AND decided_by_actor_id IS NOT NULL
        AND decision_revision IS NOT NULL AND decision_revision > 0
        AND decided_at IS NOT NULL
        AND issued_capability_grant_id IS NULL
        AND consumption_id IS NULL
        AND consumed_at IS NULL
        AND revoked_at IS NULL
        AND NOT action_reconciled
      )
      OR
      (
        state = 4
        AND decided_by_actor_type IS NULL
        AND decided_by_actor_id IS NULL
        AND decision_revision IS NOT NULL AND decision_revision > 0
        AND decided_at IS NULL
        AND issued_capability_grant_id IS NULL
        AND consumption_id IS NULL
        AND consumed_at IS NULL
        AND revoked_at IS NULL
        AND NOT action_reconciled
        AND decision_note_ciphertext IS NULL
        AND dev_decision_note_opaque_payload IS NULL
      )
      OR
      (
        state = 5
        AND decided_by_actor_type = 1
        AND decided_by_actor_id IS NOT NULL
        AND decision_revision IS NOT NULL AND decision_revision > 0
        AND decided_at IS NOT NULL
        AND issued_capability_grant_id IS NOT NULL
        AND revoked_at IS NOT NULL
      )
    ),
  CONSTRAINT run_approvals_consumption_consistent
    CHECK (
      (consumption_id IS NULL AND consumed_at IS NULL AND NOT action_reconciled)
      OR (consumption_id IS NOT NULL AND consumed_at IS NOT NULL AND state IN (2, 5))
    )
);

CREATE UNIQUE INDEX run_approvals_one_active_action_per_run
ON domain.run_approvals (tenant_id, run_id)
WHERE state = 1
   OR (state = 2 AND NOT action_reconciled)
   OR (consumption_id IS NOT NULL AND NOT action_reconciled);

CREATE UNIQUE INDEX run_approvals_consumption_id_unique
ON domain.run_approvals (tenant_id, consumption_id)
WHERE consumption_id IS NOT NULL;

CREATE UNIQUE INDEX run_approvals_issued_grant_unique
ON domain.run_approvals (tenant_id, issued_capability_grant_id)
WHERE issued_capability_grant_id IS NOT NULL;

ALTER TABLE domain.run_cancellation_intents
  ADD CONSTRAINT run_cancellation_intents_source_approval_fk
  FOREIGN KEY (tenant_id, run_id, source_approval_id)
  REFERENCES domain.run_approvals (tenant_id, run_id, approval_id);

ALTER TABLE domain.run_safety_barriers
  ADD CONSTRAINT run_safety_barriers_source_approval_fk
  FOREIGN KEY (tenant_id, run_id, source_approval_id)
  REFERENCES domain.run_approvals (tenant_id, run_id, approval_id);

CREATE TABLE domain.run_approval_eligible_approvers (
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  approval_id text NOT NULL,
  actor_type smallint NOT NULL,
  actor_id text NOT NULL,
  snapshotted_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, approval_id, actor_type, actor_id),
  CONSTRAINT run_approval_eligible_approvers_approval_fk
    FOREIGN KEY (tenant_id, run_id, approval_id)
      REFERENCES domain.run_approvals (tenant_id, run_id, approval_id),
  CONSTRAINT run_approval_eligible_approvers_member_fk
    FOREIGN KEY (tenant_id, actor_type, actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_approval_eligible_approvers_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(approval_id)
      AND domain.task_control_id_is_valid(actor_id)
    ),
  CONSTRAINT run_approval_eligible_approvers_is_human
    CHECK (actor_type = 1)
);

CREATE TABLE domain.run_capability_grants (
  tenant_id text NOT NULL,
  capability_grant_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  source_approval_id text,
  grantee_actor_type smallint NOT NULL,
  grantee_actor_id text NOT NULL,
  initiator_actor_type smallint NOT NULL,
  initiator_actor_id text NOT NULL,
  capabilities smallint[] NOT NULL,
  scope_channel_ids text[] NOT NULL DEFAULT '{}',
  scope_dm_ids text[] NOT NULL DEFAULT '{}',
  scope_event_ids text[] NOT NULL DEFAULT '{}',
  scope_thread_ids text[] NOT NULL DEFAULT '{}',
  scope_file_ids text[] NOT NULL DEFAULT '{}',
  scope_workspace_binding_ids text[] NOT NULL DEFAULT '{}',
  scope_workspace_path_prefixes text[] NOT NULL DEFAULT '{}',
  scope_tool_ids text[] NOT NULL DEFAULT '{}',
  state smallint NOT NULL,
  issued_at timestamp with time zone NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  revoked_at timestamp with time zone,
  nonce bytea NOT NULL,
  policy_version text NOT NULL,
  signature bytea NOT NULL,
  execution_device_id text NOT NULL,
  signature_profile smallint NOT NULL,
  signing_key_id text NOT NULL,
  signed_projection_version integer NOT NULL,
  PRIMARY KEY (tenant_id, capability_grant_id),
  CONSTRAINT run_capability_grants_nonce_unique
    UNIQUE (tenant_id, nonce),
  CONSTRAINT run_capability_grants_task_run_fk
    FOREIGN KEY (tenant_id, task_id, run_id)
      REFERENCES domain.task_runs (tenant_id, task_id, run_id),
  CONSTRAINT run_capability_grants_source_approval_fk
    FOREIGN KEY (tenant_id, run_id, source_approval_id)
      REFERENCES domain.run_approvals (tenant_id, run_id, approval_id),
  CONSTRAINT run_capability_grants_grantee_member_fk
    FOREIGN KEY (tenant_id, grantee_actor_type, grantee_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_capability_grants_initiator_member_fk
    FOREIGN KEY (tenant_id, initiator_actor_type, initiator_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT run_capability_grants_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(capability_grant_id)
      AND domain.task_control_id_is_valid(task_id)
      AND domain.task_control_id_is_valid(run_id)
      AND (source_approval_id IS NULL OR domain.task_control_id_is_valid(source_approval_id))
      AND domain.task_control_id_is_valid(grantee_actor_id)
      AND domain.task_control_id_is_valid(initiator_actor_id)
      AND domain.task_control_id_is_valid(policy_version)
      AND domain.task_control_id_is_valid(execution_device_id)
      AND domain.task_control_id_is_valid(signing_key_id)
      AND tenant_id !~ '[*?]'
      AND capability_grant_id !~ '[*?]'
      AND task_id !~ '[*?]'
      AND run_id !~ '[*?]'
      AND grantee_actor_id !~ '[*?]'
      AND initiator_actor_id !~ '[*?]'
      AND policy_version !~ '[*?]'
      AND execution_device_id !~ '[*?]'
      AND signing_key_id !~ '[*?]'
    ),
  CONSTRAINT run_capability_grants_actor_types_valid
    CHECK (grantee_actor_type = 2 AND initiator_actor_type = 1),
  CONSTRAINT run_capability_grants_projection_canonical
    CHECK (
      domain.capability_list_is_canonical(capabilities)
      AND domain.scope_list_is_canonical(scope_channel_ids)
      AND domain.scope_list_is_canonical(scope_dm_ids)
      AND domain.scope_list_is_canonical(scope_event_ids)
      AND domain.scope_list_is_canonical(scope_thread_ids)
      AND domain.scope_list_is_canonical(scope_file_ids)
      AND domain.scope_list_is_canonical(scope_workspace_binding_ids)
      AND domain.scope_list_is_canonical(scope_workspace_path_prefixes)
      AND domain.scope_list_is_canonical(scope_tool_ids)
      AND octet_length(nonce) = 32
      AND octet_length(signature) = 64
      AND signature_profile = 1
      AND signed_projection_version = 1
      AND expires_at > issued_at
    ),
  CONSTRAINT run_capability_grants_state_consistent
    CHECK (
      (state IN (1, 2) AND revoked_at IS NULL)
      OR (state = 3 AND revoked_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX run_capability_grants_one_per_approval
ON domain.run_capability_grants (tenant_id, source_approval_id)
WHERE source_approval_id IS NOT NULL;

CREATE TABLE domain.task_command_receipts (
  tenant_id text NOT NULL,
  receipt_id text NOT NULL,
  namespace_kind smallint NOT NULL,
  actor_type smallint NOT NULL,
  actor_id text NOT NULL,
  device_id text NOT NULL,
  runtime_id text,
  runtime_generation bigint,
  run_owner_generation bigint,
  rpc_method text NOT NULL,
  operation_id text NOT NULL,
  request_commitment bytea NOT NULL,
  receipt_state smallint NOT NULL DEFAULT 1,
  task_id text,
  context_manifest_id text,
  context_manifest_version bigint,
  run_id text,
  approval_id text,
  issued_capability_grant_id text,
  cancellation_intent_id text,
  decision_revision bigint,
  result_revision bigint,
  committed_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expired_at timestamp with time zone,
  PRIMARY KEY (tenant_id, receipt_id),
  CONSTRAINT task_command_receipts_organization_fk
    FOREIGN KEY (tenant_id)
      REFERENCES domain.organizations (tenant_id),
  CONSTRAINT task_command_receipts_actor_member_fk
    FOREIGN KEY (tenant_id, actor_type, actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT task_command_receipts_task_fk
    FOREIGN KEY (tenant_id, task_id)
      REFERENCES domain.tasks (tenant_id, task_id),
  CONSTRAINT task_command_receipts_run_fk
    FOREIGN KEY (tenant_id, run_id)
      REFERENCES domain.task_runs (tenant_id, run_id),
  CONSTRAINT task_command_receipts_approval_fk
    FOREIGN KEY (tenant_id, approval_id)
      REFERENCES domain.run_approvals (tenant_id, approval_id),
  CONSTRAINT task_command_receipts_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(receipt_id)
      AND domain.task_control_id_is_valid(actor_id)
      AND domain.task_control_id_is_valid(device_id)
      AND domain.task_control_id_is_valid(rpc_method)
      AND domain.task_operation_id_is_valid(operation_id)
      AND (runtime_id IS NULL OR domain.task_control_id_is_valid(runtime_id))
      AND (task_id IS NULL OR domain.task_control_id_is_valid(task_id))
      AND (context_manifest_id IS NULL OR domain.task_control_id_is_valid(context_manifest_id))
      AND (run_id IS NULL OR domain.task_control_id_is_valid(run_id))
      AND (approval_id IS NULL OR domain.task_control_id_is_valid(approval_id))
      AND (issued_capability_grant_id IS NULL OR domain.task_control_id_is_valid(issued_capability_grant_id))
      AND (cancellation_intent_id IS NULL OR domain.task_control_id_is_valid(cancellation_intent_id))
    ),
  CONSTRAINT task_command_receipts_namespace_valid
    CHECK (
      (
        namespace_kind = 1
        AND actor_type = 1
        AND runtime_id IS NULL
        AND runtime_generation IS NULL
        AND run_owner_generation IS NULL
        AND rpc_method IN (
          'threadline.task.v1.TaskService/CreateTask',
          'threadline.task.v1.RunService/StartRun',
          'threadline.task.v1.RunService/CancelRun',
          'threadline.task.v1.ApprovalService/DecideApproval',
          'threadline.task.v1.ApprovalService/RevokeApproval'
        )
      )
      OR
      (
        namespace_kind = 2
        AND actor_type = 1
        AND runtime_id IS NOT NULL
        AND runtime_generation IS NOT NULL AND runtime_generation > 0
        AND run_id IS NOT NULL
        AND run_owner_generation IS NOT NULL AND run_owner_generation > 0
        AND rpc_method IN (
          'threadline.runtime.v1.RuntimeGatewayService/SubmitRunEvents',
          'threadline.runtime.v1.RuntimeGatewayService/RequestApproval',
          'threadline.runtime.v1.RuntimeGatewayService/CompleteRun'
        )
      )
    ),
  CONSTRAINT task_command_receipts_commitment_and_revisions_valid
    CHECK (
      octet_length(request_commitment) = 32
      AND (context_manifest_version IS NULL OR context_manifest_version > 0)
      AND (decision_revision IS NULL OR decision_revision > 0)
      AND (result_revision IS NULL OR result_revision > 0)
    ),
  CONSTRAINT task_command_receipts_tombstone_consistent
    CHECK (
      (receipt_state = 1 AND expired_at IS NULL)
      OR (receipt_state = 2 AND expired_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX task_command_receipts_human_namespace_unique
ON domain.task_command_receipts (
  tenant_id, actor_type, actor_id, device_id, rpc_method, operation_id
)
WHERE namespace_kind = 1;

CREATE UNIQUE INDEX task_command_receipts_runtime_namespace_unique
ON domain.task_command_receipts (
  tenant_id, actor_type, actor_id, device_id,
  runtime_id, runtime_generation, run_id, run_owner_generation,
  rpc_method, operation_id
)
WHERE namespace_kind = 2;

CREATE TABLE domain.run_producer_receipts (
  tenant_id text NOT NULL,
  runtime_id text NOT NULL,
  runtime_generation bigint NOT NULL,
  run_id text NOT NULL,
  owner_generation bigint NOT NULL,
  producer_id text NOT NULL,
  producer_position bigint NOT NULL,
  producer_event_id text NOT NULL,
  event_type smallint NOT NULL,
  subject_id text,
  payload_commitment bytea NOT NULL,
  run_event_id text NOT NULL,
  canonical_sequence bigint NOT NULL,
  receipt_state smallint NOT NULL DEFAULT 1,
  committed_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expired_at timestamp with time zone,
  PRIMARY KEY (
    tenant_id, runtime_id, runtime_generation,
    run_id, owner_generation, producer_id, producer_position
  ),
  CONSTRAINT run_producer_receipts_event_id_unique
    UNIQUE (
      tenant_id, runtime_id, runtime_generation,
      run_id, owner_generation, producer_id, producer_event_id
    ),
  CONSTRAINT run_producer_receipts_canonical_event_unique
    UNIQUE (tenant_id, run_id, canonical_sequence),
  CONSTRAINT run_producer_receipts_run_fk
    FOREIGN KEY (tenant_id, run_id)
      REFERENCES domain.task_runs (tenant_id, run_id),
  CONSTRAINT run_producer_receipts_run_event_fk
    FOREIGN KEY (tenant_id, run_id, canonical_sequence, run_event_id)
      REFERENCES domain.run_events (tenant_id, run_id, sequence, run_event_id),
  CONSTRAINT run_producer_receipts_identifiers_valid
    CHECK (
      domain.task_control_id_is_valid(tenant_id)
      AND domain.task_control_id_is_valid(runtime_id)
      AND domain.task_control_id_is_valid(run_id)
      AND domain.task_control_id_is_valid(producer_id)
      AND domain.task_control_id_is_valid(producer_event_id)
      AND domain.task_control_id_is_valid(run_event_id)
      AND (subject_id IS NULL OR domain.task_control_id_is_valid(subject_id))
    ),
  CONSTRAINT run_producer_receipts_values_valid
    CHECK (
      runtime_generation > 0
      AND owner_generation > 0
      AND producer_position > 0
      AND canonical_sequence > 0
      AND event_type = 1
      AND octet_length(payload_commitment) = 32
    ),
  CONSTRAINT run_producer_receipts_tombstone_consistent
    CHECK (
      (receipt_state = 1 AND expired_at IS NULL)
      OR (receipt_state = 2 AND expired_at IS NOT NULL)
    )
);

CREATE FUNCTION domain.enforce_run_approval_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task_mode smallint;
  task_profile text;
  task_format integer;
  run_state smallint;
  run_admitted boolean;
  run_runtime text;
  run_device text;
  run_owner_gen bigint;
  current_fence bigint;
BEGIN
  IF NEW.state <> 1 OR NEW.eligible_approvers_sealed THEN
    RAISE EXCEPTION 'RunApproval must be created as an unsealed PENDING request'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Task -> Run -> Approval.
  SELECT authored_profile_mode, authored_profile_id, authored_format_version
  INTO task_mode, task_profile, task_format
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
  FOR SHARE;
  IF NOT FOUND
      OR NEW.authored_profile_mode <> task_mode
      OR NEW.authored_profile_id <> task_profile
      OR NEW.authored_format_version <> task_format THEN
    RAISE EXCEPTION 'RunApproval authored profile must match pinned Task authored profile'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT
    state, ever_admitted, target_runtime_id, execution_device_id, owner_generation, run_fence
  INTO
    run_state, run_admitted, run_runtime, run_device, run_owner_gen, current_fence
  FROM domain.task_runs
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND run_id = NEW.run_id
  FOR UPDATE;
  IF NOT FOUND OR NOT run_admitted OR run_state <> 2 THEN
    RAISE EXCEPTION 'RunApproval requires an admitted RUNNING TaskRun'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.target_runtime_id <> run_runtime
      OR NEW.target_device_id <> run_device
      OR NEW.owner_generation <> run_owner_gen
      OR NEW.run_fence <> current_fence THEN
    RAISE EXCEPTION 'RunApproval owner binding must match current TaskRun ownership'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.run_cancellation_intents
  WHERE tenant_id = NEW.tenant_id
    AND run_id = NEW.run_id;
  IF FOUND THEN
    RAISE EXCEPTION 'RunCancellationIntent blocks new RunApproval creation'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.run_safety_barriers
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND state = 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Active RunSafetyBarrier blocks new RunApproval creation'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.requested_at := CURRENT_TIMESTAMP;
  IF NEW.expires_at <= NEW.requested_at THEN
    RAISE EXCEPTION 'RunApproval expires_at must be strictly after requested_at'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_approvals_creation_guard
BEFORE INSERT ON domain.run_approvals
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_approval_creation();

CREATE FUNCTION domain.enforce_run_approval_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  approver_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunApprovals are immutable audit history and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.approval_id IS DISTINCT FROM NEW.approval_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.target_runtime_id IS DISTINCT FROM NEW.target_runtime_id
      OR OLD.target_device_id IS DISTINCT FROM NEW.target_device_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.run_fence IS DISTINCT FROM NEW.run_fence
      OR OLD.requested_action IS DISTINCT FROM NEW.requested_action
      OR OLD.action_id IS DISTINCT FROM NEW.action_id
      OR OLD.action_version IS DISTINCT FROM NEW.action_version
      OR OLD.adapter_id IS DISTINCT FROM NEW.adapter_id
      OR OLD.adapter_version IS DISTINCT FROM NEW.adapter_version
      OR OLD.action_operation IS DISTINCT FROM NEW.action_operation
      OR OLD.argument_encoding IS DISTINCT FROM NEW.argument_encoding
      OR OLD.binding_profile IS DISTINCT FROM NEW.binding_profile
      OR OLD.action_commitment IS DISTINCT FROM NEW.action_commitment
      OR OLD.requested_capabilities IS DISTINCT FROM NEW.requested_capabilities
      OR OLD.scope_channel_ids IS DISTINCT FROM NEW.scope_channel_ids
      OR OLD.scope_dm_ids IS DISTINCT FROM NEW.scope_dm_ids
      OR OLD.scope_event_ids IS DISTINCT FROM NEW.scope_event_ids
      OR OLD.scope_thread_ids IS DISTINCT FROM NEW.scope_thread_ids
      OR OLD.scope_file_ids IS DISTINCT FROM NEW.scope_file_ids
      OR OLD.scope_workspace_binding_ids IS DISTINCT FROM NEW.scope_workspace_binding_ids
      OR OLD.scope_workspace_path_prefixes IS DISTINCT FROM NEW.scope_workspace_path_prefixes
      OR OLD.scope_tool_ids IS DISTINCT FROM NEW.scope_tool_ids
      OR OLD.authored_profile_mode IS DISTINCT FROM NEW.authored_profile_mode
      OR OLD.authored_profile_id IS DISTINCT FROM NEW.authored_profile_id
      OR OLD.authored_format_version IS DISTINCT FROM NEW.authored_format_version
      OR OLD.justification_ciphertext IS DISTINCT FROM NEW.justification_ciphertext
      OR OLD.justification_e2ee_group_id IS DISTINCT FROM NEW.justification_e2ee_group_id
      OR OLD.justification_epoch IS DISTINCT FROM NEW.justification_epoch
      OR OLD.justification_crypto_profile IS DISTINCT FROM NEW.justification_crypto_profile
      OR OLD.justification_envelope_version IS DISTINCT FROM NEW.justification_envelope_version
      OR OLD.dev_justification_opaque_payload IS DISTINCT FROM NEW.dev_justification_opaque_payload
      OR OLD.scope IS DISTINCT FROM NEW.scope
      OR OLD.policy_version IS DISTINCT FROM NEW.policy_version
      OR OLD.requested_at IS DISTINCT FROM NEW.requested_at
      OR OLD.expires_at IS DISTINCT FROM NEW.expires_at THEN
    RAISE EXCEPTION 'RunApproval prepared-action binding, scope, and justification are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.eligible_approvers_sealed AND NOT NEW.eligible_approvers_sealed THEN
    RAISE EXCEPTION 'RunApproval eligible approvers cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT OLD.eligible_approvers_sealed THEN
    IF NOT NEW.eligible_approvers_sealed OR NEW.state <> 1 THEN
      RAISE EXCEPTION 'Unsealed RunApproval may only seal in PENDING state'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT count(*)
    INTO approver_count
    FROM domain.run_approval_eligible_approvers
    WHERE tenant_id = OLD.tenant_id
      AND approval_id = OLD.approval_id;
    IF approver_count < 1 OR approver_count > 16 THEN
      RAISE EXCEPTION 'RunApproval sealing requires 1 to 16 Human eligible approvers'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.state IN (3, 4) THEN
    RAISE EXCEPTION 'Terminal DENIED or EXPIRED RunApproval cannot transition'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.consumption_id IS NOT NULL
      AND (OLD.consumption_id IS DISTINCT FROM NEW.consumption_id
        OR OLD.consumed_at IS DISTINCT FROM NEW.consumed_at) THEN
    RAISE EXCEPTION 'Consumed ONCE RunApproval consumption identity is immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.action_reconciled AND NOT NEW.action_reconciled THEN
    RAISE EXCEPTION 'Reconciled RunApproval action outcome cannot be reverted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 1 THEN
    IF NEW.state NOT IN (2, 3, 4) OR NEW.decision_revision <> 1 OR NEW.consumption_id IS NOT NULL THEN
      RAISE EXCEPTION 'PENDING RunApproval must transition to APPROVED, DENIED, or EXPIRED at decision_revision 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state IN (2, 3) THEN
      PERFORM 1
      FROM domain.run_approval_eligible_approvers
      WHERE tenant_id = NEW.tenant_id
        AND approval_id = NEW.approval_id
        AND actor_type = NEW.decided_by_actor_type
        AND actor_id = NEW.decided_by_actor_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'RunApproval decider must belong to the sealed eligible-approver snapshot'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.state = 2 THEN
        PERFORM 1
        FROM domain.run_cancellation_intents
        WHERE tenant_id = NEW.tenant_id
          AND run_id = NEW.run_id;
        IF FOUND THEN
          RAISE EXCEPTION 'RunCancellationIntent blocks approving a PENDING RunApproval'
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      NEW.decided_at := CURRENT_TIMESTAMP;
    END IF;
    RETURN NEW;
  END IF;

  -- Once decided (state 2 or 5), decision note, decider, decided_at, and issued grant ID are immutable.
  IF OLD.decided_by_actor_type IS DISTINCT FROM NEW.decided_by_actor_type
      OR OLD.decided_by_actor_id IS DISTINCT FROM NEW.decided_by_actor_id
      OR OLD.decided_at IS DISTINCT FROM NEW.decided_at
      OR OLD.issued_capability_grant_id IS DISTINCT FROM NEW.issued_capability_grant_id
      OR OLD.decision_note_ciphertext IS DISTINCT FROM NEW.decision_note_ciphertext
      OR OLD.decision_note_e2ee_group_id IS DISTINCT FROM NEW.decision_note_e2ee_group_id
      OR OLD.decision_note_epoch IS DISTINCT FROM NEW.decision_note_epoch
      OR OLD.decision_note_crypto_profile IS DISTINCT FROM NEW.decision_note_crypto_profile
      OR OLD.decision_note_envelope_version IS DISTINCT FROM NEW.decision_note_envelope_version
      OR OLD.dev_decision_note_opaque_payload IS DISTINCT FROM NEW.dev_decision_note_opaque_payload THEN
    RAISE EXCEPTION 'Decided RunApproval decision metadata and note are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 5 THEN
    IF NEW.state <> 5
        OR OLD.decision_revision IS DISTINCT FROM NEW.decision_revision
        OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at
        OR (OLD.consumption_id IS NULL AND NEW.consumption_id IS NOT NULL) THEN
      RAISE EXCEPTION 'REVOKED RunApproval cannot grant new consumption or change revision'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- OLD.state = 2 (APPROVED): may consume once, reconcile after consumption, or transition to REVOKED (5).
  IF NEW.state = 5 THEN
    IF NEW.decision_revision <> OLD.decision_revision + 1
        OR (OLD.consumption_id IS NULL AND NEW.consumption_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Revoking an APPROVED RunApproval must advance decision_revision without consuming'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.revoked_at := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;

  IF NEW.state <> 2 OR NEW.decision_revision <> OLD.decision_revision THEN
    RAISE EXCEPTION 'Illegal APPROVED RunApproval state or revision change'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.consumption_id IS NULL AND NEW.consumption_id IS NOT NULL THEN
    IF CURRENT_TIMESTAMP >= OLD.expires_at THEN
      RAISE EXCEPTION 'Expired RunApproval cannot be consumed'
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1
    FROM domain.run_cancellation_intents
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id;
    IF FOUND THEN
      RAISE EXCEPTION 'RunCancellationIntent blocks ONCE action consumption'
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1
    FROM domain.run_safety_barriers
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND state = 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Active RunSafetyBarrier blocks ONCE action consumption'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.consumed_at := CURRENT_TIMESTAMP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER run_approvals_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.run_approvals
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_approval_lifecycle();

CREATE FUNCTION domain.require_run_approval_eligible_approvers_sealed()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  is_sealed boolean;
BEGIN
  SELECT eligible_approvers_sealed
  INTO is_sealed
  FROM domain.run_approvals
  WHERE tenant_id = NEW.tenant_id
    AND approval_id = NEW.approval_id;

  IF FOUND AND NOT is_sealed THEN
    RAISE EXCEPTION 'RunApproval eligible approvers must be sealed before commit'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER run_approvals_eligible_approvers_sealed_at_commit
AFTER INSERT ON domain.run_approvals
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION domain.require_run_approval_eligible_approvers_sealed();

CREATE FUNCTION domain.enforce_run_approval_eligible_approvers_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  approver_count integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'RunApproval eligible approvers are append-only during creation'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Member -> Approval.
  PERFORM 1
  FROM domain.members
  WHERE tenant_id = NEW.tenant_id
    AND actor_type = NEW.actor_type
    AND actor_id = NEW.actor_id
    AND state = 2
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RunApproval eligible approvers require an active Human Member'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.run_approvals
  WHERE tenant_id = NEW.tenant_id
    AND run_id = NEW.run_id
    AND approval_id = NEW.approval_id
    AND NOT eligible_approvers_sealed
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RunApproval eligible approvers require an unsealed Approval'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT count(*)
  INTO approver_count
  FROM domain.run_approval_eligible_approvers
  WHERE tenant_id = NEW.tenant_id
    AND approval_id = NEW.approval_id;
  IF approver_count >= 16 THEN
    RAISE EXCEPTION 'RunApproval supports at most 16 eligible approvers'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.snapshotted_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_approval_eligible_approvers_append_only_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_approval_eligible_approvers
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_approval_eligible_approvers_append_only();

CREATE FUNCTION domain.enforce_run_capability_grant_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_agent_id text;
  run_device_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunCapabilityGrants are immutable audit credentials and cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 1 OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'RunCapabilityGrant must be created ACTIVE'
        USING ERRCODE = 'check_violation';
    END IF;

    -- Deterministic lock order: Run -> Approval -> Grant.
    SELECT agent_actor_id, execution_device_id
    INTO run_agent_id, run_device_id
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND run_id = NEW.run_id
    FOR SHARE;
    IF NOT FOUND OR NEW.grantee_actor_id <> run_agent_id OR NEW.execution_device_id <> run_device_id THEN
      RAISE EXCEPTION 'RunCapabilityGrant grantee and execution_device_id must match TaskRun'
        USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
  END IF;

  -- All 16 v1 signed projection properties plus signature and source_approval_id are strictly immutable.
  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.capability_grant_id IS DISTINCT FROM NEW.capability_grant_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.source_approval_id IS DISTINCT FROM NEW.source_approval_id
      OR OLD.grantee_actor_type IS DISTINCT FROM NEW.grantee_actor_type
      OR OLD.grantee_actor_id IS DISTINCT FROM NEW.grantee_actor_id
      OR OLD.initiator_actor_type IS DISTINCT FROM NEW.initiator_actor_type
      OR OLD.initiator_actor_id IS DISTINCT FROM NEW.initiator_actor_id
      OR OLD.capabilities IS DISTINCT FROM NEW.capabilities
      OR OLD.scope_channel_ids IS DISTINCT FROM NEW.scope_channel_ids
      OR OLD.scope_dm_ids IS DISTINCT FROM NEW.scope_dm_ids
      OR OLD.scope_event_ids IS DISTINCT FROM NEW.scope_event_ids
      OR OLD.scope_thread_ids IS DISTINCT FROM NEW.scope_thread_ids
      OR OLD.scope_file_ids IS DISTINCT FROM NEW.scope_file_ids
      OR OLD.scope_workspace_binding_ids IS DISTINCT FROM NEW.scope_workspace_binding_ids
      OR OLD.scope_workspace_path_prefixes IS DISTINCT FROM NEW.scope_workspace_path_prefixes
      OR OLD.scope_tool_ids IS DISTINCT FROM NEW.scope_tool_ids
      OR OLD.issued_at IS DISTINCT FROM NEW.issued_at
      OR OLD.expires_at IS DISTINCT FROM NEW.expires_at
      OR OLD.nonce IS DISTINCT FROM NEW.nonce
      OR OLD.policy_version IS DISTINCT FROM NEW.policy_version
      OR OLD.signature IS DISTINCT FROM NEW.signature
      OR OLD.execution_device_id IS DISTINCT FROM NEW.execution_device_id
      OR OLD.signature_profile IS DISTINCT FROM NEW.signature_profile
      OR OLD.signing_key_id IS DISTINCT FROM NEW.signing_key_id
      OR OLD.signed_projection_version IS DISTINCT FROM NEW.signed_projection_version THEN
    RAISE EXCEPTION 'RunCapabilityGrant v1 signed projection and signature are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state <> 1 OR NEW.state NOT IN (2, 3) THEN
    RAISE EXCEPTION 'Terminal RunCapabilityGrant state cannot transition'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.state = 3 THEN
    NEW.revoked_at := CURRENT_TIMESTAMP;
  ELSE
    NEW.revoked_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_capability_grants_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_capability_grants
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_capability_grant_lifecycle();

CREATE FUNCTION domain.enforce_task_command_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'TaskCommandReceipts and tombstones cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_state <> 1 OR NEW.expired_at IS NOT NULL THEN
      RAISE EXCEPTION 'TaskCommandReceipt must be created ACTIVE'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.committed_at := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.receipt_id IS DISTINCT FROM NEW.receipt_id
      OR OLD.namespace_kind IS DISTINCT FROM NEW.namespace_kind
      OR OLD.actor_type IS DISTINCT FROM NEW.actor_type
      OR OLD.actor_id IS DISTINCT FROM NEW.actor_id
      OR OLD.device_id IS DISTINCT FROM NEW.device_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.run_owner_generation IS DISTINCT FROM NEW.run_owner_generation
      OR OLD.rpc_method IS DISTINCT FROM NEW.rpc_method
      OR OLD.operation_id IS DISTINCT FROM NEW.operation_id
      OR OLD.request_commitment IS DISTINCT FROM NEW.request_commitment
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.context_manifest_id IS DISTINCT FROM NEW.context_manifest_id
      OR OLD.context_manifest_version IS DISTINCT FROM NEW.context_manifest_version
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.approval_id IS DISTINCT FROM NEW.approval_id
      OR OLD.issued_capability_grant_id IS DISTINCT FROM NEW.issued_capability_grant_id
      OR OLD.cancellation_intent_id IS DISTINCT FROM NEW.cancellation_intent_id
      OR OLD.decision_revision IS DISTINCT FROM NEW.decision_revision
      OR OLD.result_revision IS DISTINCT FROM NEW.result_revision
      OR OLD.committed_at IS DISTINCT FROM NEW.committed_at THEN
    RAISE EXCEPTION 'TaskCommandReceipt namespace, request commitment, and outcome identities are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.receipt_state <> 1 OR NEW.receipt_state <> 2 THEN
    RAISE EXCEPTION 'TaskCommandReceipt may only transition once from ACTIVE to RETENTION_EXPIRED tombstone'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.expired_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_command_receipts_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.task_command_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_command_receipt_lifecycle();

CREATE FUNCTION domain.enforce_run_producer_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  run_admitted boolean;
  run_runtime text;
  run_runtime_gen bigint;
  run_owner_gen bigint;
  previous_position bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RunProducerReceipts and tombstones cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_state <> 1 OR NEW.expired_at IS NOT NULL THEN
      RAISE EXCEPTION 'RunProducerReceipt must be created ACTIVE'
        USING ERRCODE = 'check_violation';
    END IF;

    -- Deterministic lock order: Run -> ProducerReceipt.
    SELECT ever_admitted, target_runtime_id, target_runtime_generation, owner_generation
    INTO run_admitted, run_runtime, run_runtime_gen, run_owner_gen
    FROM domain.task_runs
    WHERE tenant_id = NEW.tenant_id
      AND run_id = NEW.run_id
    FOR UPDATE;
    IF NOT FOUND
        OR NOT run_admitted
        OR NEW.runtime_id <> run_runtime
        OR NEW.runtime_generation <> run_runtime_gen
        OR NEW.owner_generation <> run_owner_gen THEN
      RAISE EXCEPTION 'RunProducerReceipt requires an admitted TaskRun matching Runtime and owner generation'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT COALESCE(MAX(producer_position), 0)
    INTO previous_position
    FROM domain.run_producer_receipts
    WHERE tenant_id = NEW.tenant_id
      AND runtime_id = NEW.runtime_id
      AND runtime_generation = NEW.runtime_generation
      AND run_id = NEW.run_id
      AND owner_generation = NEW.owner_generation
      AND producer_id = NEW.producer_id;
    IF previous_position = 9223372036854775807
        OR NEW.producer_position <> previous_position + 1 THEN
      RAISE EXCEPTION 'RunProducerReceipt producer_position must advance contiguously from 1'
        USING ERRCODE = 'serialization_failure';
    END IF;

    NEW.committed_at := CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.runtime_id IS DISTINCT FROM NEW.runtime_id
      OR OLD.runtime_generation IS DISTINCT FROM NEW.runtime_generation
      OR OLD.run_id IS DISTINCT FROM NEW.run_id
      OR OLD.owner_generation IS DISTINCT FROM NEW.owner_generation
      OR OLD.producer_id IS DISTINCT FROM NEW.producer_id
      OR OLD.producer_position IS DISTINCT FROM NEW.producer_position
      OR OLD.producer_event_id IS DISTINCT FROM NEW.producer_event_id
      OR OLD.event_type IS DISTINCT FROM NEW.event_type
      OR OLD.subject_id IS DISTINCT FROM NEW.subject_id
      OR OLD.payload_commitment IS DISTINCT FROM NEW.payload_commitment
      OR OLD.run_event_id IS DISTINCT FROM NEW.run_event_id
      OR OLD.canonical_sequence IS DISTINCT FROM NEW.canonical_sequence
      OR OLD.committed_at IS DISTINCT FROM NEW.committed_at THEN
    RAISE EXCEPTION 'RunProducerReceipt identity, commitment, and canonical mapping are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.receipt_state <> 1 OR NEW.receipt_state <> 2 THEN
    RAISE EXCEPTION 'RunProducerReceipt may only transition once from ACTIVE to RETENTION_EXPIRED tombstone'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.expired_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER run_producer_receipts_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE ON domain.run_producer_receipts
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_run_producer_receipt_lifecycle();
