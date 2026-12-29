package dbgen

import (
	"bytes"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func assertAuthorityReceiptsTombstonesAndRollback(t *testing.T, e runtimeReconciliationTestEnv) {
	t.Helper()
	assertAdmitRunAndCleanupReceipts(t, e)
	assertAdmitActionUncertainBarrierAndCancelledCleanup(t, e)
	assertReservationReleaseStreamRetireAndRollback(t, e)
}

func assertAdmitRunAndCleanupReceipts(t *testing.T, e runtimeReconciliationTestEnv) {
	t.Helper()
	r1 := e.alphaRuns[0]
	opType, opID, assignID, wrkID := int16(1), taskOwnerActor, "ra-a-1", "wrk-rc-a-1"
	admID, dispID, leaseID := "adm-rc-1", "disp-rc-a-1", "lease-rc-a-1"
	pAdm := CreateRuntimeAuthorityReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-admit-a1", NamespaceKind: 1,
		OperatorActorType: &opType, OperatorActorID: &opID, ReconciliationAssignmentID: &assignID,
		DeviceID: r1.ExecutionDeviceID, RuntimeID: r1.TargetRuntimeID, RuntimeGeneration: 1,
		TaskID: r1.TaskID, RunID: r1.RunID, OwnerGeneration: 1, WorkerIncarnationID: &wrkID,
		RpcMethod: rpcAdmitRun, OperationID: "op-admit-a1", RequestCommitment: bytes.Repeat([]byte{0x41}, 32),
		AdmissionID: &admID, DispatchID: &dispID, ExecutionLeaseID: &leaseID, ResultControlRevision: 2,
	}
	wrongWrk := "wrk-other"
	badWrk := pAdm
	badWrk.WorkerIncarnationID = &wrongWrk
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, badWrk); err == nil {
		t.Fatal("expected AdmitRun receipt with mismatched worker_incarnation_id to fail")
	}
	_, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, pAdm)
	requireRunOK(t, "CreateRuntimeAuthorityReceipt AdmitRun", err, true)
	dupAdm := pAdm
	dupAdm.ReceiptID, dupAdm.OperationID = "rcpt-admit-dup", "op-admit-dup"
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, dupAdm); err == nil {
		t.Fatal("expected duplicate admission_id receipt to fail")
	}

	evFail, evSealed, ciID, sbID := "ev-fail-1", "ev-sealed-ok", "ci-rc-1", "sb-rc-1"
	stCompleted, stFailed, dispSup, sbCleared := runStateCompleted, runStateFailed, cancelDispositionSuperseded, barrierStateCleared
	pClean := CreateRuntimeAuthorityReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-clean-a1", NamespaceKind: 2,
		ReconciliationAssignmentID: &assignID, DeviceID: r1.ExecutionDeviceID,
		RuntimeID: r1.TargetRuntimeID, RuntimeGeneration: 1, TaskID: r1.TaskID, RunID: r1.RunID,
		OwnerGeneration: 1, WorkerIncarnationID: &wrkID, RpcMethod: rpcReportCleanup,
		OperationID: "op-clean-a1", RequestCommitment: bytes.Repeat([]byte{0x42}, 32),
		CleanupEvidenceID: &evFail, CommittedTerminalState: &stCompleted, CancellationIntentID: &ciID, ResultControlRevision: 3,
	}
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, pClean); err == nil {
		t.Fatal("expected ReportCleanup receipt with RUN_STATE_COMPLETED (5) to fail")
	}
	pClean.CleanupEvidenceID, pClean.CommittedTerminalState = &evSealed, &stFailed
	pClean.CancellationDisposition, pClean.SafetyBarrierID, pClean.SafetyBarrierState = &dispSup, &sbID, &sbCleared
	_, err = e.q.CreateRuntimeAuthorityReceipt(e.ctx, pClean)
	requireRunOK(t, "CreateRuntimeAuthorityReceipt barrier-targeted FAILED cleanup", err, true)
	tomb, err := e.q.TombstoneRuntimeAuthorityReceipt(e.ctx, TombstoneRuntimeAuthorityReceiptParams{TenantID: taskAlphaTenant, ReceiptID: "rcpt-clean-a1"})
	requireRunOK(t, "TombstoneRuntimeAuthorityReceipt", err, tomb.ReceiptState == 2)
	pClean.ReceiptID = "rcpt-clean-reopen"
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, pClean); err == nil {
		t.Fatal("expected tombstoned ReportCleanup operation_id recreation to fail")
	}
}

