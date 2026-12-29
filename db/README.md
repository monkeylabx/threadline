# Core database persistence

This directory owns the PostgreSQL migration and sqlc inputs for
`threadline-core`. Migration `000001` creates the physical schema namespace
`domain`. Migration `000002` adds the root Organization/Tenant boundary, and
migration `000003` adds Member directory/RBAC metadata. Migration `000004` adds
Space directory/policy-inheritance metadata. Migration `000005` adds Channel
directory/lifecycle metadata plus Direct Message identity and immutable
participant rows. Migration `000006` adds the application-level Channel
Membership lifecycle. Migration `000007` adds immutable, versioned Resource ACL
snapshots and an atomic current head for Space and Channel resources. Migration
`000008` adds the Transactional Outbox persistence foundation. Migration `000011`
adds conversation sequence heads, immutable channel events and send-command
bindings for Slice A. Migration `000012` adds per-device sync cursors.
Migration `000013` adds tenant-scoped Task parent metadata, immutable versioned
Context Manifests, and sealed Task participant sets for Slice A (G5-1).
Migration `000014` adds TaskRun execution attempts, explicit no-workspace
RunExecutionLeases, durable first-wins RunCancellationIntents, immutable
RunSafetyBarriers, and Core-allocated contiguous C2 RunEvents for Slice A
(G5-2a). Migration `000015` adds Run Approvals, sealed eligible-approver
snapshots, v1 signed CapabilityGrant lifecycle relations, and durable command
and producer event receipts with tombstones for Slice A (G5-2b). Migration
`000016` adds per-recipient Runtime control stream generation heads, fixed
128/1,024-slot queue-capacity reservations with dedicated stop reserve, queued
dispatch issuances, contiguous C2 `ControlEnvelope` records, and monotonic
`AcknowledgeControl` checkpoint receipts/tombstones for Slice A (G5-3a).
Migration `000017` adds audience-restricted cleanup reconciliation assignments
(`<= 30m`, digest-only with rotation credential ledger), immutable supervisor
`RunCleanupEvidence`, atomic `RunSafetyBarrier` clearance resolutions, and
`AdmitRun` / `AdmitAction` / `ReportCleanup` authority receipts/tombstones for
Slice A (G5-3b). This directory does not yet define Session, Device, key, or
recovery tables.

## Migration rules

- PostgreSQL versioned migrations are applied only through Atlas Community
  1.3.0. Atlas owns the per-file transaction, advisory lock, revision ledger,
  and migration-directory integrity validation. Do not run the production up
  directory by hand or from application startup.
- Migration identifiers are immutable once merged. Every `*.up.sql` file has a
  matching `*.down.sql` file with the same numeric identifier.
- Each up migration is transactional at the Atlas file boundary, so checked-in
  up files must not contain `BEGIN` or `COMMIT`. Prefer expand/contract changes
  once durable application data exists; do not combine destructive cleanup with
  an expand step.
- Versioned DDL must be strict. Do not add `IF NOT EXISTS` or `IF EXISTS` to
  object creation or removal: an unexpected object is schema drift and must
  stop the migration.
- Down migrations must name the exact object they own and must not use
  `CASCADE`. Production rollback or data deletion always requires a separately
  reviewed, visible approval; this local harness does not authorize either.
- Tests use only the generated `threadline_migration_test_<pid>` database name.
  Fixtures must be synthetic and must not contain credentials, tenant data,
  message content, keys, tokens, or production identifiers.

`migrations/atlas.sum` is the committed integrity manifest for all up
migrations. Regenerate it only when adding a new migration, using the reviewed
Atlas version. Editing an already merged migration and regenerating the hash is
not an approved repair path. Atlas validates files against the committed
`atlas.sum`, while `atlas_schema_revisions.atlas_schema_revisions` records
execution state rather than a durable copy of each file hash. Git review and
protected-branch controls therefore enforce merged-migration immutability; a
later repair must be a new migration.

Verify the migration directory without connecting to a database:

```text
make -C db migration-integrity
```

Apply or inspect pending migrations only with a dedicated DDL credential:

```text
THREADLINE_MIGRATION_URL='<operator-supplied PostgreSQL URL>' \
  make -C db migration-apply
THREADLINE_MIGRATION_URL='<operator-supplied PostgreSQL URL>' \
  make -C db migration-status
```

