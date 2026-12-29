package dbgen

import (
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestTaskRunPersistenceIntegration(t *testing.T) {
	ctx, db := openPostgresIntegrationTest(t, "task_run")
	applyPostgresTestMigrations(t, ctx, db,
		"000001_core_foundation.up.sql",
		"000002_organization.up.sql",
		"000003_member.up.sql",
		"000004_space.up.sql",
		"000005_channel_dm.up.sql",
		"000006_channel_membership.up.sql",
		"000011_channel_event.up.sql",
		"000013_task_parent.up.sql",
		"000014_task_run_barrier.up.sql",
	)
	env := taskRunTestEnv{taskTestEnv: taskTestEnv{ctx: ctx, db: db, q: New(db)}}
	env.seedRunParentFixtures(t)
	env.testLiveRunUniquenessAndCreationGuards(t)
	env.testNeverAdmittedCancelLeaseAndEvents(t)
	env.testSafetyBarrierBlocksAndReconciliation(t)
	env.testCancelRaceCompletionLocksAndRollback(t)
}

func (e taskRunTestEnv) testLiveRunUniquenessAndCreationGuards(t *testing.T) {
	t.Helper()
	for _, bad := range invalidRunCreationCases() {
		if _, err := e.q.CreateTaskRun(e.ctx, bad); err == nil {
			t.Fatalf("expected invalid CreateTaskRun %s to fail", bad.RunID)
		}
	}
	alpha1 := e.createQueuedRun(t, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-shared", 1))
	beta1 := e.createQueuedRun(t, betaRunParams("run-shared", 1))
	if alpha1.TenantID == beta1.TenantID {
		t.Fatal("expected distinct tenant Runs for shared RunID")
	}
	if _, err := e.q.CreateTaskRun(e.ctx, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-second-live", 2)); err == nil {
		t.Fatal("expected second live Run on same Task to fail")
	}
	got, err := e.q.GetTaskRun(e.ctx, GetTaskRunParams{TenantID: taskAlphaTenant, RunID: "run-shared"})
	if err != nil || got.Attempt != 1 {
		t.Fatalf("GetTaskRun failed: %v", err)
	}
}

func (e taskRunTestEnv) testNeverAdmittedCancelLeaseAndEvents(t *testing.T) {
	t.Helper()
	intent, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-never-1", RunID: "run-shared",
		Cause: 1, Disposition: 3, RequestedByActorID: taskOwnerActor,
	})
	if err != nil || !intent.ConfirmedAt.Valid || intent.Disposition != 3 {
		t.Fatalf("never-admitted cancellation intent failed: %v", err)
	}
	cancelled, err := e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{
		TenantID: taskAlphaTenant, RunID: "run-shared", State: 7,
	})
	if err != nil || cancelled.State != 7 || !cancelled.FinishedAt.Valid {
		t.Fatalf("CompleteTaskRunTerminal CANCELLED failed: %v", err)
	}

	run2 := e.createQueuedRun(t, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-a2", 2))
	if _, err := e.q.AppendRunEvent(e.ctx, AppendRunEventParams{
		TenantID: taskAlphaTenant, RunID: run2.RunID, Sequence: 1, RunEventID: "ev-q-2", EventType: 13,
	}); err != nil {
		t.Fatalf("AppendRunEvent RUN_QUEUED failed: %v", err)
	}
	admitted, lease := e.admitAndIssueLease(t, run2, "lease-a2")
	e.assertActiveLeaseGuards(t, admitted, lease)
	e.assertRunEventSequenceAndFencing(t, admitted)
}

