package dbgen

import (
	"fmt"
	"testing"
)

func assertRedispatchRequiresExpiredPredecessor(t *testing.T, base taskRunTestEnv, run DomainTaskRun) {
	t.Helper()
	_, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(run, "disp-r4-1", 1))
	requireRunOK(t, "CreateRuntimeRunDispatch r4", err, true)
	_, err = base.q.ResolveRuntimeRunDispatch(base.ctx, ResolveRuntimeRunDispatchParams{
		TenantID: run.TenantID, RunID: run.RunID, DispatchID: "disp-r4-1", State: dispatchStateInvalidated,
	})
	requireRunOK(t, "invalidate disp-r4-1", err, true)
	if _, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(run, "disp-r4-2", 2)); err == nil {
		t.Fatal("expected redispatch after INVALIDATED dispatch to fail")
	}
}

func assertEightDispatchesAndNeverAdmittedCancel(t *testing.T, base taskRunTestEnv, run DomainTaskRun, seq int64) int64 {
	t.Helper()
	var last DomainRuntimeRunDispatch
	for n := int32(1); n <= 8; n++ {
		d, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(run, fmt.Sprintf("disp-r1-%d", n), n))
		requireRunOK(t, "CreateRuntimeRunDispatch", err, d.DispatchNumber == n)
		last = d
		if n == 1 {
			if _, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(run, "disp-r1-dup", 2)); err == nil {
				t.Fatal("expected second active ISSUED dispatch to fail")
			}
		}
		if n < 8 {
			_, err = base.q.ResolveRuntimeRunDispatch(base.ctx, ResolveRuntimeRunDispatchParams{
				TenantID: run.TenantID, RunID: run.RunID, DispatchID: d.DispatchID, State: dispatchStateExpired,
			})
			requireRunOK(t, "ResolveRuntimeRunDispatch EXPIRED", err, true)
		}
	}
	if _, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(run, "disp-r1-9", 9)); err == nil {
		t.Fatal("expected 9th dispatch issuance on same Run to fail")
	}
	env1 := baseEnvelopeParams(run, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindDispatch)
	env1.DispatchID, env1.DispatchManifestID = &last.DispatchID, &last.ContextManifestID
	env1.DispatchManifestVersion, env1.DispatchExpiresAt = &last.ContextManifestVersion, last.ExpiresAt
	_, err := base.q.AppendRuntimeControlEnvelope(base.ctx, env1)
	requireRunOK(t, "Append DISPATCH_AVAILABLE", err, true)
	seq++

	ci, err := base.q.CreateRunCancellationIntent(base.ctx, CreateRunCancellationIntentParams{
		TenantID: run.TenantID, CancellationIntentID: "ci-r1-never", RunID: run.RunID,
		Cause: 1, Disposition: 3, RequestedByActorID: taskOwnerActor,
	})
	requireRunOK(t, "CreateRunCancellationIntent never-admitted", err, true)
	gotD, err := base.q.GetRuntimeRunDispatch(base.ctx, GetRuntimeRunDispatchParams{TenantID: run.TenantID, DispatchID: last.DispatchID})
	requireRunOK(t, "never-admitted cancel auto-invalidates ISSUED dispatch", err, gotD.State == dispatchStateInvalidated)
	rows, err := base.q.InvalidateIssuedRuntimeRunDispatches(base.ctx, InvalidateIssuedRuntimeRunDispatchesParams{TenantID: run.TenantID, RunID: run.RunID})
	requireRunOK(t, "InvalidateIssuedRuntimeRunDispatches idempotent", err, rows == 0)

	term, err := base.q.CompleteTaskRunTerminal(base.ctx, CompleteTaskRunTerminalParams{TenantID: run.TenantID, RunID: run.RunID, State: runStateCancelled})
	requireRunOK(t, "CompleteTaskRunTerminal CANCELLED", err, true)
	st, disp := runStateCancelled, int16(3)
	pTerm := baseEnvelopeParams(term, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindTerminal)
	pTerm.TerminalState, pTerm.TerminalCancellationIntentID = &st, &ci.CancellationIntentID
	pTerm.TerminalCancellationDisposition, pTerm.TerminalFinishedAt = &disp, term.FinishedAt
	_, err = base.q.AppendRuntimeControlEnvelope(base.ctx, pTerm)
	requireRunOK(t, "Append RUN_TERMINAL r1", err, true)
	return seq + 1
}