`pgcrypto` remains a deployment-owned prerequisite. It must be provisioned
before Atlas reaches migration `000009`; feature migrations do not create or
drop extensions. The normal Core and Worker roles must not receive schema DDL
privileges.

All live shell tests source `tests/postgres_harness.sh` for the PostgreSQL 16.4
version gate, pinned tool resolution, disposable-database lifecycle, cleanup
guards, and secret-safe diagnostics. The Organization, Member, Space,
Channel/DM, and Channel Membership typed Go tests likewise share
`postgres_integration_test.go` for the operator-supplied DSN gate,
maintenance/test connection lifecycle, migration loading, version check, and
guarded database deletion. Aggregate test files contain only their domain
fixtures and assertions.

Run the static contract without a database:

```text
make -C db migration-static
```

Run the full `up -> down -> up` round trip against a disposable PostgreSQL 16.4
server. Authentication is supplied by the operator or local environment; do
not put a password in this repository or command history.

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db migration-test
```

The live test compares normalized schema dumps and proves that a down migration
fails without deleting an unexpected object in the owned schema.

## Organization persistence

`domain.organizations` stores the normalized fields of
`threadline.identity.v1.Organization`: stable `tenant_id`, directory
`display_name`, lifecycle `state`, `policy_version`, and server-assigned
`created_at`. State values use the published Protobuf numbers: `1` active, `2`
frozen, and `3` pending deletion. Unspecified and unknown values fail closed.

Generated writes expose creation plus a state/policy update. They do not expose
an identity or creation-time update. Every lookup and update requires an exact
Tenant identifier. This internal argument is not caller authority: a later RPC
layer must derive it from the authenticated P03-02 Session and must never copy a
caller-selected Tenant into these queries.

Run the synthetic lifecycle, duplicate, invalid-state, and wrong-Tenant
exact-key miss cases against the same pinned development server. These storage
checks do not model an authenticated caller; authorization remains the later
P03-02 RPC layer's responsibility.

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db organization-test
```

The generated sqlc API has a separate Go integration test. It is explicitly
gated by an operator-supplied maintenance DSN, creates and drops its own
`threadline_organization_go_test_*` database, verifies PostgreSQL 16.4, and
never prints the DSN or credentials:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db organization-go-test
```

It invokes `CreateOrganization`, `GetOrganization`, and
`UpdateOrganizationStatePolicy` directly, including exact-key misses,
duplicate and invalid-state failures, and immutable identity/creation-time
checks. Ordinary `go test ./...` skips this live test when the environment
variable is absent.

The test creates only disposable identifiers containing `synthetic`. It uses no
production data, member content, message plaintext, credentials, tokens, keys,
Device, Crypto, Recovery, or Outbox data. Organization display names are the
unencrypted enterprise-directory data defined by the published contract.

## Member persistence

`domain.members` stores the normalized fields of
`threadline.identity.v1.Member` beneath an existing Organization. Its immutable
identity is `(tenant_id, actor_type, actor_id)`. ActorType values use the frozen
Protobuf numbers `1` human, `2` agent, and `3` service; Role values are `1–5`;
MemberState values are `1–3`. Unspecified and unknown values fail closed.

Directory `display_name` and optional `org_unit_path` are synthetic C2 metadata
in tests. `joined_at` is server-assigned. Generated updates expose only Role and
MemberState, so identity and join time cannot be mutated through the typed
query surface.

Stored Role is not authorization. P03-05 must still intersect current Role,
Channel Membership, resource ACL, and any Capability Grant. Likewise, exact
Tenant query arguments are storage scope, not caller authority; P03-02 must
derive Tenant and Actor from the authenticated Session before calling them.

Run the synthetic duplicate, invalid-enum, Organization-FK, optional-path,
exact-key miss, and role/state lifecycle cases against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db member-test
```