func (e taskRunTestEnv) assertActiveLeaseGuards(t *testing.T, run DomainTaskRun, lease DomainRunExecutionLease) {
	t.Helper()
	if _, err := e.q.CreateRunExecutionLease(e.ctx, CreateRunExecutionLeaseParams{
		TenantID: run.TenantID, LeaseID: "lease-dup", RunID: run.RunID, RuntimeID: run.TargetRuntimeID,
		RuntimeGeneration: 1, DeviceID: run.ExecutionDeviceID, AgentActorID: run.AgentActorID,
		OwnerGeneration: 1, RunFence: run.RunFence,
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().UTC().Add(5 * time.Minute), Valid: true},
	}); err == nil {
		t.Fatal("expected duplicate active RunExecutionLease to fail")
	}
	active, err := e.q.GetActiveRunExecutionLease(e.ctx, GetActiveRunExecutionLeaseParams{TenantID: run.TenantID, RunID: run.RunID})
	requireRunOK(t, "GetActiveRunExecutionLease", err, active.LeaseID == lease.LeaseID)
	got, err := e.q.GetRunExecutionLease(e.ctx, GetRunExecutionLeaseParams{TenantID: run.TenantID, LeaseID: lease.LeaseID})
	requireRunOK(t, "GetRunExecutionLease", err, got.State == 1)
}

func (e taskRunTestEnv) assertRunEventSequenceAndFencing(t *testing.T, run DomainTaskRun) {
	t.Helper()
	staleFence, ownerGen := run.RunFence-1, run.OwnerGeneration
	if _, err := e.q.AppendRunEvent(e.ctx, AppendRunEventParams{
		TenantID: run.TenantID, RunID: run.RunID, Sequence: 2, RunEventID: "ev-stale",
		EventType: 1, FencingToken: &staleFence, OwnerGeneration: &ownerGen,
	}); err == nil {
		t.Fatal("expected stale fencing_token RunEvent to fail")
	}
	if _, err := e.q.AppendRunEvent(e.ctx, AppendRunEventParams{
		TenantID: run.TenantID, RunID: run.RunID, Sequence: 3, RunEventID: "ev-gap", EventType: 1,
	}); err == nil {
		t.Fatal("expected non-contiguous RunEvent sequence to fail")
	}
	ev2, err := e.q.AppendRunEvent(e.ctx, AppendRunEventParams{
		TenantID: run.TenantID, RunID: run.RunID, Sequence: 2, RunEventID: "ev-start-2",
		EventType: 1, FencingToken: &run.RunFence, OwnerGeneration: &ownerGen,
	})
	requireRunOK(t, "AppendRunEvent sequence 2", err, ev2.Sequence == 2)
	events, err := e.q.ListRunEventsAfterSequence(e.ctx, ListRunEventsAfterSequenceParams{
		TenantID: run.TenantID, RunID: run.RunID, AfterSequence: 1, BatchLimit: 10,
	})
	requireRunOK(t, "ListRunEventsAfterSequence", err, len(events) == 1 && events[0].RunEventID == "ev-start-2")
}

func (e taskRunTestEnv) testSafetyBarrierBlocksAndReconciliation(t *testing.T) {
	t.Helper()
	blockReason := "grant_revoked"
	blocked, err := e.q.UpdateTaskRunLiveState(e.ctx, UpdateTaskRunLiveStateParams{
		TenantID: taskAlphaTenant, RunID: "run-a2", State: 4, FailureReason: &blockReason,
	})
	if err != nil || blocked.State != 4 {
		t.Fatalf("transition to BLOCKED failed: %v", err)
	}
	if _, err := e.q.UpdateTaskRunLiveState(e.ctx, UpdateTaskRunLiveStateParams{
		TenantID: taskAlphaTenant, RunID: "run-a2", State: 2,
	}); err == nil {
		t.Fatal("expected BLOCKED -> RUNNING automatic resume to fail")
	}
	if _, err := e.q.EndRunExecutionLease(e.ctx, EndRunExecutionLeaseParams{
		TenantID: taskAlphaTenant, LeaseID: "lease-a2", State: 3,
	}); err != nil {
		t.Fatalf("EndRunExecutionLease failed: %v", err)
	}
	failReason := "cleanup_failed"
	if _, err := e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{
		TenantID: taskAlphaTenant, RunID: "run-a2", State: 6, FailureReason: &failReason,
	}); err != nil {
		t.Fatalf("CompleteTaskRunTerminal FAILED failed: %v", err)
	}
	barrier, err := e.q.CreateRunSafetyBarrier(e.ctx, CreateRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: "sb-a2", TaskID: runAlphaTask1,
		RunID: "run-a2", OwnerGeneration: 1, Reason: 1, TriggeringEvidenceID: "evid-a2",
	})
	if err != nil || barrier.State != 1 {
		t.Fatalf("CreateRunSafetyBarrier failed: %v", err)
	}
	if _, err := e.q.CreateTaskRun(e.ctx, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-blocked-by-sb", 3)); err == nil {
		t.Fatal("expected ACTIVE safety barrier to block replacement CreateTaskRun")
	}
	e.assertBarrierClearanceUnblocksRetry(t, barrier.SafetyBarrierID)
}

