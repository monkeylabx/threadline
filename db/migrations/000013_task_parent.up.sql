CREATE TABLE domain.tasks (
  tenant_id text NOT NULL,
  task_id text NOT NULL,
  channel_id text NOT NULL,
  task_thread_id text NOT NULL,
  created_by_actor_type smallint NOT NULL,
  created_by_actor_id text NOT NULL,
  state smallint NOT NULL,
  priority smallint NOT NULL,
  target_runtime_id text NOT NULL,
  authored_profile_mode smallint NOT NULL,
  authored_profile_id text NOT NULL,
  authored_format_version integer NOT NULL,
  title_ciphertext bytea,
  title_e2ee_group_id text,
  title_epoch bigint,
  title_crypto_profile text,
  title_envelope_version integer,
  goal_ciphertext bytea,
  goal_e2ee_group_id text,
  goal_epoch bigint,
  goal_crypto_profile text,
  goal_envelope_version integer,
  dev_title_opaque_payload bytea,
  dev_goal_opaque_payload bytea,
  participants_sealed boolean NOT NULL DEFAULT FALSE,
  created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  due_at timestamp with time zone,
  completed_at timestamp with time zone,
  PRIMARY KEY (tenant_id, task_id),
  CONSTRAINT tasks_organization_fk
    FOREIGN KEY (tenant_id)
      REFERENCES domain.organizations (tenant_id),
  CONSTRAINT tasks_channel_fk
    FOREIGN KEY (tenant_id, channel_id)
      REFERENCES domain.channels (tenant_id, channel_id),
  CONSTRAINT tasks_creator_member_fk
    FOREIGN KEY (tenant_id, created_by_actor_type, created_by_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT tasks_task_thread_unique
    UNIQUE (tenant_id, task_thread_id),
  CONSTRAINT tasks_tenant_id_valid
    CHECK (
      tenant_id <> '' AND tenant_id = btrim(tenant_id)
      AND octet_length(tenant_id) <= 128 AND tenant_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_task_id_valid
    CHECK (
      task_id <> '' AND task_id = btrim(task_id)
      AND octet_length(task_id) <= 128 AND task_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_channel_id_valid
    CHECK (
      channel_id <> '' AND channel_id = btrim(channel_id)
      AND octet_length(channel_id) <= 128 AND channel_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_task_thread_id_valid
    CHECK (
      task_thread_id <> '' AND task_thread_id = btrim(task_thread_id)
      AND octet_length(task_thread_id) <= 128 AND task_thread_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_creator_is_human
    CHECK (created_by_actor_type = 1),
  CONSTRAINT tasks_created_by_actor_id_valid
    CHECK (
      created_by_actor_id <> '' AND created_by_actor_id = btrim(created_by_actor_id)
      AND octet_length(created_by_actor_id) <= 128 AND created_by_actor_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_state_known
    CHECK (state IN (1, 2, 3, 4, 5, 6)),
  CONSTRAINT tasks_priority_known
    CHECK (priority IN (1, 2, 3, 4)),
  CONSTRAINT tasks_target_runtime_id_valid
    CHECK (
      target_runtime_id <> '' AND target_runtime_id = btrim(target_runtime_id)
      AND octet_length(target_runtime_id) <= 128 AND target_runtime_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT tasks_authored_profile_mode_known
    CHECK (authored_profile_mode IN (1, 2)),
  CONSTRAINT tasks_authored_profile_id_valid
    CHECK (
      authored_profile_id <> '' AND authored_profile_id = btrim(authored_profile_id)
      AND octet_length(authored_profile_id) <= 64 AND authored_profile_id ~ '^[!-~]+$'
    ),
  CONSTRAINT tasks_authored_format_version_positive
    CHECK (authored_format_version > 0),
  CONSTRAINT tasks_authored_mode_exclusive
    CHECK (
      (
        authored_profile_mode = 1
        AND authored_profile_id <> 'tl-slice-a-dev-authored'
        AND authored_profile_id <> 'tl-plaintext-slice-a'
        AND title_ciphertext IS NOT NULL
        AND octet_length(title_ciphertext) BETWEEN 1 AND 65536
        AND title_e2ee_group_id IS NOT NULL
        AND title_e2ee_group_id <> '' AND title_e2ee_group_id = btrim(title_e2ee_group_id)
        AND octet_length(title_e2ee_group_id) <= 128 AND title_e2ee_group_id !~ '[[:cntrl:]]'
        AND title_epoch IS NOT NULL AND title_epoch > 0
        AND title_crypto_profile IS NOT NULL AND title_crypto_profile = authored_profile_id
        AND title_envelope_version IS NOT NULL AND title_envelope_version = authored_format_version
        AND goal_ciphertext IS NOT NULL
        AND octet_length(goal_ciphertext) BETWEEN 1 AND 65536
        AND goal_e2ee_group_id IS NOT NULL
        AND goal_e2ee_group_id <> '' AND goal_e2ee_group_id = btrim(goal_e2ee_group_id)
        AND octet_length(goal_e2ee_group_id) <= 128 AND goal_e2ee_group_id !~ '[[:cntrl:]]'
        AND goal_epoch IS NOT NULL AND goal_epoch > 0
        AND goal_crypto_profile IS NOT NULL AND goal_crypto_profile = authored_profile_id
        AND goal_envelope_version IS NOT NULL AND goal_envelope_version = authored_format_version
        AND dev_title_opaque_payload IS NULL
        AND dev_goal_opaque_payload IS NULL
      )
      OR
      (
        authored_profile_mode = 2
        AND authored_profile_id = 'tl-slice-a-dev-authored'
        AND authored_format_version = 1
        AND dev_title_opaque_payload IS NOT NULL
        AND octet_length(dev_title_opaque_payload) BETWEEN 1 AND 256
        AND dev_goal_opaque_payload IS NOT NULL
        AND octet_length(dev_goal_opaque_payload) BETWEEN 1 AND 61440
        AND title_ciphertext IS NULL
        AND title_e2ee_group_id IS NULL
        AND title_epoch IS NULL
        AND title_crypto_profile IS NULL
        AND title_envelope_version IS NULL
        AND goal_ciphertext IS NULL
        AND goal_e2ee_group_id IS NULL
        AND goal_epoch IS NULL
        AND goal_crypto_profile IS NULL
        AND goal_envelope_version IS NULL
      )
    ),
  CONSTRAINT tasks_completed_at_matches_state
    CHECK ((state = 5 AND completed_at IS NOT NULL) OR (state <> 5 AND completed_at IS NULL))
);

CREATE TABLE domain.task_context_manifests (
  tenant_id text NOT NULL,
  context_manifest_id text NOT NULL,
  manifest_version bigint NOT NULL,
  task_id text NOT NULL,
  trigger_event_id text NOT NULL,
  created_by_actor_type smallint NOT NULL,
  created_by_actor_id text NOT NULL,
  policy_version text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, context_manifest_id, manifest_version),
  CONSTRAINT task_context_manifests_task_version_unique
    UNIQUE (tenant_id, task_id, manifest_version),
  CONSTRAINT task_context_manifests_pin_unique
    UNIQUE (tenant_id, task_id, context_manifest_id, manifest_version),
  CONSTRAINT task_context_manifests_task_fk
    FOREIGN KEY (tenant_id, task_id)
      REFERENCES domain.tasks (tenant_id, task_id),
  CONSTRAINT task_context_manifests_trigger_event_fk
    FOREIGN KEY (tenant_id, trigger_event_id)
      REFERENCES domain.channel_events (tenant_id, event_id),
  CONSTRAINT task_context_manifests_creator_member_fk
    FOREIGN KEY (tenant_id, created_by_actor_type, created_by_actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT task_context_manifests_tenant_id_valid
    CHECK (
      tenant_id <> '' AND tenant_id = btrim(tenant_id)
      AND octet_length(tenant_id) <= 128 AND tenant_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_context_manifests_id_valid
    CHECK (
      context_manifest_id <> '' AND context_manifest_id = btrim(context_manifest_id)
      AND octet_length(context_manifest_id) <= 128 AND context_manifest_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_context_manifests_version_positive
    CHECK (manifest_version > 0),
  CONSTRAINT task_context_manifests_task_id_valid
    CHECK (
      task_id <> '' AND task_id = btrim(task_id)
      AND octet_length(task_id) <= 128 AND task_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_context_manifests_trigger_event_id_valid
    CHECK (
      trigger_event_id <> '' AND trigger_event_id = btrim(trigger_event_id)
      AND octet_length(trigger_event_id) <= 128 AND trigger_event_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_context_manifests_creator_is_human
    CHECK (created_by_actor_type = 1),
  CONSTRAINT task_context_manifests_creator_actor_id_valid
    CHECK (
      created_by_actor_id <> '' AND created_by_actor_id = btrim(created_by_actor_id)
      AND octet_length(created_by_actor_id) <= 128 AND created_by_actor_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_context_manifests_policy_version_valid
    CHECK (
      policy_version <> '' AND policy_version = btrim(policy_version)
      AND octet_length(policy_version) <= 128 AND policy_version !~ '[[:cntrl:]]'
    )
);

CREATE TABLE domain.task_participants (
  tenant_id text NOT NULL,
  task_id text NOT NULL,
  actor_type smallint NOT NULL,
  actor_id text NOT NULL,
  role smallint NOT NULL,
  added_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, task_id, actor_type, actor_id),
  CONSTRAINT task_participants_task_fk
    FOREIGN KEY (tenant_id, task_id)
      REFERENCES domain.tasks (tenant_id, task_id),
  CONSTRAINT task_participants_member_fk
    FOREIGN KEY (tenant_id, actor_type, actor_id)
      REFERENCES domain.members (tenant_id, actor_type, actor_id),
  CONSTRAINT task_participants_tenant_id_valid
    CHECK (
      tenant_id <> '' AND tenant_id = btrim(tenant_id)
      AND octet_length(tenant_id) <= 128 AND tenant_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_participants_task_id_valid
    CHECK (
      task_id <> '' AND task_id = btrim(task_id)
      AND octet_length(task_id) <= 128 AND task_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_participants_actor_id_valid
    CHECK (
      actor_id <> '' AND actor_id = btrim(actor_id)
      AND octet_length(actor_id) <= 128 AND actor_id !~ '[[:cntrl:]]'
    ),
  CONSTRAINT task_participants_actor_type_role_valid
    CHECK (
      (role = 1 AND actor_type = 1)
      OR (role = 2 AND actor_type = 2)
      OR (role IN (3, 4) AND actor_type = 1)
    )
);

CREATE UNIQUE INDEX task_participants_one_owner
ON domain.task_participants (tenant_id, task_id)
WHERE role = 1;

CREATE UNIQUE INDEX task_participants_one_assignee
ON domain.task_participants (tenant_id, task_id)
WHERE role = 2;

CREATE FUNCTION domain.enforce_task_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.participants_sealed THEN
    RAISE EXCEPTION 'Task participants must be sealed after participant creation'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.state <> 1 OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Task must be created in OPEN state'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Organization -> Member -> Channel -> Task.
  PERFORM 1
  FROM domain.organizations
  WHERE tenant_id = NEW.tenant_id
    AND state = 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task creation requires an active Organization'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.members
  WHERE tenant_id = NEW.tenant_id
    AND actor_type = NEW.created_by_actor_type
    AND actor_id = NEW.created_by_actor_id
    AND state = 2
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task creation requires an active Human Member creator'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.channels
  WHERE tenant_id = NEW.tenant_id
    AND channel_id = NEW.channel_id
    AND state = 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task creation requires an active Channel'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.created_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_creation_guard
BEFORE INSERT ON domain.tasks
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_creation();

CREATE FUNCTION domain.enforce_task_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  participant_count integer;
  owner_count integer;
  assignee_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Tasks cannot be deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
      OR OLD.task_id IS DISTINCT FROM NEW.task_id
      OR OLD.channel_id IS DISTINCT FROM NEW.channel_id
      OR OLD.task_thread_id IS DISTINCT FROM NEW.task_thread_id
      OR OLD.created_by_actor_type IS DISTINCT FROM NEW.created_by_actor_type
      OR OLD.created_by_actor_id IS DISTINCT FROM NEW.created_by_actor_id
      OR OLD.priority IS DISTINCT FROM NEW.priority
      OR OLD.target_runtime_id IS DISTINCT FROM NEW.target_runtime_id
      OR OLD.authored_profile_mode IS DISTINCT FROM NEW.authored_profile_mode
      OR OLD.authored_profile_id IS DISTINCT FROM NEW.authored_profile_id
      OR OLD.authored_format_version IS DISTINCT FROM NEW.authored_format_version
      OR OLD.title_ciphertext IS DISTINCT FROM NEW.title_ciphertext
      OR OLD.title_e2ee_group_id IS DISTINCT FROM NEW.title_e2ee_group_id
      OR OLD.title_epoch IS DISTINCT FROM NEW.title_epoch
      OR OLD.title_crypto_profile IS DISTINCT FROM NEW.title_crypto_profile
      OR OLD.title_envelope_version IS DISTINCT FROM NEW.title_envelope_version
      OR OLD.goal_ciphertext IS DISTINCT FROM NEW.goal_ciphertext
      OR OLD.goal_e2ee_group_id IS DISTINCT FROM NEW.goal_e2ee_group_id
      OR OLD.goal_epoch IS DISTINCT FROM NEW.goal_epoch
      OR OLD.goal_crypto_profile IS DISTINCT FROM NEW.goal_crypto_profile
      OR OLD.goal_envelope_version IS DISTINCT FROM NEW.goal_envelope_version
      OR OLD.dev_title_opaque_payload IS DISTINCT FROM NEW.dev_title_opaque_payload
      OR OLD.dev_goal_opaque_payload IS DISTINCT FROM NEW.dev_goal_opaque_payload
      OR OLD.created_at IS DISTINCT FROM NEW.created_at
      OR OLD.due_at IS DISTINCT FROM NEW.due_at THEN
    RAISE EXCEPTION 'Task identity, creator, authored fields, and creation metadata are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.participants_sealed AND NOT NEW.participants_sealed THEN
    RAISE EXCEPTION 'Task participants cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT OLD.participants_sealed THEN
    IF NOT NEW.participants_sealed OR NEW.state <> 1 OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Unsealed Task may only transition to sealed OPEN state'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT
      count(*),
      count(*) FILTER (
        WHERE role = 1
          AND actor_type = OLD.created_by_actor_type
          AND actor_id = OLD.created_by_actor_id
      ),
      count(*) FILTER (WHERE role = 2 AND actor_type = 2)
    INTO participant_count, owner_count, assignee_count
    FROM domain.task_participants
    WHERE tenant_id = OLD.tenant_id
      AND task_id = OLD.task_id;

    IF participant_count < 2 OR participant_count > 16
        OR owner_count <> 1 OR assignee_count <> 1 THEN
      RAISE EXCEPTION 'Task sealing requires 2 to 16 participants with one creator OWNER and one Agent ASSIGNEE'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.state IN (5, 6) AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'Terminal Task state cannot transition'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.state = 5 THEN
    NEW.completed_at := OLD.completed_at;
  ELSIF NEW.state = 5 THEN
    NEW.completed_at := CURRENT_TIMESTAMP;
  ELSE
    NEW.completed_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_lifecycle_guard
BEFORE UPDATE OR DELETE ON domain.tasks
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_lifecycle();

CREATE FUNCTION domain.require_task_participants_sealed()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  participants_are_sealed boolean;
BEGIN
  SELECT participants_sealed
  INTO participants_are_sealed
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id;

  IF FOUND AND NOT participants_are_sealed THEN
    RAISE EXCEPTION 'Task participants must be sealed before commit'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER tasks_participants_sealed_at_commit
AFTER INSERT ON domain.tasks
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION domain.require_task_participants_sealed();

CREATE FUNCTION domain.enforce_task_context_manifest_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_channel_id text;
BEGIN
  SELECT channel_id
  INTO parent_channel_id
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task Context Manifest requires an existing Task'
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM 1
  FROM domain.channel_events
  WHERE tenant_id = NEW.tenant_id
    AND event_id = NEW.trigger_event_id
    AND channel_id = parent_channel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task Context Manifest trigger event must belong to the Task Channel'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.manifest_version > 1 THEN
    PERFORM 1
    FROM domain.task_context_manifests
    WHERE tenant_id = NEW.tenant_id
      AND task_id = NEW.task_id
      AND context_manifest_id = NEW.context_manifest_id
      AND manifest_version = NEW.manifest_version - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Task Context Manifest version must advance monotonically from 1'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.created_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_context_manifests_creation_guard
BEFORE INSERT ON domain.task_context_manifests
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_context_manifest_creation();

CREATE FUNCTION domain.enforce_task_context_manifest_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Task Context Manifests are immutable and cannot be deleted'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER task_context_manifests_immutable_guard
BEFORE UPDATE OR DELETE ON domain.task_context_manifests
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_context_manifest_immutability();

CREATE FUNCTION domain.enforce_task_participants_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_creator_type smallint;
  parent_creator_id text;
  participant_count integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Task participants are append-only during creation'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Deterministic lock order: Member -> Task.
  PERFORM 1
  FROM domain.members
  WHERE tenant_id = NEW.tenant_id
    AND actor_type = NEW.actor_type
    AND actor_id = NEW.actor_id
    AND state = 2
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task participants require an active tenant Member'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT created_by_actor_type, created_by_actor_id
  INTO parent_creator_type, parent_creator_id
  FROM domain.tasks
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id
    AND NOT participants_sealed
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task participants require an unsealed Task'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.role = 1
      AND (NEW.actor_type <> parent_creator_type OR NEW.actor_id <> parent_creator_id) THEN
    RAISE EXCEPTION 'Task OWNER participant must match Task creator'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT count(*)
  INTO participant_count
  FROM domain.task_participants
  WHERE tenant_id = NEW.tenant_id
    AND task_id = NEW.task_id;
  IF participant_count >= 16 THEN
    RAISE EXCEPTION 'Task supports at most 16 participants'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.added_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_participants_append_only_during_creation
BEFORE INSERT OR UPDATE OR DELETE ON domain.task_participants
FOR EACH ROW
EXECUTE FUNCTION domain.enforce_task_participants_append_only();
