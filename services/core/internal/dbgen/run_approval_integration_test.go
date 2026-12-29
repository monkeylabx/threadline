package dbgen

import (
	"bytes"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestRunApprovalReceiptPersistenceIntegration(t *testing.T) {
	ctx, db := openPostgresIntegrationTest(t, "run_approval")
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
		"000015_approval_and_receipts.up.sql",
	)
	base := taskRunTestEnv{taskTestEnv: taskTestEnv{ctx: ctx, db: db, q: New(db)}}
	env := seedApprovalFixtures(t, base)
	env.testActiveActionUniquenessAndAuthoredGuards(t)
	env.testOnceConsumptionGrantAndReconciliation(t)
	env.testRevocationExpiryAndSourceApprovalFKs(t)
	env.testCommandReceiptsAndTombstones(t)
	env.testProducerReceiptsCrossTenantAndRollback(t)
}

func (e runApprovalTestEnv) testActiveActionUniquenessAndAuthoredGuards(t *testing.T) {
	t.Helper()
	alphaAp := e.createSealedApproval(t, devApprovalParams(e.alphaRun1, "ap-shared", "act-1", 0xa1), []string{"h-extra-01"})
	betaAp := e.createSealedApproval(t, encryptedApprovalParams(e.betaRun1, "ap-shared", "act-1"), []string{taskOwnerActor})
	requireRunOK(t, "tenant profile isolation", nil, alphaAp.AuthoredProfileMode == 2 && betaAp.AuthoredProfileMode == 1)

	approvers, err := e.q.ListRunApprovalEligibleApprovers(e.ctx, ListRunApprovalEligibleApproversParams{TenantID: taskAlphaTenant, ApprovalID: "ap-shared"})
	requireRunOK(t, "ListRunApprovalEligibleApprovers", err, len(approvers) == 1 && approvers[0].ActorID == "h-extra-01")
	c2, err := e.q.GetRunApprovalC2Summary(e.ctx, GetRunApprovalC2SummaryParams{TenantID: taskAlphaTenant, ApprovalID: "ap-shared"})
	requireRunOK(t, "GetRunApprovalC2Summary", err, c2.ActionID == "act-1" && c2.State == 1)

	if _, err := e.q.CreateRunApproval(e.ctx, devApprovalParams(e.alphaRun1, "ap-second-pending", "act-2", 0xa2)); err == nil {
		t.Fatal("expected second active prepared action on same Run to fail")
	}
	e.assertInvalidApprovalsAndUnsealedCommitRejected(t)
}

func (e runApprovalTestEnv) assertInvalidApprovalsAndUnsealedCommitRejected(t *testing.T) {
	t.Helper()
	wrongMode := encryptedApprovalParams(e.alphaRun2, "ap-wrong-mode", "act-m")
	badCommit := devApprovalParams(e.alphaRun2, "ap-bad-commit", "act-c", 0x11)
	badCommit.ActionCommitment = []byte{0x01, 0x02}
	unsortedCaps := devApprovalParams(e.alphaRun2, "ap-bad-caps", "act-k", 0x12)
	unsortedCaps.RequestedCapabilities = []int16{10, 9}
	wildcardScope := devApprovalParams(e.alphaRun2, "ap-bad-scope", "act-s", 0x13)
	wildcardScope.ScopeToolIds = []string{"noop/*"}
	for _, bad := range []CreateRunApprovalParams{wrongMode, badCommit, unsortedCaps, wildcardScope} {
		if _, err := e.q.CreateRunApproval(e.ctx, bad); err == nil {
			t.Fatalf("expected invalid CreateRunApproval %s to fail", bad.ApprovalID)
		}
	}
	tx, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin unsealed approval tx", err, true)
	_, err = e.q.WithTx(tx).CreateRunApproval(e.ctx, devApprovalParams(e.alphaRun2, "ap-unsealed", "act-u", 0x14))
	requireRunOK(t, "insert unsealed approval", err, true)
	if err := tx.Commit(e.ctx); err == nil {
		t.Fatal("expected unsealed eligible approvers commit to fail")
	}
}