func (e taskRunTestEnv) assertBarrierClearanceUnblocksRetry(t *testing.T, barrierID string) {
	t.Helper()
	active, err := e.q.GetActiveTaskSafetyBarrier(e.ctx, GetActiveTaskSafetyBarrierParams{TenantID: taskAlphaTenant, TaskID: runAlphaTask1})
	requireRunOK(t, "GetActiveTaskSafetyBarrier", err, active.SafetyBarrierID == barrierID)
	cleared, err := e.q.ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: barrierID, ClearanceReconciliationID: "recon-a2",
	})
	requireRunOK(t, "ClearRunSafetyBarrier", err, cleared.State == 2 && cleared.BarrierVersion == 2 && cleared.ClearedAt.Valid)
	if _, err := e.q.ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: barrierID, ClearanceReconciliationID: "recon-dup",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected clearing an already CLEARED barrier to fail with ErrNoRows")
	}
	got, err := e.q.GetRunSafetyBarrier(e.ctx, GetRunSafetyBarrierParams{TenantID: taskAlphaTenant, SafetyBarrierID: barrierID})
	requireRunOK(t, "GetRunSafetyBarrier", err, got.State == 2)
	barriers, err := e.q.ListTaskSafetyBarriers(e.ctx, ListTaskSafetyBarriersParams{TenantID: taskAlphaTenant, TaskID: runAlphaTask1})
	requireRunOK(t, "ListTaskSafetyBarriers", err, len(barriers) == 1)
	run3 := e.createQueuedRun(t, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-a3", 3))
	runs, err := e.q.ListTaskRuns(e.ctx, ListTaskRunsParams{TenantID: taskAlphaTenant, TaskID: runAlphaTask1, PageOffset: 0, PageLimit: 10})
	requireRunOK(t, "ListTaskRuns", err, len(runs) == 3 && runs[2].RunID == run3.RunID)
}

func (e taskRunTestEnv) testCancelRaceCompletionLocksAndRollback(t *testing.T) {
	t.Helper()
	qRun := e.createQueuedRun(t, alphaRunParams(runAlphaTask2, runAlphaCM2, "run-t2-1", 1))
	if _, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-t2-1", RunID: qRun.RunID,
		Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	}); err != nil {
		t.Fatalf("CreateRunCancellationIntent failed: %v", err)
	}
	if _, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-t2-dup", RunID: qRun.RunID,
		Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	}); err == nil {
		t.Fatal("expected second cancellation intent on same Run to fail")
	}
	if _, err := e.q.AdmitTaskRun(e.ctx, AdmitTaskRunParams{
		TenantID: taskAlphaTenant, RunID: qRun.RunID,
		ExpectedOwnerGeneration: 1, ExpectedRunFence: qRun.RunFence, ExpectedControlRevision: qRun.ControlRevision,
	}); err == nil {
		t.Fatal("expected pending cancellation intent to block AdmitTaskRun")
	}
	ci, err := e.q.GetRunCancellationIntent(e.ctx, GetRunCancellationIntentParams{TenantID: taskAlphaTenant, RunID: qRun.RunID})
	if err != nil || ci.CancellationIntentID != "ci-t2-1" {
		t.Fatalf("GetRunCancellationIntent failed: %v", err)
	}
	if _, err := e.q.UpdateRunCancellationDisposition(e.ctx, UpdateRunCancellationDispositionParams{
		TenantID: taskAlphaTenant, RunID: qRun.RunID, CancellationIntentID: ci.CancellationIntentID, Disposition: 2,
	}); err != nil {
		t.Fatalf("UpdateRunCancellationDisposition failed: %v", err)
	}
	if _, err := e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{
		TenantID: taskAlphaTenant, RunID: qRun.RunID, State: 7,
	}); err != nil {
		t.Fatalf("CompleteTaskRunTerminal CANCELLED failed: %v", err)
	}
	e.assertVerifiedCompletionAndRollback(t)
}