The generated Member API has a separately gated live Go test. It creates and
drops its own `threadline_member_go_test_*` database and never prints the DSN or
credentials:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db member-go-test
```

It invokes `CreateMember`, `GetMember`, and `UpdateMemberRoleState` directly and
verifies complete round-trip, exact-key misses, constraints, optional
org-unit-path behavior, and immutable identity/join time. Ordinary Go tests
skip this live test when the environment variable is absent.

## Space persistence

`domain.spaces` stores the normalized fields of `threadline.identity.v1.Space`
beneath an existing Organization. Its immutable identity is
`(tenant_id, space_id)`, identifiers must be nonblank and trimmed, and
`created_at` is server-assigned. Generated updates expose only directory
`display_name` and `discoverable`, so identity and creation time cannot be
mutated through the typed query surface.

Stored discoverability is directory metadata, not authorization. It describes
whether tenant members may find and request to join contained public Channels;
it does not grant Space or Channel access. P03-05 must still evaluate current
Membership, Role and resource ACL. Exact Tenant query arguments are likewise
storage scope rather than caller authority; P03-02 must derive Tenant and Actor
from the authenticated Session before invoking these queries.

Run the synthetic duplicate, Organization-FK, identifier, exact-key miss,
tenant-isolation, metadata lifecycle and immutable-field cases against
PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db space-test
```

The generated Space API has a separately gated live Go test. It creates and
drops its own `threadline_space_go_test_*` database and never prints the DSN or
credentials:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db space-go-test
```

It invokes `CreateSpace`, `GetSpace`, and `UpdateSpaceDirectoryMetadata`
directly and verifies complete round-trip, exact-key misses, constraints,
same-ID cross-Tenant isolation, and immutable identity/creation time. Ordinary
Go tests skip this live test when the environment variable is absent.

## Channel and Direct Message persistence

`domain.channels` stores minimal `threadline.channel.v1.Channel` directory and
lifecycle metadata beneath a tenant-scoped Space. Its immutable identity is
`(tenant_id, channel_id)`. Name is normalized nonempty C2 directory data;
visibility uses published values `1` public and `2` private, while lifecycle
state uses `1` active, `2` archived and `3` pending deletion. The opaque
`e2ee_group_id` binding and server-assigned `created_at` are immutable through
the generated API. Encrypted topic, RetentionPolicy and ChannelAgentPolicy are
deliberately outside this slice.

`domain.direct_messages` stores tenant-scoped DM identity, opaque E2EE Group
binding and creation time. `domain.direct_message_participants` normalizes the
immutable Actor set with tenant-scoped foreign keys to both the DM and Member.
DM creation is one transaction: create the unsealed parent, append the intended
participants, then call `FinalizeDirectMessageParticipants`. A deferred
database constraint rejects commit while the parent remains unsealed. Database
triggers reject participant append after finalization, every participant update
or delete, any attempt to reopen a sealed set, and every change to the
tenant-scoped `(tenant_id, dm_id)` identity. Identity immutability also ensures
the deferred sealing check cannot be bypassed by moving an unsealed row to a new
key before commit. The triggers intentionally impose no minimum participant
count because that domain rule is not present in the proto contract. The append
trigger locks the parent DM row, so participant insertion and finalization
serialize on that row and a concurrent insert cannot cross the sealed
transition. The composite participant-to-DM and participant-to-Member foreign
keys remain authoritative after that lifecycle check. Generated queries expose
participant creation and deterministic reads only; there is no participant
update or delete operation. Production
create-or-get concurrency behavior remains a later RPC transaction concern.

Visibility, state, participant rows and E2EE Group identifiers are routing
facts, not authorization or proof of key possession. P03-02 must derive Tenant
scope from the authenticated Session, P03-05 owns effective Membership/RBAC/ACL
decisions, and the Crypto owner admits actual E2EE Group state.

Run the synthetic constraints, exact-Tenant isolation, immutable-field and
failed-DM-transaction cases against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db channel-dm-test
```

