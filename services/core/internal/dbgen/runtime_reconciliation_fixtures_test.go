package dbgen

import (
	"bytes"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	rpcAdmitRun      = "threadline.runtime.v1.RuntimeGatewayService/AdmitRun"
	rpcAdmitAction   = "threadline.runtime.v1.RuntimeGatewayService/AdmitAction"
	rpcReportCleanup = "threadline.runtime.v1.RuntimeGatewayService/ReportCleanup"

	profileNativeContainment = "tl-containment-v1"
	profileSyntheticNoWorker = "tl-slice-a-synthetic-no-worker"
	reconServiceVerifierID   = "s-recon-01"

	verdictSealedAndEmpty           int16 = 1
	verdictSyntheticNoWorker        int16 = 2
	verdictCleanupFailed            int16 = 3
	runStateCompleted               int16 = 5
	cancelDispositionConfirmedOwner int16 = 2
	cancelDispositionSuperseded     int16 = 4
	barrierStateActive              int16 = 1
	barrierStateCleared             int16 = 2
)

type runtimeReconciliationTestEnv struct {
	taskRunTestEnv
	alphaRuns [2]DomainTaskRun
	betaRun   DomainTaskRun
}

type reconRunSeedSpec struct {
	taskParams CreateTaskParams
	parts      []AddTaskParticipantParams
	runParams  CreateTaskRunParams
	cmID       string
	triggerID  string
	resID      string
	dispID     string
	leaseID    string
	workerID   string
}

func seedRuntimeReconciliationFixtures(t *testing.T, base taskRunTestEnv) runtimeReconciliationTestEnv {
	t.Helper()
	base.seedFixtures(t)
	mustTaskFixture(t, reconServiceVerifierID, func() error {
		_, err := base.q.CreateMember(base.ctx, CreateMemberParams{
			TenantID: taskAlphaTenant, ActorType: 3, ActorID: reconServiceVerifierID,
			DisplayName: "Security Reconciliation Service", Role: 2, State: 2,
		})
		return err
	})
	for _, st := range []CreateRuntimeControlStreamParams{
		{TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, OperatorActorID: taskOwnerActor, DeviceID: "dev-alpha-1", CredentialID: "cred-rc-a1", CredentialVersion: 1},
		{TenantID: taskBetaTenant, RuntimeID: "rt-b1", RuntimeGeneration: 1, OperatorActorID: taskOwnerActor, DeviceID: "dev-beta-1", CredentialID: "cred-rc-b1", CredentialVersion: 1},
	} {
		mustTaskFixture(t, st.CredentialID, func() error { _, err := base.q.CreateRuntimeControlStream(base.ctx, st); return err })
	}
	env := runtimeReconciliationTestEnv{taskRunTestEnv: base}
	for i := 0; i < 2; i++ {
		idx := i + 1
		taskID, cmID, runID := fmt.Sprintf("task-rc-a-%d", idx), fmt.Sprintf("cm-rc-a-%d", idx), fmt.Sprintf("run-rc-a-%d", idx)
		parts := append(baseParticipants(taskAlphaTenant, taskID), AddTaskParticipantParams{
			TenantID: taskAlphaTenant, TaskID: taskID, ActorType: 1, ActorID: "h-extra-01", Role: 4,
		})
		env.alphaRuns[i] = seedAdmittedReconciliationRun(t, base, reconRunSeedSpec{
			taskParams: devTaskParams(taskAlphaTenant, taskID, fmt.Sprintf("thr-rc-a-%d", idx)),
			parts:      parts, runParams: alphaRunParams(taskID, cmID, runID, 1),
			cmID: cmID, triggerID: "ev-a1", resID: fmt.Sprintf("res-rc-a-%d", idx),
			dispID: fmt.Sprintf("disp-rc-a-%d", idx), leaseID: fmt.Sprintf("lease-rc-a-%d", idx), workerID: fmt.Sprintf("wrk-rc-a-%d", idx),
		})
	}
	env.betaRun = seedAdmittedReconciliationRun(t, base, reconRunSeedSpec{
		taskParams: encryptedTaskParams(taskBetaTenant, runBetaTask1, "thr-rc-b-1"),
		parts:      baseParticipants(taskBetaTenant, runBetaTask1), runParams: betaRunParams("run-rc-b-1", 1),
		cmID: runBetaCM1, triggerID: "ev-b1", resID: "res-rc-b-1", dispID: "disp-rc-b-1", leaseID: "lease-rc-b-1", workerID: "wrk-rc-b-1",
	})
	return env
}

