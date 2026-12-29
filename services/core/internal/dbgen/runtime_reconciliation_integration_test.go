package dbgen

import (
	"bytes"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestRuntimeReconciliationPersistenceIntegration(t *testing.T) {
	if !safePostgresTestDatabaseName("threadline_runtime_reconciliation_go_test_123_456", "runtime_reconciliation") {
		t.Fatal("expected generated Runtime Reconciliation test database name to pass deletion guard")
	}
	ctx, db := openPostgresIntegrationTest(t, "runtime_reconciliation")
	applyPostgresTestMigrations(t, ctx, db,
		"000001_core_foundation.up.sql", "000002_organization.up.sql", "000003_member.up.sql",
		"000004_space.up.sql", "000005_channel_dm.up.sql", "000006_channel_membership.up.sql",
		"000011_channel_event.up.sql", "000013_task_parent.up.sql", "000014_task_run_barrier.up.sql",
		"000015_approval_and_receipts.up.sql", "000016_runtime_control_stream.up.sql",
		"000017_runtime_reconciliation_receipts.up.sql",
	)
	base := taskRunTestEnv{taskTestEnv: taskTestEnv{ctx: ctx, db: db, q: New(db)}}
	env := seedRuntimeReconciliationFixtures(t, base)
	env.testAssignmentsTTLRotationLedgerAndIsolation(t)
	env.testCleanupEvidencesAndAtomicBarrierClearance(t)
	assertAuthorityReceiptsTombstonesAndRollback(t, env)
}

func (e runtimeReconciliationTestEnv) testAssignmentsTTLRotationLedgerAndIsolation(t *testing.T) {
	t.Helper()
	r1 := e.alphaRuns[0]
	badTTL := reconAssignmentParams(r1, "ra-over-ttl", "wrk-rc-a-1", "rcred-ttl", 0x11)
	badTTL.ExpiresAt = pgtype.Timestamptz{Time: badTTL.IssuedAt.Time.Add(30*time.Minute + time.Second), Valid: true}
	futureTTL := reconAssignmentParams(r1, "ra-future", "wrk-rc-a-1", "rcred-fut", 0x12)
	futureTTL.IssuedAt = pgtype.Timestamptz{Time: time.Now().UTC().Add(2 * time.Hour), Valid: true}
	futureTTL.ExpiresAt = pgtype.Timestamptz{Time: time.Now().UTC().Add(150 * time.Minute), Valid: true}
	for _, bad := range []CreateRuntimeReconciliationAssignmentParams{badTTL, futureTTL, reconAssignmentParams(r1, "ra-zero", "wrk-rc-a-1", "rcred-zero", 0x00)} {
		if _, err := e.q.CreateRuntimeReconciliationAssignment(e.ctx, bad); err == nil {
			t.Fatalf("expected invalid reconciliation assignment %s to fail", bad.AssignmentID)
		}
	}
	created, err := e.q.CreateRuntimeReconciliationAssignment(e.ctx, reconAssignmentParams(r1, "ra-a-1", "wrk-rc-a-1", "rcred-a-1", 0xa1))
	requireRunOK(t, "CreateRuntimeReconciliationAssignment alpha", err, created.AssignmentRevision == 1)
	betaPast := reconAssignmentParams(e.betaRun, "ra-a-1", "wrk-rc-b-1", "rcred-a-1", 0xb1)
	betaPast.IssuedAt = pgtype.Timestamptz{Time: time.Now().UTC().Add(-10 * time.Minute), Valid: true}
	betaPast.ExpiresAt = pgtype.Timestamptz{Time: time.Now().UTC().Add(-5 * time.Minute), Valid: true}
	_, err = e.q.CreateRuntimeReconciliationAssignment(e.ctx, betaPast)
	requireRunOK(t, "CreateRuntimeReconciliationAssignment beta isolated", err, true)
	e.assertRotationLedgerAndLifecycle(t, r1, created.IssuedAt.Time)
}

func (e runtimeReconciliationTestEnv) assertRotationLedgerAndLifecycle(t *testing.T, r1 DomainTaskRun, baseIssued time.Time) {
	t.Helper()
	d1, d2 := bytes.Repeat([]byte{0xa1}, 32), bytes.Repeat([]byte{0xa2}, 32)
	byDigest, err := e.q.GetRuntimeReconciliationAssignmentByDigest(e.ctx, d1)
	requireRunOK(t, "GetRuntimeReconciliationAssignmentByDigest d1", err, byDigest.AssignmentID == "ra-a-1")
	exp, err := e.q.ExpireRuntimeReconciliationAssignment(e.ctx, ExpireRuntimeReconciliationAssignmentParams{TenantID: taskAlphaTenant, AssignmentID: "ra-a-1"})
	requireRunOK(t, "ExpireRuntimeReconciliationAssignment", err, exp.State == 2)
	rev, err := e.q.RevokeRuntimeReconciliationAssignment(e.ctx, RevokeRuntimeReconciliationAssignmentParams{TenantID: taskAlphaTenant, AssignmentID: "ra-a-1"})
	requireRunOK(t, "RevokeRuntimeReconciliationAssignment", err, rev.State == 3 && rev.RevokedAt.Valid)
	ci, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-rc-1", RunID: r1.RunID, Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	})
	requireRunOK(t, "CreateRunCancellationIntent r1", err, true)
	now := time.Now().UTC().Truncate(time.Second)
	if baseIssued.After(now) {
		now = baseIssued
	}
	rot, err := e.q.RotateRuntimeReconciliationAssignment(e.ctx, RotateRuntimeReconciliationAssignmentParams{
		TenantID: taskAlphaTenant, AssignmentID: "ra-a-1", ExpectedAssignmentRevision: 1,
		CredentialID: "rcred-a-2", TokenDigest: d2, TargetCancellationIntentID: &ci.CancellationIntentID,
		IssuedAt: pgtype.Timestamptz{Time: now, Valid: true}, ExpiresAt: pgtype.Timestamptz{Time: now.Add(15 * time.Minute), Valid: true},
	})
	requireRunOK(t, "RotateRuntimeReconciliationAssignment rev2", err, rot.AssignmentRevision == 2 && rot.State == 1)
	if _, err := e.q.GetRuntimeReconciliationAssignmentByDigest(e.ctx, d1); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected superseded token_digest d1 to be unreachable after rotation")
	}
	for _, badRot := range []RotateRuntimeReconciliationAssignmentParams{
		{TenantID: taskAlphaTenant, AssignmentID: "ra-a-1", ExpectedAssignmentRevision: 2, CredentialID: "rcred-a-1", TokenDigest: bytes.Repeat([]byte{0xa3}, 32), IssuedAt: rot.IssuedAt, ExpiresAt: rot.ExpiresAt},
		{TenantID: taskAlphaTenant, AssignmentID: "ra-a-1", ExpectedAssignmentRevision: 2, CredentialID: "rcred-a-3", TokenDigest: d1, IssuedAt: rot.IssuedAt, ExpiresAt: rot.ExpiresAt},
	} {
		if _, err := e.q.RotateRuntimeReconciliationAssignment(e.ctx, badRot); err == nil {
			t.Fatal("expected historical rotated credential_id or token_digest reuse to fail")
		}
	}
	ref, err := e.q.GetRuntimeReconciliationAssignmentRef(e.ctx, GetRuntimeReconciliationAssignmentRefParams{TenantID: taskAlphaTenant, AssignmentID: "ra-a-1"})
	requireRunOK(t, "GetRuntimeReconciliationAssignmentRef", err, ref.AssignmentRevision == 2)
}