func (e runApprovalTestEnv) testOnceConsumptionGrantAndReconciliation(t *testing.T) {
	t.Helper()
	locked, err := e.q.LockRunApprovalForAdmission(e.ctx, LockRunApprovalForAdmissionParams{TenantID: taskAlphaTenant, ApprovalID: "ap-shared"})
	requireRunOK(t, "LockRunApprovalForAdmission", err, len(locked.ActionCommitment) == 32)

	grantID := "grant-once-1"
	if _, err := e.q.DecideRunApproval(e.ctx, DecideRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-shared", State: 2, DecidedByActorID: "h-extra-02",
		IssuedCapabilityGrantID: &grantID, ExpectedActionID: "act-1", ExpectedActionVersion: 1,
	}); err == nil {
		t.Fatal("expected non-eligible decider to be rejected")
	}
	decided, err := e.q.DecideRunApproval(e.ctx, DecideRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-shared", State: 2, DecidedByActorID: "h-extra-01",
		IssuedCapabilityGrantID: &grantID, DevDecisionNoteOpaquePayload: []byte{},
		ExpectedActionID: "act-1", ExpectedActionVersion: 1,
	})
	requireRunOK(t, "DecideRunApproval APPROVED", err, decided.State == 2 && *decided.DecisionRevision == 1)
	e.issueGrantAndConsumeOnce(t, grantID, locked.ActionCommitment)
}

func (e runApprovalTestEnv) issueGrantAndConsumeOnce(t *testing.T, grantID string, commitment []byte) {
	t.Helper()
	grant, err := e.q.CreateRunCapabilityGrant(e.ctx, grantParamsForApproval(e.alphaRun1, "ap-shared", grantID, 0x77))
	requireRunOK(t, "CreateRunCapabilityGrant", err, grant.State == 1)
	if _, err := e.q.GetRunCapabilityGrant(e.ctx, GetRunCapabilityGrantParams{TenantID: taskAlphaTenant, CapabilityGrantID: grantID}); err != nil {
		t.Fatalf("GetRunCapabilityGrant failed: %v", err)
	}
	if _, err := e.q.GetRunCapabilityGrantC2Summary(e.ctx, GetRunCapabilityGrantC2SummaryParams{TenantID: taskAlphaTenant, CapabilityGrantID: grantID}); err != nil {
		t.Fatalf("GetRunCapabilityGrantC2Summary failed: %v", err)
	}
	if _, err := e.q.ConsumeRunApprovalOnce(e.ctx, ConsumeRunApprovalOnceParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-shared", RunID: e.alphaRun1.RunID,
		ConsumptionID: "cons-bad", ExpectedDecisionRevision: 1, ExpectedActionCommitment: bytes.Repeat([]byte{0xff}, 32),
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected mismatched 32-byte commitment consumption to fail")
	}
	consumed, err := e.q.ConsumeRunApprovalOnce(e.ctx, ConsumeRunApprovalOnceParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-shared", RunID: e.alphaRun1.RunID,
		ConsumptionID: "cons-once-1", ExpectedDecisionRevision: 1, ExpectedActionCommitment: commitment,
	})
	requireRunOK(t, "ConsumeRunApprovalOnce", err, consumed.ConsumptionID != nil && *consumed.ConsumptionID == "cons-once-1")
	if _, err := e.q.ConsumeRunApprovalOnce(e.ctx, ConsumeRunApprovalOnceParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-shared", RunID: e.alphaRun1.RunID,
		ConsumptionID: "cons-once-2", ExpectedDecisionRevision: 1, ExpectedActionCommitment: commitment,
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected second ONCE consumption to fail")
	}
	if _, err := e.q.CreateRunApproval(e.ctx, devApprovalParams(e.alphaRun1, "ap-while-unreconciled", "act-2", 0xb2)); err == nil {
		t.Fatal("expected unreconciled consumed action to block new CreateRunApproval")
	}
	rec, err := e.q.ReconcileConsumedRunApproval(e.ctx, ReconcileConsumedRunApprovalParams{TenantID: taskAlphaTenant, ApprovalID: "ap-shared"})
	requireRunOK(t, "ReconcileConsumedRunApproval", err, rec.ActionReconciled)
}