func seedAdmittedReconciliationRun(t *testing.T, base taskRunTestEnv, s reconRunSeedSpec) DomainTaskRun {
	t.Helper()
	base.createSealedTask(t, s.taskParams, s.parts)
	mustTaskFixture(t, s.cmID, func() error {
		_, err := base.q.CreateTaskContextManifest(base.ctx, CreateTaskContextManifestParams{
			TenantID: s.taskParams.TenantID, ContextManifestID: s.cmID, ManifestVersion: 1,
			TaskID: s.taskParams.TaskID, TriggerEventID: s.triggerID, CreatedByActorType: 1,
			CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1",
		})
		return err
	})
	qRun := base.createQueuedRun(t, s.runParams)
	_, err := base.q.CreateRuntimeControlRunReservation(base.ctx, reservationParamsForRun(qRun, s.resID))
	requireRunOK(t, "CreateRuntimeControlRunReservation", err, true)
	_, err = base.q.CreateRuntimeRunDispatch(base.ctx, dispatchParamsForRun(qRun, s.dispID, 1))
	requireRunOK(t, "CreateRuntimeRunDispatch", err, true)
	_, err = base.q.ResolveRuntimeRunDispatch(base.ctx, ResolveRuntimeRunDispatchParams{
		TenantID: qRun.TenantID, RunID: qRun.RunID, DispatchID: s.dispID, State: dispatchStateAdmitted, AdmittedWorkerIncarnationID: &s.workerID,
	})
	requireRunOK(t, "ResolveRuntimeRunDispatch", err, true)
	admitted, _ := base.admitAndIssueLease(t, qRun, s.leaseID)
	return admitted
}

func reconAssignmentParams(run DomainTaskRun, id, workerID, credID string, digestByte byte) CreateRuntimeReconciliationAssignmentParams {
	now := time.Now().UTC().Truncate(time.Second)
	return CreateRuntimeReconciliationAssignmentParams{
		TenantID: run.TenantID, AssignmentID: id, TaskID: run.TaskID, RunID: run.RunID,
		OperatorActorID: taskOwnerActor, RuntimeID: run.TargetRuntimeID,
		RuntimeGeneration: run.TargetRuntimeGeneration, DeviceID: run.ExecutionDeviceID,
		OwnerGeneration: run.OwnerGeneration, RunFence: run.RunFence,
		WorkerIncarnationID: workerID, CredentialID: credID,
		TokenDigest: bytes.Repeat([]byte{digestByte}, 32),
		IssuedAt:    pgtype.Timestamptz{Time: now, Valid: true},
		ExpiresAt:   pgtype.Timestamptz{Time: now.Add(30 * time.Minute), Valid: true},
	}
}

func cleanupEvidenceParams(run DomainTaskRun, id, workerID, profile string, verdict int16) CreateRunCleanupEvidenceParams {
	return CreateRunCleanupEvidenceParams{
		TenantID: run.TenantID, EvidenceID: id, TaskID: run.TaskID, RunID: run.RunID,
		RuntimeID: run.TargetRuntimeID, RuntimeGeneration: run.TargetRuntimeGeneration,
		DeviceID: run.ExecutionDeviceID, OwnerGeneration: run.OwnerGeneration,
		RunFence: run.RunFence, WorkerIncarnationID: workerID,
		ContainmentProfileID: profile, EvidenceFormatVersion: 1, Verdict: verdict,
	}
}