func (e runtimeReconciliationTestEnv) testCleanupEvidencesAndAtomicBarrierClearance(t *testing.T) {
	t.Helper()
	r1 := e.alphaRuns[0]
	assignID, ciID, rev1, rev2 := "ra-a-1", "ci-rc-1", int64(1), int64(2)
	betaAssign := "ra-a-1"
	ciBeta, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskBetaTenant, CancellationIntentID: "ci-rc-b1", RunID: e.betaRun.RunID, Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	})
	requireRunOK(t, "CreateRunCancellationIntent beta", err, true)
	expBetaEv := cleanupEvidenceParams(e.betaRun, "ev-exp-b1", "wrk-rc-b-1", profileSyntheticNoWorker, verdictSyntheticNoWorker)
	expBetaEv.ReconciliationAssignmentID, expBetaEv.ReconciliationAssignmentRevision, expBetaEv.CancellationIntentID = &betaAssign, &rev1, &ciBeta.CancellationIntentID
	staleRev := cleanupEvidenceParams(r1, "ev-stale-rev", "wrk-rc-a-1", profileNativeContainment, verdictCleanupFailed)
	staleRev.ReconciliationAssignmentID, staleRev.ReconciliationAssignmentRevision, staleRev.CancellationIntentID = &assignID, &rev1, &ciID
	for _, badEv := range []CreateRunCleanupEvidenceParams{
		cleanupEvidenceParams(r1, "ev-bad-synth", "wrk-rc-a-1", profileNativeContainment, verdictSyntheticNoWorker),
		cleanupEvidenceParams(r1, "ev-bad-sealed", "wrk-rc-a-1", profileSyntheticNoWorker, verdictSealedAndEmpty),
		expBetaEv,
		staleRev,
	} {
		if _, err := e.q.CreateRunCleanupEvidence(e.ctx, badEv); err == nil {
			t.Fatalf("expected invalid cleanup evidence %s to fail", badEv.EvidenceID)
		}
	}
	failEv := cleanupEvidenceParams(r1, "ev-fail-1", "wrk-rc-a-1", profileNativeContainment, verdictCleanupFailed)
	failEv.ReconciliationAssignmentID, failEv.ReconciliationAssignmentRevision, failEv.CancellationIntentID = &assignID, &rev2, &ciID
	failEv.MinimizedReason = "cleanup_failed"
	_, err = e.q.CreateRunCleanupEvidence(e.ctx, failEv)
	requireRunOK(t, "CreateRunCleanupEvidence CLEANUP_FAILED", err, true)
	if _, err := e.q.CreateRunCleanupEvidence(e.ctx, cleanupEvidenceParams(r1, "ev-switch-synth", "wrk-rc-a-1", profileSyntheticNoWorker, verdictSyntheticNoWorker)); err == nil {
		t.Fatal("expected switching native Run to synthetic containment profile to fail")
	}
	e.assertBarrierClearanceAtomicityAndReplacementRun(t, r1)
}