func assertAdmitActionUncertainBarrierAndCancelledCleanup(t *testing.T, e runtimeReconciliationTestEnv) {
	t.Helper()
	r2 := e.alphaRuns[1]
	_, err := e.q.CreateRuntimeReconciliationAssignment(e.ctx, reconAssignmentParams(r2, "ra-a-2", "wrk-rc-a-2", "rcred-a-20", 0xc2))
	requireRunOK(t, "CreateRuntimeReconciliationAssignment r2", err, true)
	apEnv := runApprovalTestEnv{taskRunTestEnv: e.taskRunTestEnv}
	pAp := devApprovalParams(r2, "ap-rc-2", "act-rc-2", 0x61)
	ap := apEnv.createSealedApproval(t, pAp, []string{"h-extra-01"})
	grantID := "cg-rc-2"
	_, err = e.q.DecideRunApproval(e.ctx, DecideRunApprovalParams{
		TenantID: taskAlphaTenant, ApprovalID: ap.ApprovalID, State: approvalStateApproved,
		DecidedByActorID: "h-extra-01", IssuedCapabilityGrantID: &grantID, ExpectedActionID: ap.ActionID, ExpectedActionVersion: 1,
	})
	requireRunOK(t, "DecideRunApproval r2", err, true)
	cons, err := e.q.ConsumeRunApprovalOnce(e.ctx, ConsumeRunApprovalOnceParams{
		TenantID: taskAlphaTenant, ApprovalID: ap.ApprovalID, RunID: r2.RunID,
		ConsumptionID: "cons-rc-2", ExpectedDecisionRevision: 1, ExpectedActionCommitment: pAp.ActionCommitment,
	})
	requireRunOK(t, "ConsumeRunApprovalOnce r2", err, cons.ConsumptionID != nil)
	opType, opID, rev1, actVer, badCons := int16(1), taskOwnerActor, int64(1), int64(1), "cons-wrong"
	pAct := CreateRuntimeAuthorityReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-act-a2", NamespaceKind: 1,
		OperatorActorType: &opType, OperatorActorID: &opID, DeviceID: r2.ExecutionDeviceID,
		RuntimeID: r2.TargetRuntimeID, RuntimeGeneration: 1, TaskID: r2.TaskID, RunID: r2.RunID,
		OwnerGeneration: 1, RpcMethod: rpcAdmitAction, OperationID: "op-act-a2",
		RequestCommitment: bytes.Repeat([]byte{0x51}, 32), ApprovalID: &ap.ApprovalID,
		DecisionRevision: &rev1, ActionID: &ap.ActionID, ActionVersion: &actVer,
		ConsumptionID: &badCons, ResultControlRevision: 3,
	}
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, pAct); err == nil {
		t.Fatal("expected AdmitAction receipt with mismatched consumption_id to fail")
	}
	pAct.ConsumptionID = cons.ConsumptionID
	_, err = e.q.CreateRuntimeAuthorityReceipt(e.ctx, pAct)
	requireRunOK(t, "CreateRuntimeAuthorityReceipt AdmitAction", err, true)
	pAct.ReceiptID = "rcpt-act-dup-ns"
	if _, err := e.q.CreateRuntimeAuthorityReceipt(e.ctx, pAct); err == nil {
		t.Fatal("expected duplicate runtime_ns_unique AdmitAction receipt to fail")
	}
	assertUncertainActionBarrierAndCancelCleanup(t, e, r2, ap.ApprovalID)
}