func assertSlotCeilingsAndStopReserveProtection(t *testing.T, base taskRunTestEnv, queued DomainTaskRun, seq int64) int64 {
	t.Helper()
	d, err := base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(queued, "disp-r2-1", 1))
	requireRunOK(t, "CreateRuntimeRunDispatch r2", err, true)
	workerID := "worker-r2"
	_, err = base.q.ResolveRuntimeRunDispatch(base.ctx, ResolveRuntimeRunDispatchParams{
		TenantID: queued.TenantID, RunID: queued.RunID, DispatchID: d.DispatchID, State: dispatchStateAdmitted, AdmittedWorkerIncarnationID: &workerID,
	})
	requireRunOK(t, "ResolveRuntimeRunDispatch ADMITTED", err, true)
	run, _ := base.admitAndIssueLease(t, queued, "lease-cs-r2")
	apEnv := runApprovalTestEnv{taskRunTestEnv: base}
	rev1, lastAp := int64(1), GetRunApprovalRow{}
	for i := 1; i <= 16; i++ {
		ap := apEnv.createSealedApproval(t, devApprovalParams(run, fmt.Sprintf("ap-r2-%d", i), fmt.Sprintf("act-r2-%d", i), byte(i)), []string{"h-extra-01"})
		_, err = base.q.AppendRuntimeControlEnvelope(base.ctx, approvalEnvelopeParams(run, ap, seq, approvalStatePending, nil))
		requireRunOK(t, "Append PENDING action", err, true)
		seq++
		_, err = base.q.ExpirePendingRunApproval(base.ctx, ExpirePendingRunApprovalParams{TenantID: run.TenantID, ApprovalID: ap.ApprovalID})
		requireRunOK(t, "ExpirePendingRunApproval", err, true)
		_, err = base.q.AppendRuntimeControlEnvelope(base.ctx, approvalEnvelopeParams(run, ap, seq, approvalStateExpired, &rev1))
		requireRunOK(t, "Append EXPIRED action uses general slot", err, true)
		seq++
		lastAp = ap
	}
	res, err := base.q.GetRuntimeControlRunReservation(base.ctx, GetRuntimeControlRunReservationParams{TenantID: run.TenantID, RunID: run.RunID})
	requireRunOK(t, "16 expired actions use 0 stop slots", err, res.PreparedActions == 16 && res.GeneralSlotsUsed == 32 && res.StopSlotsUsed == 0)
	return exhaustGeneralAndStopSlots(t, apEnv, run, lastAp, seq)
}

func exhaustGeneralAndStopSlots(t *testing.T, apEnv runApprovalTestEnv, run DomainTaskRun, expAp GetRunApprovalRow, seq int64) int64 {
	t.Helper()
	ap17 := apEnv.createSealedApproval(t, devApprovalParams(run, "ap-r2-17", "act-r2-17", 0x55), []string{"h-extra-01"})
	if _, err := apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, approvalEnvelopeParams(run, ap17, seq, approvalStatePending, nil)); err == nil {
		t.Fatal("expected 17th prepared-action PENDING hint to fail")
	}
	rev1, grantID := int64(1), "cg-r2-17"
	_, err := apEnv.q.DecideRunApproval(apEnv.ctx, DecideRunApprovalParams{
		TenantID: run.TenantID, ApprovalID: ap17.ApprovalID, State: approvalStateApproved,
		DecidedByActorID: "h-extra-01", IssuedCapabilityGrantID: &grantID, ExpectedActionID: ap17.ActionID, ExpectedActionVersion: 1,
	})
	requireRunOK(t, "DecideRunApproval 17", err, true)
	for i := 0; i < 80; i++ {
		_, err = apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, approvalEnvelopeParams(run, ap17, seq, approvalStateApproved, &rev1))
		requireRunOK(t, "fill general slot budget to 112", err, true)
		seq++
	}
	if _, err := apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, approvalEnvelopeParams(run, ap17, seq, approvalStateApproved, &rev1)); err == nil {
		t.Fatal("expected 113th general hint to fail before stop reserve")
	}
	invReason, invSubj, invPol := int16(3), ap17.ApprovalID, "pol-v1"
	pInv := baseEnvelopeParams(run, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindInvalidated)
	pInv.InvalidationReason, pInv.InvalidationSubjectID, pInv.InvalidationPolicyVersion = &invReason, &invSubj, &invPol
	_, err = apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, pInv)
	requireRunOK(t, "AUTHORITY_INVALIDATED succeeds from stop reserve", err, true)
	seq++
	pInv.Sequence, pInv.DeliveryID = seq, "deliv-inv-dup"
	if _, err := apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, pInv); err == nil {
		t.Fatal("expected repeated AUTHORITY_INVALIDATED to fail")
	}
	for i := 0; i < 15; i++ {
		_, err = apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, approvalEnvelopeParams(run, expAp, seq, approvalStateExpired, &rev1))
		requireRunOK(t, "fill remaining 15 stop-reserve slots", err, true)
		seq++
	}
	if _, err := apEnv.q.AppendRuntimeControlEnvelope(apEnv.ctx, approvalEnvelopeParams(run, expAp, seq, approvalStateExpired, &rev1)); err == nil {
		t.Fatal("expected 17th stop-reserve hint (129th total) to fail")
	}
	return seq
}