func (e runtimeReconciliationTestEnv) assertBarrierClearanceAtomicityAndReplacementRun(t *testing.T, r1 DomainTaskRun) {
	t.Helper()
	reason, ciID, failEvID := "cleanup_failed", "ci-rc-1", "ev-fail-1"
	_, err := e.q.UpdateRunCancellationDisposition(e.ctx, UpdateRunCancellationDispositionParams{
		TenantID: taskAlphaTenant, RunID: r1.RunID, CancellationIntentID: ciID, Disposition: cancelDispositionSuperseded,
	})
	requireRunOK(t, "supersede r1 cancellation intent", err, true)
	_, err = e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{
		TenantID: taskAlphaTenant, RunID: r1.RunID, State: runStateFailed, FailureReason: &reason,
	})
	requireRunOK(t, "CompleteTaskRunTerminal FAILED", err, true)
	sb, err := e.q.CreateRunSafetyBarrier(e.ctx, CreateRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: "sb-rc-1", TaskID: r1.TaskID, RunID: r1.RunID,
		OwnerGeneration: 1, Reason: 1, SourceCancellationIntentID: &ciID, TriggeringEvidenceID: failEvID,
	})
	requireRunOK(t, "CreateRunSafetyBarrier ACTIVE", err, sb.State == barrierStateActive)
	if _, err := e.q.CreateTaskRun(e.ctx, alphaRunParams(r1.TaskID, r1.ContextManifestID, "run-rc-blocked", 2)); err == nil {
		t.Fatal("expected ACTIVE safety barrier to block attempt 2 Run creation")
	}
	for _, badRes := range []CreateRunSafetyBarrierResolutionParams{
		{TenantID: taskAlphaTenant, ResolutionID: "res-orphan", TaskID: r1.TaskID, RunID: r1.RunID, SafetyBarrierID: sb.SafetyBarrierID, OwnerGeneration: 1, VerifierActorType: 3, VerifierActorID: reconServiceVerifierID, VerificationSource: "operator_attestation", AuditEventID: "aud-orphan", MinimizedRationale: "missing_clear"},
		{TenantID: taskAlphaTenant, ResolutionID: "res-bad-ev", TaskID: r1.TaskID, RunID: r1.RunID, SafetyBarrierID: sb.SafetyBarrierID, OwnerGeneration: 1, VerifierActorType: 3, VerifierActorID: reconServiceVerifierID, VerificationSource: "supervisor_cleanup_evidence", CleanupEvidenceID: &failEvID, AuditEventID: "aud-bad", MinimizedRationale: "failed_verdict"},
		{TenantID: taskAlphaTenant, ResolutionID: "res-agent", TaskID: r1.TaskID, RunID: r1.RunID, SafetyBarrierID: sb.SafetyBarrierID, OwnerGeneration: 1, VerifierActorType: 2, VerifierActorID: r1.AgentActorID, VerificationSource: "agent_claim", AuditEventID: "aud-ag", MinimizedRationale: "agent_forbidden"},
	} {
		if _, err := e.q.CreateRunSafetyBarrierResolution(e.ctx, badRes); err == nil {
			t.Fatalf("expected invalid barrier resolution %s to fail", badRes.ResolutionID)
		}
	}
	e.commitAtomicBarrierClearanceAndStartAttempt2(t, r1, sb.SafetyBarrierID)
}