func assertUncertainActionBarrierAndCancelCleanup(t *testing.T, e runtimeReconciliationTestEnv, r2 DomainTaskRun, approvalID string) {
	t.Helper()
	sbAct, err := e.q.CreateRunSafetyBarrier(e.ctx, CreateRunSafetyBarrierParams{
		TenantID: taskAlphaTenant, SafetyBarrierID: "sb-act-2", TaskID: r2.TaskID, RunID: r2.RunID,
		OwnerGeneration: 1, Reason: 2, SourceApprovalID: &approvalID, TriggeringEvidenceID: "cons-rc-2",
	})
	requireRunOK(t, "CreateRunSafetyBarrier UNCERTAIN_ACTION_OUTCOME", err, true)
	txBad, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin unreconciled action tx", err, true)
	_, err = e.q.WithTx(txBad).ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{TenantID: taskAlphaTenant, SafetyBarrierID: sbAct.SafetyBarrierID, ClearanceReconciliationID: "res-act-unrec"})
	requireRunOK(t, "stage barrier clear", err, true)
	_, err = e.q.WithTx(txBad).CreateRunSafetyBarrierResolution(e.ctx, CreateRunSafetyBarrierResolutionParams{
		TenantID: taskAlphaTenant, ResolutionID: "res-act-unrec", TaskID: r2.TaskID, RunID: r2.RunID,
		SafetyBarrierID: sbAct.SafetyBarrierID, OwnerGeneration: 1, VerifierActorType: 3, VerifierActorID: reconServiceVerifierID,
		VerificationSource: "operator_action_audit", ReconciledApprovalID: &approvalID, AuditEventID: "aud-unrec", MinimizedRationale: "unreconciled",
	})
	requireRunOK(t, "stage resolution", err, true)
	if err := txBad.Commit(e.ctx); err == nil {
		t.Fatal("expected approval-sourced barrier clearance without action_reconciled=TRUE to fail at commit")
	}

	txOK, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin reconciled action tx", err, true)
	_, err = e.q.WithTx(txOK).ReconcileConsumedRunApproval(e.ctx, ReconcileConsumedRunApprovalParams{TenantID: taskAlphaTenant, ApprovalID: approvalID})
	requireRunOK(t, "ReconcileConsumedRunApproval", err, true)
	_, err = e.q.WithTx(txOK).ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{TenantID: taskAlphaTenant, SafetyBarrierID: sbAct.SafetyBarrierID, ClearanceReconciliationID: "res-act-ok"})
	requireRunOK(t, "ClearRunSafetyBarrier", err, true)
	_, err = e.q.WithTx(txOK).CreateRunSafetyBarrierResolution(e.ctx, CreateRunSafetyBarrierResolutionParams{
		TenantID: taskAlphaTenant, ResolutionID: "res-act-ok", TaskID: r2.TaskID, RunID: r2.RunID,
		SafetyBarrierID: sbAct.SafetyBarrierID, OwnerGeneration: 1, VerifierActorType: 3, VerifierActorID: reconServiceVerifierID,
		VerificationSource: "operator_action_audit", ReconciledApprovalID: &approvalID, AuditEventID: "aud-act-ok", MinimizedRationale: "action_no_effect_verified",
	})
	requireRunOK(t, "CreateRunSafetyBarrierResolution", err, true)
	requireRunOK(t, "commit reconciled action barrier clearance", txOK.Commit(e.ctx), true)
	finishCancelledCleanupReceipt(t, e, r2)
}