The generated Channel/DM API has a separately gated Go integration test. It
creates and drops only a guarded `threadline_channel_dm_go_test_*` database and
invokes every generated Channel/DM operation directly:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db channel-dm-go-test
```

Fixtures contain only synthetic C2 directory/routing metadata. They contain no
message or topic plaintext, prompt, credential, token, Device or MLS key,
Epoch/History/Recovery material, or production identifier.

## Channel Membership persistence

`domain.channel_memberships` records application-level Channel membership as
immutable historical intervals. Each interval has a server-assigned internal
identity and `joined_at`; leaving assigns `left_at` once, while rejoining
creates a distinct interval. Tenant-scoped composite foreign keys bind every
interval to an existing Channel and Member. Role uses the published values
`1–4` and is immutable within an interval. A partial unique index permits at
most one active interval for an Actor in a Channel, including under concurrent
creates.

Creation requires the matching tenant Member to be ACTIVE at the insert's
linearization point. The insert trigger takes `FOR SHARE` on that Member row,
which conflicts with the Member state update lock, so a concurrent deactivate
and join cannot both pass from an obsolete state. If the join linearizes first,
later deactivation does not rewrite the audit interval; callers must still
evaluate current Member state when authorizing an action. Database guards also
reject interval identity, Actor, Channel, Tenant, Role, or join-time mutation,
reopening or changing a departure, and deletion.

These records are auditable storage facts, not effective authorization and not
cryptographic group membership. P03-05 must intersect current Member state and
Role, active Channel Membership, resource ACL, and any Capability Grant for
each decision. Crypto owns actual E2EE group admission. Exact Tenant query
arguments are storage scope, not caller authority; P03-02 must derive Tenant
and Actor from the authenticated Session.

Run the synthetic lifecycle, inactive-Member, tenant-isolation, immutable-row,
failed-transaction, and PostgreSQL constraint cases with:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db channel-membership-test
```

The separately gated Go integration test invokes every generated Channel
Membership operation against its own guarded PostgreSQL 16.4 database. It also
proves that two simultaneous creates for one active key produce exactly one
interval:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db channel-membership-go-test
```

Fixtures contain only synthetic directory and membership metadata. They contain
no messages, credentials, tokens, key material, production identifiers, or
authorization decisions.

## Resource ACL persistence

`domain.resource_acl_snapshots` stores one complete, server-versioned Resource
ACL for an exact tenant-scoped Space or Channel. `resource_kind` and the typed
Space/Channel columns form a database-enforced one-of binding. Default and
entry effects use the published `1` ALLOW and `2` DENY values; Actor type uses
the existing `1` Human, `2` Agent, and `3` Service values; Actions use the 11
frozen Protobuf numbers. Actor entries also reference the exact Tenant Member.

Snapshot construction is transactional: create an unsealed snapshot, append
the complete entry set, seal it, then atomically insert or replace the matching
row in `domain.resource_acl_heads`. A deferred constraint rejects commit of an
unsealed snapshot. Lifecycle triggers reject snapshot or entry mutation,
deletion, and entry append after sealing. Exact duplicate entries are rejected,
while an ALLOW and DENY for the same Actor and Action may coexist so the Core
authorizer can apply matching-DENY precedence. Old versions remain immutable
evidence after the current head moves.

The ACL store locks the exact Space or Channel row with `FOR NO KEY UPDATE`
before replacement. This serializes even the first two replacements for one
resource while allowing different resources to proceed independently. A
missing current head is a typed not-found result; neither SQL nor the Go module
synthesizes an ALLOW or persists an Authorization Decision.

Run the live schema constraints, one-of and Tenant isolation, complete
Space/Channel snapshots, all Actions and Actor types, sealing, immutability,
rollback, and old-version preservation checks against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db resource-acl-test
```

The separately gated Go integration test crosses the two-operation ACL store
interface with a caller-owned transaction and a disposable guarded database:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db resource-acl-go-test
```

Fixtures contain only synthetic Tenant, Resource, and Actor identifiers plus
authorization vocabulary. They contain no request Principal, Authorization
Decision, message or file content, Prompt, credential, token, Device, E2EE
Group key, history authority, or production data.

## Current authorization fact locks

`db/queries/core/authorization_facts.sql` exposes only focused row-mapping
queries for the trusted current-fact resolver. The caller-owned transaction
must use PostgreSQL `read committed` and acquire locks in this deterministic
order: exact Organization `FOR SHARE`, authenticated Member `FOR SHARE`, exact
Space or Channel parent `FOR UPDATE`, then an existing active Channel
Membership `FOR SHARE`, followed by the exact current Resource ACL head `FOR
SHARE`. The Resource parent lock conflicts with ACL replacement and protects
the absence of a current Channel Membership or current ACL head from a
concurrent first insertion. The explicit ACL-head lock keeps an existing
version stable through the subsequent complete ACL load. A missing active
Membership query never reads a departed interval.

The resolver retains these locks until its caller commits or rolls back after
the protected mutation. Exact Tenant and resource predicates keep unrelated
keys independent; the queries return database rows only and never persist or
synthesize an Authorization Decision.

Run the PostgreSQL 16.4 exact-row, departed-history exclusion, writer-blocking,
and unrelated-key concurrency checks:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db authorization-current-test
```