func (e taskRunTestEnv) assertVerifiedCompletionAndRollback(t *testing.T) {
	t.Helper()
	run2 := e.createQueuedRun(t, alphaRunParams(runAlphaTask2, runAlphaCM2, "run-t2-2", 2))
	admitted, _ := e.admitAndIssueLease(t, run2, "lease-t2-2")
	if _, err := e.q.LockTaskRunForUpdate(e.ctx, LockTaskRunForUpdateParams{TenantID: taskAlphaTenant, RunID: admitted.RunID}); err != nil {
		t.Fatalf("LockTaskRunForUpdate failed: %v", err)
	}
	if _, err := e.q.LockTaskRunForShare(e.ctx, LockTaskRunForShareParams{TenantID: taskAlphaTenant, RunID: admitted.RunID}); err != nil {
		t.Fatalf("LockTaskRunForShare failed: %v", err)
	}
	if rev, err := e.q.AdvanceTaskRunControlRevision(e.ctx, AdvanceTaskRunControlRevisionParams{TenantID: taskAlphaTenant, RunID: admitted.RunID}); err != nil || rev <= admitted.ControlRevision {
		t.Fatalf("AdvanceTaskRunControlRevision failed: %v (%d)", err, rev)
	}
	inTok, outTok, cost, wall := int64(120), int64(45), int64(0), int64(350)
	cur, mod, ver := "USD", "synthetic-noop", "v1"
	done, err := e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{
		TenantID: taskAlphaTenant, RunID: admitted.RunID, State: 5,
		UsageInputTokens: &inTok, UsageOutputTokens: &outTok, UsageCostMinorUnits: &cost,
		UsageCurrencyCode: &cur, UsageModelID: &mod, UsageModelVersion: &ver, UsageWallClockMillis: &wall,
	})
	if err != nil || done.State != 5 || !done.FinishedAt.Valid {
		t.Fatalf("CompleteTaskRunTerminal COMPLETED failed: %v", err)
	}
	if _, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-late", RunID: done.RunID,
		Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	}); err == nil {
		t.Fatal("expected cancellation intent on terminal Run to fail")
	}
	e.assertRolledBackRunLeavesNoGap(t)
}

func (e taskRunTestEnv) assertRolledBackRunLeavesNoGap(t *testing.T) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	tq := e.q.WithTx(tx)
	if _, err := tq.CreateTaskRun(e.ctx, alphaRunParams(runAlphaTask2, runAlphaCM2, "run-rollback", 3)); err != nil {
		t.Fatalf("CreateTaskRun in tx failed: %v", err)
	}
	if _, err := tq.AppendRunEvent(e.ctx, AppendRunEventParams{
		TenantID: taskAlphaTenant, RunID: "run-rollback", Sequence: 1, RunEventID: "ev-rb-1", EventType: 13,
	}); err != nil {
		t.Fatalf("AppendRunEvent in tx failed: %v", err)
	}
	if err := tx.Rollback(e.ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := e.q.GetTaskRun(e.ctx, GetTaskRunParams{TenantID: taskAlphaTenant, RunID: "run-rollback"}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("rolled-back CreateTaskRun persisted")
	}
	fresh := e.createQueuedRun(t, alphaRunParams(runAlphaTask2, runAlphaCM2, "run-t2-3", 3))
	if fresh.Attempt != 3 {
		t.Fatalf("expected rolled-back attempt 3 to remain reusable, got %d", fresh.Attempt)
	}
}