func finishCancelledCleanupReceipt(t *testing.T, e runtimeReconciliationTestEnv, r2 DomainTaskRun) {
	t.Helper()
	assignID, wrkID, rev1 := "ra-a-2", "wrk-rc-a-2", int64(1)
	ci, err := e.q.CreateRunCancellationIntent(e.ctx, CreateRunCancellationIntentParams{
		TenantID: taskAlphaTenant, CancellationIntentID: "ci-rc-2", RunID: r2.RunID, Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	})
	requireRunOK(t, "CreateRunCancellationIntent r2", err, true)
	evP := cleanupEvidenceParams(r2, "ev-cancel-2", wrkID, profileNativeContainment, verdictSealedAndEmpty)
	evP.ReconciliationAssignmentID, evP.ReconciliationAssignmentRevision, evP.CancellationIntentID = &assignID, &rev1, &ci.CancellationIntentID
	ev, err := e.q.CreateRunCleanupEvidence(e.ctx, evP)
	requireRunOK(t, "CreateRunCleanupEvidence SEALED_AND_EMPTY", err, true)
	_, err = e.q.UpdateRunCancellationDisposition(e.ctx, UpdateRunCancellationDispositionParams{
		TenantID: taskAlphaTenant, RunID: r2.RunID, CancellationIntentID: ci.CancellationIntentID, Disposition: cancelDispositionConfirmedOwner,
	})
	requireRunOK(t, "confirm owner cleanup", err, true)
	_, err = e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{TenantID: taskAlphaTenant, RunID: r2.RunID, State: runStateCancelled})
	requireRunOK(t, "CompleteTaskRunTerminal CANCELLED", err, true)
	stCanc, dispConf := runStateCancelled, cancelDispositionConfirmedOwner
	_, err = e.q.CreateRuntimeAuthorityReceipt(e.ctx, CreateRuntimeAuthorityReceiptParams{
		TenantID: taskAlphaTenant, ReceiptID: "rcpt-clean-ok-a2", NamespaceKind: 2,
		ReconciliationAssignmentID: &assignID, DeviceID: r2.ExecutionDeviceID,
		RuntimeID: r2.TargetRuntimeID, RuntimeGeneration: 1, TaskID: r2.TaskID, RunID: r2.RunID,
		OwnerGeneration: 1, WorkerIncarnationID: &wrkID, RpcMethod: rpcReportCleanup,
		OperationID: "op-clean-ok-a2", RequestCommitment: bytes.Repeat([]byte{0x52}, 32),
		CleanupEvidenceID: &ev.EvidenceID, CommittedTerminalState: &stCanc,
		CancellationIntentID: &ci.CancellationIntentID, CancellationDisposition: &dispConf, ResultControlRevision: 4,
	})
	requireRunOK(t, "CreateRuntimeAuthorityReceipt CANCELLED", err, true)
	gotClean, err := e.q.GetCleanupAuthorityReceipt(e.ctx, GetCleanupAuthorityReceiptParams{
		TenantID: taskAlphaTenant, ReconciliationAssignmentID: assignID, DeviceID: r2.ExecutionDeviceID,
		RuntimeID: r2.TargetRuntimeID, RuntimeGeneration: 1, RunID: r2.RunID, OwnerGeneration: 1,
		WorkerIncarnationID: wrkID, RpcMethod: rpcReportCleanup, OperationID: "op-clean-ok-a2",
	})
	requireRunOK(t, "GetCleanupAuthorityReceipt", err, *gotClean.CommittedTerminalState == runStateCancelled)
}