func (e runApprovalTestEnv) testRevocationExpiryAndSourceApprovalFKs(t *testing.T) {
	t.Helper()
	e.createSealedApproval(t, devApprovalParams(e.alphaRun1, "ap-exp-2", "act-2", 0xb2), []string{"h-extra-01"})
	expired, err := e.q.ExpirePendingRunApproval(e.ctx, ExpirePendingRunApprovalParams{TenantID: taskAlphaTenant, ApprovalID: "ap-exp-2"})
	requireRunOK(t, "ExpirePendingRunApproval", err, expired.State == 4)

	e.createSealedApproval(t, devApprovalParams(e.alphaRun1, "ap-rev-3", "act-3", 0xb3), []string{"h-extra-01"})
	gID, rev1 := "grant-rev-3", int64(1)
	_, err = e.q.DecideRunApproval(e.ctx, DecideRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-rev-3", State: 2, DecidedByActorID: "h-extra-01",
		IssuedCapabilityGrantID: &gID, ExpectedActionID: "act-3", ExpectedActionVersion: 1,
	})
	requireRunOK(t, "approve ap-rev-3", err, true)
	_, err = e.q.CreateRunCapabilityGrant(e.ctx, grantParamsForApproval(e.alphaRun1, "ap-rev-3", gID, 0x88))
	requireRunOK(t, "CreateRunCapabilityGrant rev", err, true)
	revoked, err := e.q.RevokeApprovedRunApproval(e.ctx, RevokeApprovedRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-rev-3", ExpectedDecisionRevision: &rev1,
	})
	requireRunOK(t, "RevokeApprovedRunApproval", err, revoked.State == 5 && *revoked.DecisionRevision == 2)
	gRev, err := e.q.UpdateRunCapabilityGrantState(e.ctx, UpdateRunCapabilityGrantStateParams{
		TenantID: taskAlphaTenant, CapabilityGrantID: gID, State: 3,
	})
	requireRunOK(t, "UpdateRunCapabilityGrantState", err, gRev.State == 3 && gRev.RevokedAt.Valid)
	list, err := e.q.ListTaskRunApprovals(e.ctx, ListTaskRunApprovalsParams{TenantID: taskAlphaTenant, TaskID: runAlphaTask1, PageOffset: 0, PageLimit: 10})
	requireRunOK(t, "ListTaskRunApprovals", err, len(list) == 3)
	e.assertDenialIntentAndBarrierApprovalFK(t)
}

func (e runApprovalTestEnv) assertDenialIntentAndBarrierApprovalFK(t *testing.T) {
	t.Helper()
	e.createSealedApproval(t, devApprovalParams(e.alphaRun2, "ap-deny-1", "act-d1", 0xc1), []string{"h-extra-01"})
	denied, err := e.q.DecideRunApproval(e.ctx, DecideRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: "ap-deny-1", State: 3, DecidedByActorID: "h-extra-01",
		ExpectedActionID: "act-d1", ExpectedActionVersion: 1,
	})
	requireRunOK(t, "DecideRunApproval DENIED", err, denied.State == 3)
	badAp := "missing-approval"
	if _, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-bad-ap", RunID: e.alphaRun2.RunID,
		Cause: 2, Disposition: 1, RequestedByActorID: "h-extra-01", SourceApprovalID: &badAp,
	}); err == nil {
		t.Fatal("expected unknown source_approval_id on cancellation intent to fail FK")
	}
	apID := "ap-deny-1"
	ci, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-deny-1", RunID: e.alphaRun2.RunID,
		Cause: 2, Disposition: 1, RequestedByActorID: "h-extra-01", SourceApprovalID: &apID,
	})
	requireRunOK(t, "CreateRunCancellationIntent APPROVAL_DENIED", err, ci.SourceApprovalID != nil)
	sb, err := e.q.CreateRunSafetyBarrier(e.ctx, CreateRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: "sb-ap-1", TaskID: e.alphaRun2.TaskID,
		RunID: e.alphaRun2.RunID, OwnerGeneration: 1, Reason: 2,
		SourceCancellationIntentID: &ci.CancellationIntentID, SourceApprovalID: &apID, TriggeringEvidenceID: "evid-ap-1",
	})
	requireRunOK(t, "CreateRunSafetyBarrier with source_approval_id", err, sb.State == 1)
}