Run the trusted resolver's caller-owned transaction integration tests with an
operator-supplied maintenance DSN:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db authorization-current-go-test
```

## Protected Channel archive command

The dormant `channelcommand` archive implementation binds the authenticated
Principal to the fixed `channel.archive` action and exact tenant-scoped
Channel. It first evaluates current authorization facts, then runs the
dedicated `ArchiveActiveChannel` query in the same caller-owned PostgreSQL
`read committed` transaction. The query accepts neither a Tenant from the
request, a caller-selected Action, a target state, nor a Channel name; it only
changes an ACTIVE Channel to ARCHIVED. Denials and database failures never fall
through to the mutation.

Run the rollback/commit, exact-Tenant, denial, isolation, writer-first, and
retained-lock integration tests against PostgreSQL 16.4:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db channel-archive-go-test
```

The command function remains unexported and is not registered as a production
RPC. A future task must add visible Approval and durable Audit enforcement
before exporting or otherwise making this high-impact mutation reachable.

## Transactional Outbox persistence

Migration `000008` adds immutable tenant-scoped Domain Events, permanent
destination Outbox Entries, and append-only delivery Attempts. Core can insert
one Event and its registry-owned `domain-events` Entry atomically inside a
caller-owned PostgreSQL `read committed` transaction. The wrapper neither
begins nor commits that transaction, and it remains private until a later task
registers an exact Event-Type descriptor. An exact retry observes immutable
Event facts and the singleton destination; conflicting facts fail closed.

The schema stores only 32-byte claim-token digests and never raw tokens.
Migration `000009` adds the reviewed Worker authority functions for deterministic
batch claim, lease renewal, publish acknowledgement, and publish failure. It
requires PostgreSQL 16.4 with `pgcrypto` already provisioned; the migration does
not create or drop that shared extension. Claim creates 32 random bytes inside
the database transaction, stores only the domain-separated digest, and returns
the raw bytes once. The private Worker adapter immediately converts those bytes
to canonical 43-character unpadded base64url, clears the generated row buffer,
and collapses malformed, stale, and mismatched authority to `claim-denied`.

The ordinary generated Core and Worker query surfaces cannot select stored
claim-token digests or perform generic Event, Entry, or Attempt mutation. The
Worker surface calls only the four reviewed database functions. Replay and
purge remain later work.

Run the static migration checks without a database:

```text
make -C db migration-static
```

Run the complete synthetic constraint and `up -> down -> up` matrix against
PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db transactional-outbox-test
```

Run the caller-owned transaction integration test with an operator-supplied
maintenance DSN:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db transactional-outbox-go-test
```