func assertReservationReleaseStreamRetireAndRollback(t *testing.T, e runtimeReconciliationTestEnv) {
	t.Helper()
	rb := e.betaRun
	_, err := e.q.UpdateRunCancellationDisposition(e.ctx, UpdateRunCancellationDispositionParams{
		TenantID: taskBetaTenant, RunID: rb.RunID, CancellationIntentID: "ci-rc-b1", Disposition: cancelDispositionConfirmedOwner,
	})
	requireRunOK(t, "confirm beta cancel", err, true)
	termB, err := e.q.CompleteTaskRunTerminal(e.ctx, CompleteTaskRunTerminalParams{TenantID: taskBetaTenant, RunID: rb.RunID, State: runStateCancelled})
	requireRunOK(t, "complete beta CANCELLED", err, true)
	_, err = e.q.OpenRuntimeControlStreamEpoch(e.ctx, OpenRuntimeControlStreamEpochParams{
		TenantID: taskBetaTenant, RuntimeID: rb.TargetRuntimeID, RuntimeGeneration: 1, DeviceID: rb.ExecutionDeviceID,
	})
	requireRunOK(t, "open beta stream epoch", err, true)
	stCanc, dispConf, ciBeta := runStateCancelled, cancelDispositionConfirmedOwner, "ci-rc-b1"
	pTerm := baseEnvelopeParams(termB, 1, "deliv-b-term", controlKindTerminal)
	pTerm.TerminalState, pTerm.TerminalCancellationIntentID, pTerm.TerminalCancellationDisposition, pTerm.TerminalFinishedAt = &stCanc, &ciBeta, &dispConf, termB.FinishedAt
	_, err = e.q.AppendRuntimeControlEnvelope(e.ctx, pTerm)
	requireRunOK(t, "append beta RUN_TERMINAL", err, true)
	_, err = e.q.CreateRuntimeControlAckReceipt(e.ctx, CreateRuntimeControlAckReceiptParams{
		TenantID: taskBetaTenant, AckReceiptID: "ack-b-1", OperatorActorID: taskOwnerActor,
		DeviceID: rb.ExecutionDeviceID, RuntimeID: rb.TargetRuntimeID, RuntimeGeneration: 1,
		OperationID: "op-ack-b1", ConnectionEpoch: 1, AcknowledgedDeliveryID: "deliv-b-term",
		AcknowledgedSequence: 1, HandlingOutcome: 1, RequestCommitment: bytes.Repeat([]byte{0x71}, 32),
	})
	requireRunOK(t, "ack beta RUN_TERMINAL", err, true)
	relB := ReleaseRuntimeControlRunReservationParams{TenantID: taskBetaTenant, RuntimeID: rb.TargetRuntimeID, RuntimeGeneration: 1, RunID: rb.RunID}
	if _, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, relB); err == nil {
		t.Fatal("expected admitted Run reservation release without verified cleanup evidence to fail")
	}
	_, err = e.q.CreateRunCleanupEvidence(e.ctx, cleanupEvidenceParams(rb, "ev-b-synth", "wrk-rc-b-1", profileSyntheticNoWorker, verdictSyntheticNoWorker))
	requireRunOK(t, "record beta synthetic cleanup evidence", err, true)
	_, err = e.q.ReleaseRuntimeControlRunReservation(e.ctx, relB)
	requireRunOK(t, "release beta reservation after verified cleanup", err, true)
	if _, err := e.q.UpdateRuntimeControlStreamState(e.ctx, UpdateRuntimeControlStreamStateParams{
		TenantID: taskBetaTenant, RuntimeID: rb.TargetRuntimeID, RuntimeGeneration: 1, State: streamStateRetired,
	}); err == nil {
		t.Fatal("expected stream retirement with ACTIVE reconciliation assignment to fail")
	}
	_, err = e.q.RevokeRuntimeReconciliationAssignment(e.ctx, RevokeRuntimeReconciliationAssignmentParams{TenantID: taskBetaTenant, AssignmentID: "ra-a-1"})
	requireRunOK(t, "revoke beta reconciliation assignment", err, true)
	_, err = e.q.UpdateRuntimeControlStreamState(e.ctx, UpdateRuntimeControlStreamStateParams{
		TenantID: taskBetaTenant, RuntimeID: rb.TargetRuntimeID, RuntimeGeneration: 1, State: streamStateRetired,
	})
	requireRunOK(t, "retire beta stream after assignment revoked", err, true)
	if _, err := e.q.RotateRuntimeReconciliationAssignment(e.ctx, RotateRuntimeReconciliationAssignmentParams{
		TenantID: taskBetaTenant, AssignmentID: "ra-a-1", ExpectedAssignmentRevision: 1,
		CredentialID: "rcred-b-ret", TokenDigest: bytes.Repeat([]byte{0xb9}, 32),
		IssuedAt: termB.FinishedAt, ExpiresAt: pgtype.Timestamptz{Time: termB.FinishedAt.Time.Add(5 * time.Minute), Valid: true},
	}); err == nil {
		t.Fatal("expected rotation on RETIRED stream generation to fail")
	}
	assertRolledBackCleanupEvidenceLeavesNoRow(t, e)
}

func assertRolledBackCleanupEvidenceLeavesNoRow(t *testing.T, e runtimeReconciliationTestEnv) {
	t.Helper()
	if _, err := e.q.GetRuntimeAuthorityReceiptByID(e.ctx, GetRuntimeAuthorityReceiptByIDParams{
		TenantID: taskBetaTenant, ReceiptID: "rcpt-clean-ok-a2",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected cross-tenant authority receipt lookup to return ErrNoRows")
	}
	tx, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin rollback tx", err, true)
	_, err = e.q.WithTx(tx).CreateRunCleanupEvidence(e.ctx, cleanupEvidenceParams(e.alphaRuns[0], "ev-rb-a1", "wrk-rc-a-1", profileNativeContainment, verdictSealedAndEmpty))
	requireRunOK(t, "insert cleanup evidence in tx", err, true)
	requireRunOK(t, "rollback tx", tx.Rollback(e.ctx), true)
	if _, err := e.q.GetRunCleanupEvidence(e.ctx, GetRunCleanupEvidenceParams{
		TenantID: taskAlphaTenant, EvidenceID: "ev-rb-a1",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("rolled-back RunCleanupEvidence persisted")
	}
}