func (e runApprovalTestEnv) testCommandReceiptsAndTombstones(t *testing.T) {
	t.Helper()
	taskID, runID, rtID := e.alphaRun1.TaskID, e.alphaRun1.RunID, e.alphaRun1.TargetRuntimeID
	rtGen, ownerGen := e.alphaRun1.TargetRuntimeGeneration, e.alphaRun1.OwnerGeneration
	humanRPC := "threadline.task.v1.RunService/StartRun"
	hRcpt, err := e.q.CreateTaskCommandReceipt(e.ctx, CreateTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-h-1", NamespaceKind: 1,
		ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC,
		OperationID: "op-start-1", RequestCommitment: bytes.Repeat([]byte{0x41}, 32),
		TaskID: &taskID, RunID: &runID,
	})
	requireRunOK(t, "CreateTaskCommandReceipt human", err, hRcpt.ReceiptState == 1)
	if _, err := e.q.CreateTaskCommandReceipt(e.ctx, CreateTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-h-dup", NamespaceKind: 1,
		ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC,
		OperationID: "op-start-1", RequestCommitment: bytes.Repeat([]byte{0x42}, 32),
	}); err == nil {
		t.Fatal("expected duplicate/conflicting Human operation_id to fail")
	}
	gotH, err := e.q.GetHumanTaskCommandReceipt(e.ctx, GetHumanTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC, OperationID: "op-start-1",
	})
	requireRunOK(t, "GetHumanTaskCommandReceipt", err, gotH.ReceiptID == "rcpt-h-1")
	tomb, err := e.q.TombstoneTaskCommandReceipt(e.ctx, TombstoneTaskCommandReceiptParams{TenantID: taskAlphaTenant, ReceiptID: "rcpt-h-1"})
	requireRunOK(t, "TombstoneTaskCommandReceipt", err, tomb.ReceiptState == 2 && tomb.ExpiredAt.Valid)
	if _, err := e.q.CreateTaskCommandReceipt(e.ctx, CreateTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-h-reopen", NamespaceKind: 1,
		ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC,
		OperationID: "op-start-1", RequestCommitment: bytes.Repeat([]byte{0x41}, 32),
	}); err == nil {
		t.Fatal("expected tombstoned Human operation_id recreation to fail")
	}
	rtRPC := "threadline.runtime.v1.RuntimeGatewayService/RequestApproval"
	_, err = e.q.CreateTaskCommandReceipt(e.ctx, CreateTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-rt-1", NamespaceKind: 2,
		ActorID: taskOwnerActor, DeviceID: e.alphaRun1.ExecutionDeviceID,
		RuntimeID: &rtID, RuntimeGeneration: &rtGen, RunOwnerGeneration: &ownerGen,
		RpcMethod: rtRPC, OperationID: "op-req-ap-1", RequestCommitment: bytes.Repeat([]byte{0x51}, 32), RunID: &runID,
	})
	requireRunOK(t, "CreateTaskCommandReceipt runtime", err, true)
	gotRT, err := e.q.GetRuntimeTaskCommandReceipt(e.ctx, GetRuntimeTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ActorID: taskOwnerActor, DeviceID: e.alphaRun1.ExecutionDeviceID,
		RuntimeID: rtID, RuntimeGeneration: rtGen, RunID: runID, RunOwnerGeneration: ownerGen,
		RpcMethod: rtRPC, OperationID: "op-req-ap-1",
	})
	requireRunOK(t, "GetRuntimeTaskCommandReceipt", err, gotRT.ReceiptID == "rcpt-rt-1")
}