func assertReleaseBlockersAndTerminalRun(t *testing.T, base taskRunTestEnv, queued DomainTaskRun, seq int64) int64 {
	t.Helper()
	run, _ := base.admitAndIssueLease(t, queued, "lease-cs-r3")
	apEnv := runApprovalTestEnv{taskRunTestEnv: base}
	pAp := devApprovalParams(run, "ap-r3-1", "act-r3-1", 0x77)
	ap := apEnv.createSealedApproval(t, pAp, []string{"h-extra-01"})
	grantID := "cg-r3-1"
	_, err := base.q.DecideRunApproval(base.ctx, DecideRunApprovalParams{
		TenantID: run.TenantID, ApprovalID: ap.ApprovalID, State: approvalStateApproved,
		DecidedByActorID: "h-extra-01", IssuedCapabilityGrantID: &grantID, ExpectedActionID: ap.ActionID, ExpectedActionVersion: 1,
	})
	requireRunOK(t, "approve r3", err, true)
	_, err = base.q.ConsumeRunApprovalOnce(base.ctx, ConsumeRunApprovalOnceParams{
		TenantID: run.TenantID, ApprovalID: ap.ApprovalID, RunID: run.RunID,
		ConsumptionID: "cons-r3-1", ExpectedDecisionRevision: 1, ExpectedActionCommitment: pAp.ActionCommitment,
	})
	requireRunOK(t, "consume r3 action", err, true)
	ci, err := base.q.CreateRunCancellationIntent(base.ctx, CreateRunCancellationIntentParams{
		TenantID: run.TenantID, CancellationIntentID: "ci-r3", RunID: run.RunID, Cause: 1, Disposition: 1, RequestedByActorID: taskOwnerActor,
	})
	requireRunOK(t, "create pending cancel r3", err, true)
	cause := ci.Cause
	pCancel := baseEnvelopeParams(run, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindCancel)
	pCancel.CancellationIntentID, pCancel.IntentVersion, pCancel.CancelCause, pCancel.CancelRequestedAt = &ci.CancellationIntentID, &ci.IntentVersion, &cause, ci.RequestedAt
	_, err = base.q.AppendRuntimeControlEnvelope(base.ctx, pCancel)
	requireRunOK(t, "append CANCEL_REQUESTED r3", err, true)
	seq++
	reason := "cleanup_failed"
	term, err := base.q.CompleteTaskRunTerminal(base.ctx, CompleteTaskRunTerminalParams{TenantID: run.TenantID, RunID: run.RunID, State: runStateFailed, FailureReason: &reason})
	requireRunOK(t, "fail r3", err, true)
	sb, err := base.q.CreateRunSafetyBarrier(base.ctx, CreateRunSafetyBarrierParams{
		TenantID: run.TenantID, SafetyBarrierID: "sb-r3", TaskID: run.TaskID, RunID: run.RunID, OwnerGeneration: 1, Reason: 1, TriggeringEvidenceID: "evid-r3",
	})
	requireRunOK(t, "create safety barrier r3", err, true)
	st := runStateFailed
	pTerm := baseEnvelopeParams(term, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindTerminal)
	pTerm.TerminalState, pTerm.TerminalFailureReason, pTerm.TerminalSafetyBarrierID, pTerm.TerminalFinishedAt = &st, &reason, &sb.SafetyBarrierID, term.FinishedAt
	_, err = base.q.AppendRuntimeControlEnvelope(base.ctx, pTerm)
	requireRunOK(t, "append RUN_TERMINAL r3", err, true)
	invReason, invSubj, invPol := int16(5), "lease-cs-r3", "pol-v1"
	pAfter := baseEnvelopeParams(term, seq+1, "deliv-after-term", controlKindInvalidated)
	pAfter.InvalidationReason, pAfter.InvalidationSubjectID, pAfter.InvalidationPolicyVersion = &invReason, &invSubj, &invPol
	if _, err := base.q.AppendRuntimeControlEnvelope(base.ctx, pAfter); err == nil {
		t.Fatal("expected ControlEnvelope append after RUN_TERMINAL to fail")
	}
	return seq
}