Run the Worker operation, concurrency, fencing, Golden-vector, retry-ceiling,
and `000009` ownership matrix against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db transactional-outbox-worker-ops-test
```

Run the private Worker adapter and token unit tests:

```text
go test -race ./services/worker/internal/dbgen ./services/worker/internal/outboxdb
```

The adapter also has a separately gated PostgreSQL 16.4 integration test. It
creates and drops only a guarded `threadline_worker_outbox_go_test_*` database,
applies migrations `000001` through `000009`, and exercises concurrent claims,
renewal, acknowledgement, and retry scheduling through the adapter:

```text
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db transactional-outbox-worker-go-test
```

All fixtures are synthetic and contain no production identifiers, credentials,
raw claim tokens, message plaintext, keys, prompts, or user data.

## Channel event persistence

Migration `000011` adds the Slice A message storage from the
[message commit contract](../docs/contracts/message-commit-transaction.md):

- `domain.conversation_sequence_heads` allocates `channel_seq` per
  `(tenant_id, conversation_kind, conversation_id)` with `1 = channel`,
  `2 = direct message`. The head is a row updated inside the caller's
  transaction, so a rolled-back send leaves no gap; a trigger allows only
  `last_seq + 1` advances, forbids identity changes and deletion. The frozen
  bound is `bigint`: at `9223372036854775807` allocation fails without writes,
  and the Proto `uint64` range above that is deliberately not represented.
- `domain.channel_events` stores the complete submitted envelope bytes with
  `server_commit` absent as opaque `bytea` (1–262144 bytes), the sender
  actor/device, idempotency key, category and 32-byte content hash. Exactly one
  of `channel_id`/`dm_id` is set, each with a foreign key; sequence uniqueness is
  per conversation; the sender must be a Member. Rows are immutable.
- `domain.send_commands` binds `(tenant_id, sender_device_id, idempotency_key)`
  permanently to one event; the four-column foreign key keeps the binding equal
  to the event's own sender/key. Rows are immutable. There is no device table
  yet, so `sender_device_id` is text without a foreign key until the Session and
  Device contracts land.

The Core query surface (`queries/core/channel_event.sql`) can lock, insert and
advance a head, insert an event and its binding, read a binding with its event,
and page a channel oldest-first or newest-first by half-open sequence bound. It
exposes no generic update or delete.

Run the synthetic constraint and `up -> down -> up` matrix against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db channel-event-test
```

## Sync cursor persistence

Migration `000012` adds `domain.sync_cursors`: one row per
`(tenant_id, device_id, conversation_kind, conversation_id)` recording the
Device's highest contiguously applied `channel_seq` for the Member that owns
the Device. A trigger forbids regression, identity or owner changes and
deletion; an equal position is accepted so a retried update is idempotent.
Validity against committed history (`last_applied_seq <= last_seq` of the
conversation head) is the handler's responsibility under a plain head read, so
cursor updates never lock the send path. `device_id` has no foreign key until
the Session and Device contracts land.

The Core query surface (`queries/core/sync_cursor.sql`) can lock, insert,
advance (non-regressing) and list a Device's cursors; it exposes no delete.
`channel_event.sql` gains a lock-free `GetConversationSequenceHead` read.

Run the synthetic constraint and `up -> down -> up` matrix against PostgreSQL 16.4:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db sync-cursor-test
```

## Task parent persistence

Migration `000013` adds Slice A Task parent storage (G5-1) from
[Core Task control](../docs/contracts/slice-a-task-control.md) and
[Task control authorization](../docs/contracts/task-control-authorization.md):

- `domain.tasks` stores tenant-composite `(tenant_id, task_id)` under an active
  Organization, active Human creator Member, and active Channel (DM parents are
  rejected in Slice A). `task_thread_id` is tenant-unique. Authored fields are
  stored opaquely and never decoded or indexed, with strict mutual exclusion
  between genuine `EncryptedField` (`authored_profile_mode = 1`) and
  dedicated-dev `DevAuthoredField` (`authored_profile_mode = 2`,
  `tl-slice-a-dev-authored` v1). Creation locks follow the deterministic
  `Organization -> Member -> Channel -> Task` order; identity, creator,
  authored columns, and timestamps are immutable, and terminal Task states
  cannot reopen.
- `domain.task_context_manifests` stores immutable versioned trigger manifests
  keyed by `(tenant_id, context_manifest_id, manifest_version)` with composite
  FKs to `domain.tasks`, `domain.channel_events`, and `domain.members`. The
  creation trigger verifies the trigger event belongs to the Task's exact
  Channel and enforces monotonic versions starting at `1`.
- `domain.task_participants` stores sealed participant sets keyed by
  `(tenant_id, task_id, actor_type, actor_id)` (unique role per Actor, at most
  16 participants, exact single Human creator `OWNER` and single Agent
  `ASSIGNEE`). A deferred commit trigger rejects unsealed Tasks; `Member -> Task`
  locking preserves deterministic lock ordering.

Run the PostgreSQL 16.4 shell persistence matrix and typed Go integration tests:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db task-parent-test
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db task-parent-go-test
```

## Task Run, Execution Lease, Cancellation Intent, Safety Barrier, and RunEvent persistence

Migration `000014` adds Slice A Run execution and safety-barrier storage
(G5-2a) from [Core Task control](../docs/contracts/slice-a-task-control.md),
[Runtime control delivery](../docs/contracts/runtime-control-delivery.md), and
[Task control authorization](../docs/contracts/task-control-authorization.md):