func (e runApprovalTestEnv) testProducerReceiptsCrossTenantAndRollback(t *testing.T) {
	t.Helper()
	pr, err := e.q.CreateRunProducerReceipt(e.ctx, CreateRunProducerReceiptParams{
		TenantID: taskAlphaTenant, RuntimeID: e.alphaRun1.TargetRuntimeID,
		RuntimeGeneration: e.alphaRun1.TargetRuntimeGeneration, RunID: e.alphaRun1.RunID,
		OwnerGeneration: e.alphaRun1.OwnerGeneration, ProducerID: "prod-a1",
		ProducerPosition: 1, ProducerEventID: "pev-1",
		PayloadCommitment: bytes.Repeat([]byte{0x61}, 32),
		RunEventID:        "rev-ap-start-1", CanonicalSequence: 1,
	})
	requireRunOK(t, "CreateRunProducerReceipt", err, pr.CanonicalSequence == 1)
	if _, err := e.q.CreateRunProducerReceipt(e.ctx, CreateRunProducerReceiptParams{
		TenantID: taskAlphaTenant, RuntimeID: e.alphaRun1.TargetRuntimeID,
		RuntimeGeneration: e.alphaRun1.TargetRuntimeGeneration, RunID: e.alphaRun1.RunID,
		OwnerGeneration: e.alphaRun1.OwnerGeneration, ProducerID: "prod-a1",
		ProducerPosition: 3, ProducerEventID: "pev-gap",
		PayloadCommitment: bytes.Repeat([]byte{0x62}, 32),
		RunEventID:        "rev-ap-start-1", CanonicalSequence: 1,
	}); err == nil {
		t.Fatal("expected non-contiguous producer_position gap to fail")
	}
	if _, err := e.q.CreateRunProducerReceipt(e.ctx, CreateRunProducerReceiptParams{
		TenantID: taskBetaTenant, RuntimeID: e.betaRun1.TargetRuntimeID,
		RuntimeGeneration: e.betaRun1.TargetRuntimeGeneration, RunID: e.betaRun1.RunID,
		OwnerGeneration: e.betaRun1.OwnerGeneration, ProducerID: "prod-b1",
		ProducerPosition: 1, ProducerEventID: "pev-xtenant",
		PayloadCommitment: bytes.Repeat([]byte{0x63}, 32),
		RunEventID:        "rev-ap-start-1", CanonicalSequence: 1,
	}); err == nil {
		t.Fatal("expected cross-tenant RunEvent FK on producer receipt to fail")
	}
	got, err := e.q.GetRunProducerReceipt(e.ctx, GetRunProducerReceiptParams{
		TenantID: taskAlphaTenant, RuntimeID: e.alphaRun1.TargetRuntimeID,
		RuntimeGeneration: e.alphaRun1.TargetRuntimeGeneration, RunID: e.alphaRun1.RunID,
		OwnerGeneration: e.alphaRun1.OwnerGeneration, ProducerID: "prod-a1", ProducerPosition: 1,
	})
	requireRunOK(t, "GetRunProducerReceipt", err, got.ProducerEventID == "pev-1")
	tomb, err := e.q.TombstoneRunProducerReceipt(e.ctx, TombstoneRunProducerReceiptParams{
		TenantID: taskAlphaTenant, RuntimeID: e.alphaRun1.TargetRuntimeID,
		RuntimeGeneration: e.alphaRun1.TargetRuntimeGeneration, RunID: e.alphaRun1.RunID,
		OwnerGeneration: e.alphaRun1.OwnerGeneration, ProducerID: "prod-a1", ProducerPosition: 1,
	})
	requireRunOK(t, "TombstoneRunProducerReceipt", err, tomb.ReceiptState == 2)
	e.assertReceiptRollbackLeavesNoRow(t)
}

func (e runApprovalTestEnv) assertReceiptRollbackLeavesNoRow(t *testing.T) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin rollback tx", err, true)
	humanRPC := "threadline.task.v1.TaskService/CreateTask"
	_, err = e.q.WithTx(tx).CreateTaskCommandReceipt(e.ctx, CreateTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-rb-1", NamespaceKind: 1,
		ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC,
		OperationID: "op-rb-1", RequestCommitment: bytes.Repeat([]byte{0x71}, 32),
	})
	requireRunOK(t, "insert receipt in tx", err, true)
	requireRunOK(t, "rollback receipt tx", tx.Rollback(e.ctx), true)
	if _, err := e.q.GetHumanTaskCommandReceipt(e.ctx, GetHumanTaskCommandReceiptParams{
		TenantID: taskAlphaTenant, ActorID: taskOwnerActor, DeviceID: "dev-h-1", RpcMethod: humanRPC, OperationID: "op-rb-1",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("rolled-back command receipt persisted")
	}
}