func (e runtimeReconciliationTestEnv) commitAtomicBarrierClearanceAndStartAttempt2(t *testing.T, r1 DomainTaskRun, barrierID string) {
	t.Helper()
	sealedEv, err := e.q.CreateRunCleanupEvidence(e.ctx, cleanupEvidenceParams(r1, "ev-sealed-ok", "wrk-rc-a-1", profileNativeContainment, verdictSealedAndEmpty))
	requireRunOK(t, "CreateRunCleanupEvidence SEALED_AND_EMPTY", err, sealedEv.Verdict == verdictSealedAndEmpty)
	tx, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin atomic clearance tx", err, true)
	qtx := e.q.WithTx(tx)
	_, err = qtx.CreateRunSafetyBarrierResolution(e.ctx, CreateRunSafetyBarrierResolutionParams{
		TenantID: taskAlphaTenant, ResolutionID: "res-rc-1", TaskID: r1.TaskID, RunID: r1.RunID,
		SafetyBarrierID: barrierID, OwnerGeneration: 1, VerifierActorType: 3, VerifierActorID: reconServiceVerifierID,
		VerificationSource: "supervisor_cleanup_evidence", CleanupEvidenceID: &sealedEv.EvidenceID,
		AuditEventID: "aud-rc-1", MinimizedRationale: "verified_containment_empty",
	})
	requireRunOK(t, "CreateRunSafetyBarrierResolution", err, true)
	cleared, err := qtx.ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: barrierID, ClearanceReconciliationID: "res-rc-1",
	})
	requireRunOK(t, "ClearRunSafetyBarrier after resolution", err, cleared.State == barrierStateCleared)
	requireRunOK(t, "commit atomic clearance tx", tx.Commit(e.ctx), true)

	gotRes, err := e.q.GetRunSafetyBarrierResolutionByBarrier(e.ctx, GetRunSafetyBarrierResolutionByBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: barrierID,
	})
	requireRunOK(t, "GetRunSafetyBarrierResolutionByBarrier", err, gotRes.ResolutionID == "res-rc-1")
	evs, err := e.q.ListRunCleanupEvidences(e.ctx, ListRunCleanupEvidencesParams{TenantID: taskAlphaTenant, RunID: r1.RunID})
	requireRunOK(t, "ListRunCleanupEvidences", err, len(evs) == 2)
	stillFailed, err := e.q.GetTaskRun(e.ctx, GetTaskRunParams{TenantID: taskAlphaTenant, RunID: r1.RunID})
	requireRunOK(t, "terminal Run 1 unchanged", err, stillFailed.State == runStateFailed)
	attempt2 := e.createQueuedRun(t, alphaRunParams(r1.TaskID, r1.ContextManifestID, "run-rc-a-1-att2", 2))
	requireRunOK(t, "attempt 2 unblocked after barrier clearance", nil, attempt2.Attempt == 2)
}