- `domain.task_runs` stores tenant-composite `(tenant_id, run_id)` and
  `(tenant_id, task_id, run_id)` referencing a sealed `domain.tasks` parent,
  4-column pinned `domain.task_context_manifests`, and the Task's sealed Agent
  `ASSIGNEE`. A partial unique index enforces at most one live Run (`QUEUED`,
  `RUNNING`, `WAITING_APPROVAL`, `BLOCKED`) per Task. `attempt`,
  `control_revision`, `owner_generation`, and `run_fence` advance monotonically,
  `ever_admitted` is an irreversible latch, `BLOCKED` never resumes directly to
  `RUNNING`, and terminal outcomes are immutable.
- `domain.run_execution_leases` stores explicit no-workspace execution leases
  (never overloading `WorkspaceLease`), permitting at most one `ACTIVE` lease
  per Run and rejecting in-place expiry extension or renewal.
- `domain.run_cancellation_intents` stores durable stop intent (`USER_CANCEL` or
  `APPROVAL_DENIED`), permitting at most one intent per Run (first intent wins)
  and restricting `CONFIRMED_NEVER_ADMITTED` to unadmitted `QUEUED` Runs.
- `domain.run_safety_barriers` stores immutable safety hazards (`ACTIVE ->
  CLEARED` only with `clearance_reconciliation_id` and server-assigned
  `cleared_at`, never deleted); database triggers block both fresh Run creation
  and queued Run admission while an `ACTIVE` barrier exists on the Task.
- `domain.run_events` stores append-only C2 metadata events with contiguous
  positive `sequence` synchronized against `domain.task_runs.last_event_sequence`
  under `FOR UPDATE`, rejecting stale `fencing_token` or `owner_generation`.

Run the PostgreSQL 16.4 shell persistence matrix and typed Go integration tests:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db task-run-test
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db task-run-go-test
```

## Run Approval, CapabilityGrant, and command/producer receipt persistence

Migration `000015` completes GAP G5-2 (#490) from
[Core Task control](../docs/contracts/slice-a-task-control.md),
[Runtime control delivery](../docs/contracts/runtime-control-delivery.md), and
[Task control authorization](../docs/contracts/task-control-authorization.md):

- `domain.run_approvals` and `domain.run_approval_eligible_approvers` store
  tenant-composite prepared-action Approvals with a partial unique index
  permitting at most one active or unreconciled action per Run, a restricted
  32-byte `HMAC_SHA256_V1` commitment (omitted from C2 summary reads), mutually
  exclusive `EncryptedField` vs `DevAuthoredField` `justification` and optional
  `decision_note` matching the parent Task's pinned authored profile, deferred
  commit sealing of 1–16 Human eligible approvers, `ONCE`-only scope, and unique
  `consumption_id` assignment. `000015` also binds `source_approval_id` on
  `domain.run_cancellation_intents` and `domain.run_safety_barriers` to
  `domain.run_approvals` via composite foreign keys.
- `domain.run_capability_grants` stores all 16 immutable properties of the v1
  Ed25519 JCS signed `CapabilityGrant` projection plus its 64-byte signature and
  tenant-unique 32-byte nonce, allowing mutation only on `state` (`ACTIVE ->
  EXPIRED | REVOKED`) and `revoked_at`.
- `domain.task_command_receipts` and `domain.run_producer_receipts` store
  Human and Runtime command deduplication bindings and contiguous 1-based
  `RUN_STARTED` producer-event mappings to canonical `domain.run_events`
  sequences, using permanent `RETENTION_EXPIRED` tombstones (never row deletion)
  so retired keys cannot reopen or recreate work.

Run the PostgreSQL 16.4 shell persistence matrix and typed Go integration tests:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db run-approval-test
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db run-approval-go-test
```

## Runtime control stream, queue reservation, envelope, and ACK checkpoint persistence

Migration `000016` adds Slice A Runtime control delivery storage (G5-3a) from
[Runtime control delivery](../docs/contracts/runtime-control-delivery.md) §§2–4:

- `domain.runtime_control_streams` stores tenant-composite
  `(tenant_id, runtime_id, runtime_generation)` stream heads bound to an active
  Human operator Member and Device, enforcing irreversible `consumer_mode`
  exclusion between `runtime-control/1` and legacy `ReceiveDispatch`, monotonic
  `connection_epoch` fencing, checked `retained_floor_sequence` /
  `head_sequence` / `checkpoint_sequence` bounds, `0..8` active Run reservations
  (`0..1,024` slots), and permanent `RETIRED` tombstoning.
- `domain.runtime_control_run_reservations` and `domain.runtime_run_dispatches`
  atomically reserve 128 slots per Run at `StartRun`, bound `1..8` dispatch
  issuances and `0..16` prepared actions, protect 16 stop-reserve slots from
  general progress hints (`<= 112`), and block reservation release until the Run
  is terminal, free of active barriers or pending cancel/unreconciled actions,
  and `checkpoint_sequence >= terminal_control_sequence`.
- `domain.runtime_control_envelopes` and `domain.runtime_control_ack_receipts`
  store contiguous 1-based C2 `ControlEnvelope` records (`<= 16,384` bytes, 1:1
  typed hints, reviewed checkpointed-prefix purge only) and durable
  `threadline.runtime-control-ack-ns/1` cumulative ACK receipts with
  `RETENTION_EXPIRED` tombstones preventing retired-key recreation.

Run the PostgreSQL 16.4 shell persistence matrix and typed Go integration tests:

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db runtime-control-stream-test
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db runtime-control-stream-go-test
```

## Runtime reconciliation, cleanup evidence, barrier resolution, and authority receipt persistence

Migration `000017` completes GAP G5-3 (#363) from
[Runtime control delivery](../docs/contracts/runtime-control-delivery.md) §§5, 7:

- `domain.runtime_reconciliation_assignments` and
  `domain.runtime_reconciliation_credential_ledger` store audience-restricted
  (`threadline.runtime-cleanup-report`, `<= 30m` TTL) cleanup assignments bound
  to `(tenant_id, run_id, owner_generation, worker_incarnation_id)` with 32-byte
  token digests only (omitted from C2 reference queries) and permanent
  credential/digest non-reuse across rotations.
  `GetRuntimeReconciliationAssignmentByDigest` is the sole pre-tenant
  bearer-digest lookup required by `runtimeidentity.CleanupStore` before
  `CleanupAuthority.Verify` enforces exact Tenant/Run/owner binding; all
  post-authentication queries remain explicitly `tenant_id`-scoped.
- `domain.run_cleanup_evidences` and `domain.run_safety_barrier_resolutions`
  store append-only supervisor containment evidence (separating synthetic
  `tl-slice-a-synthetic-no-worker` from native containment verdicts per Run
  owner generation, and gating `000016` admitted-Run reservation release and
  stream retirement) and 1:1 deferred-checked atomic `RunSafetyBarrier`
  clearance provenance (including `action_reconciled` verification for
  approval-sourced barriers) without rewriting terminal `domain.task_runs` rows.
- `domain.runtime_authority_receipts` enforces the `runtime/1` (`AdmitRun`,
  `AdmitAction`) and `cleanup/1` (`ReportCleanup`, `CANCELLED` or `FAILED` only)
  command namespaces with `RETENTION_EXPIRED` tombstones preventing retired-key
  recreation.

```text
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=threadline_postgres_dev \
  make -C db runtime-reconciliation-test
THREADLINE_TEST_POSTGRES_DSN='<operator-supplied maintenance DSN>' \
  make -C db runtime-reconciliation-go-test
```

## Query generation

The reviewed generator is sqlc 1.31.1 from `toolchains.json`. Generated Go uses
`pgx/v5` and is written to the workload-owned
`services/core/internal/dbgen/` and `services/worker/internal/dbgen/` packages.
Query inputs remain schema-qualified and Tenant-scoped; generated files are
never hand edited. Token-bearing Worker values add non-generated redaction
methods so formatting and JSON diagnostics cannot render raw tokens, payloads,
or candidate digests.

```text
node scripts/toolchain.mjs doctor --scope=database
make -C db generate
make -C db generate-check
```

`generate-check` runs generation twice and requires the tracked generated tree
to remain unchanged. Do not hand-edit generated files.
