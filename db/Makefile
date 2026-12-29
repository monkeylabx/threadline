SQLC ?= sqlc
GO ?= go
ATLAS ?= atlas
SQLC_VERSION := 1.31.1
ATLAS_VERSION := 1.3.0
CORE_GENERATED_DIR := $(CURDIR)/../services/core/internal/dbgen
WORKER_GENERATED_DIR := $(CURDIR)/../services/worker/internal/dbgen

.PHONY: check check-atlas check-sqlc generate generate-check migration-apply migration-integrity migration-ledger-test migration-status migration-static migration-test organization-test organization-go-test member-test member-go-test space-test space-go-test channel-dm-test channel-dm-go-test channel-membership-test channel-membership-go-test resource-acl-test resource-acl-go-test authorization-current-test authorization-current-go-test channel-archive-go-test transactional-outbox-test transactional-outbox-go-test transactional-outbox-worker-ops-test transactional-outbox-worker-go-test audit-event-go-test channel-event-test sync-cursor-test task-parent-test task-parent-go-test task-run-test task-run-go-test run-approval-test run-approval-go-test runtime-control-stream-test runtime-control-stream-go-test runtime-reconciliation-test runtime-reconciliation-go-test

check-atlas:
	@actual="$$($(ATLAS) version 2>/dev/null | sed -n '1s/^atlas community version v//p')"; test "$$actual" = "$(ATLAS_VERSION)" || { echo "Atlas Community $(ATLAS_VERSION) required; found $${actual:-missing}" >&2; exit 1; }

check-sqlc:
	@actual="$$($(SQLC) version)"; test "$$actual" = "v$(SQLC_VERSION)" || { echo "sqlc v$(SQLC_VERSION) required; found $$actual" >&2; exit 1; }

migration-static:
	@sh "$(CURDIR)/tests/migration_roundtrip.sh" --static

migration-integrity: check-atlas
	@sh "$(CURDIR)/tests/atlas_migration.sh" --static

migration-ledger-test: check-atlas
	@sh "$(CURDIR)/tests/atlas_migration.sh"

migration-apply: check-atlas
	@test -n "$$THREADLINE_MIGRATION_URL" || { echo "THREADLINE_MIGRATION_URL is required" >&2; exit 1; }
	@cd "$(CURDIR)" && "$(ATLAS)" migrate apply --config "file://$(CURDIR)/atlas.hcl" --env threadline

migration-status: check-atlas
	@test -n "$$THREADLINE_MIGRATION_URL" || { echo "THREADLINE_MIGRATION_URL is required" >&2; exit 1; }
	@cd "$(CURDIR)" && "$(ATLAS)" migrate status --config "file://$(CURDIR)/atlas.hcl" --env threadline

migration-test:
	@sh "$(CURDIR)/tests/migration_roundtrip.sh"

transactional-outbox-test:
	@sh "$(CURDIR)/tests/transactional_outbox_persistence.sh"

channel-event-test:
	@sh "$(CURDIR)/tests/channel_event_persistence.sh"

sync-cursor-test:
	@sh "$(CURDIR)/tests/sync_cursor_persistence.sh"

task-parent-test:
	@sh "$(CURDIR)/tests/task_parent_persistence.sh"

task-parent-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestTaskParentPersistenceIntegration$$' -count=1

task-run-test:
	@sh "$(CURDIR)/tests/task_run_persistence.sh"

task-run-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestTaskRunPersistenceIntegration$$' -count=1

run-approval-test:
	@sh "$(CURDIR)/tests/run_approval_persistence.sh"

run-approval-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestRunApprovalReceiptPersistenceIntegration$$' -count=1

runtime-control-stream-test:
	@sh "$(CURDIR)/tests/runtime_control_stream_persistence.sh"

runtime-control-stream-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestRuntimeControlStreamPersistenceIntegration$$' -count=1

runtime-reconciliation-test:
	@sh "$(CURDIR)/tests/runtime_reconciliation_persistence.sh"

runtime-reconciliation-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestRuntimeReconciliationPersistenceIntegration$$' -count=1

transactional-outbox-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/outboxstore -run '^TestInsert' -count=1

transactional-outbox-worker-ops-test:
	@sh "$(CURDIR)/tests/transactional_outbox_worker_ops.sh"

transactional-outbox-worker-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./worker/internal/outboxdb -run '^TestAdapterPostgres' -count=1

audit-event-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/dbgen -run '^TestAuditEvent' -count=1

organization-test:
	@sh "$(CURDIR)/tests/organization_persistence.sh"

organization-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/dbgen -run '^TestOrganizationPersistenceIntegration$$' -count=1

member-test:
	@sh "$(CURDIR)/tests/member_persistence.sh"

member-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/dbgen -run '^TestMemberPersistenceIntegration$$' -count=1

space-test:
	@sh "$(CURDIR)/tests/space_persistence.sh"

space-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/dbgen -run '^TestSpacePersistenceIntegration$$' -count=1

channel-dm-test:
	@sh "$(CURDIR)/tests/channel_dm_persistence.sh"

channel-dm-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/dbgen -run '^TestChannelDirectMessagePersistenceIntegration$$' -count=1

channel-membership-test:
	@sh "$(CURDIR)/tests/channel_membership_persistence.sh"

channel-membership-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/dbgen -run '^TestChannelMembershipPersistenceIntegration$$' -count=1

resource-acl-test:
	@sh "$(CURDIR)/tests/resource_acl_persistence.sh"

resource-acl-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/authorization/aclstore -count=1

authorization-current-test:
	@sh "$(CURDIR)/tests/authorization_current.sh"

authorization-current-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly \
		./core/internal/authorization/current -count=1

channel-archive-go-test:
	@test -n "$$THREADLINE_TEST_POSTGRES_DSN" || { echo "THREADLINE_TEST_POSTGRES_DSN is required" >&2; exit 1; }
	@cd "$(CURDIR)/../services" && GOTOOLCHAIN=local "$(GO)" test -mod=readonly -race \
		./core/internal/channelcommand -count=1

generate: check-sqlc migration-static
	@cd "$(CURDIR)" && "$(SQLC)" generate

generate-check: generate
	@snapshot="$$(mktemp -d "$${TMPDIR:-/tmp}/threadline-sqlc.XXXXXX")"; \
	trap 'rm -rf "$$snapshot"' EXIT HUP INT TERM; \
	mkdir "$$snapshot/core" "$$snapshot/worker"; \
	cp -R "$(CORE_GENERATED_DIR)/." "$$snapshot/core/"; \
	cp -R "$(WORKER_GENERATED_DIR)/." "$$snapshot/worker/"; \
	cd "$(CURDIR)"; \
	"$(SQLC)" generate; \
	diff -ru "$$snapshot/core" "$(CORE_GENERATED_DIR)"; \
	diff -ru "$$snapshot/worker" "$(WORKER_GENERATED_DIR)"
	@git -C "$(CURDIR)/.." diff --exit-code -- \
		services/core/internal/dbgen services/worker/internal/dbgen

check: migration-static migration-integrity generate-check
