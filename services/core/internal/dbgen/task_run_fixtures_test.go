package dbgen

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	runAlphaTask1 = "task-run-alpha-1-synthetic"
	runAlphaTask2 = "task-run-alpha-2-synthetic"
	runBetaTask1  = "task-run-beta-1-synthetic"
	runAlphaCM1   = "cm-run-alpha-1-synthetic"
	runAlphaCM2   = "cm-run-alpha-2-synthetic"
	runBetaCM1    = "cm-run-beta-1-synthetic"
)

type taskRunTestEnv struct {
	taskTestEnv
}

func (e taskRunTestEnv) seedRunParentFixtures(t *testing.T) {
	t.Helper()
	e.seedFixtures(t)
	e.createSealedTask(t, devTaskParams(taskAlphaTenant, runAlphaTask1, "thr-run-a1"), baseParticipants(taskAlphaTenant, runAlphaTask1))
	e.createSealedTask(t, devTaskParams(taskAlphaTenant, runAlphaTask2, "thr-run-a2"), baseParticipants(taskAlphaTenant, runAlphaTask2))
	e.createSealedTask(t, encryptedTaskParams(taskBetaTenant, runBetaTask1, "thr-run-b1"), baseParticipants(taskBetaTenant, runBetaTask1))

	for _, cm := range []CreateTaskContextManifestParams{
		{TenantID: taskAlphaTenant, ContextManifestID: runAlphaCM1, ManifestVersion: 1, TaskID: runAlphaTask1, TriggerEventID: "ev-a1", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1"},
		{TenantID: taskAlphaTenant, ContextManifestID: runAlphaCM2, ManifestVersion: 1, TaskID: runAlphaTask2, TriggerEventID: "ev-a1", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1"},
		{TenantID: taskBetaTenant, ContextManifestID: runBetaCM1, ManifestVersion: 1, TaskID: runBetaTask1, TriggerEventID: "ev-b1", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1"},
	} {
		mustTaskFixture(t, "run-manifest", func() error {
			_, err := e.q.CreateTaskContextManifest(e.ctx, cm)
			return err
		})
	}
}

func alphaRunParams(taskID, manifestID, runID string, attempt int32) CreateTaskRunParams {
	return CreateTaskRunParams{
		TenantID:                taskAlphaTenant,
		RunID:                   runID,
		TaskID:                  taskID,
		Attempt:                 attempt,
		AgentActorID:            taskAgentActor,
		TargetRuntimeID:         "rt-syn",
		TargetRuntimeGeneration: 1,
		ExecutionDeviceID:       "dev-alpha-1",
		RunFence:                int64(attempt) * 10,
		ContextManifestID:       manifestID,
		ContextManifestVersion:  1,
		PinnedRouteID:           "route-syn-1",
		PinnedRouteRevision:     1,
		PolicyVersion:           "pol-v1",
	}
}

func betaRunParams(runID string, attempt int32) CreateTaskRunParams {
	return CreateTaskRunParams{
		TenantID:                taskBetaTenant,
		RunID:                   runID,
		TaskID:                  runBetaTask1,
		Attempt:                 attempt,
		AgentActorID:            taskAgentActor,
		TargetRuntimeID:         "rt-b1",
		TargetRuntimeGeneration: 1,
		ExecutionDeviceID:       "dev-beta-1",
		RunFence:                int64(attempt),
		ContextManifestID:       runBetaCM1,
		ContextManifestVersion:  1,
		PinnedRouteID:           "route-beta-1",
		PinnedRouteRevision:     1,
		PolicyVersion:           "pol-v1",
	}
}

func (e taskRunTestEnv) createQueuedRun(t *testing.T, params CreateTaskRunParams) DomainTaskRun {
	t.Helper()
	run, err := e.q.CreateTaskRun(e.ctx, params)
	if err != nil {
		t.Fatalf("CreateTaskRun %s failed: %v", params.RunID, err)
	}
	if run.State != 1 || run.EverAdmitted || run.ControlRevision != 1 || run.LastEventSequence != 0 {
		t.Fatalf("unexpected initial CreateTaskRun row: %+v", run)
	}
	return run
}

func (e taskRunTestEnv) admitAndIssueLease(t *testing.T, run DomainTaskRun, leaseID string) (DomainTaskRun, DomainRunExecutionLease) {
	t.Helper()
	grantID := "grant-" + run.RunID
	admitted, err := e.q.AdmitTaskRun(e.ctx, AdmitTaskRunParams{
		CapabilityGrantID:       &grantID,
		TenantID:                run.TenantID,
		RunID:                   run.RunID,
		ExpectedOwnerGeneration: run.OwnerGeneration,
		ExpectedRunFence:        run.RunFence,
		ExpectedControlRevision: run.ControlRevision,
	})
	if err != nil || !admitted.EverAdmitted || admitted.State != 2 || !admitted.AdmittedAt.Valid || !admitted.StartedAt.Valid {
		t.Fatalf("AdmitTaskRun %s failed: %v (%+v)", run.RunID, err, admitted)
	}
	lease, err := e.q.CreateRunExecutionLease(e.ctx, CreateRunExecutionLeaseParams{
		TenantID:          admitted.TenantID,
		LeaseID:           leaseID,
		RunID:             admitted.RunID,
		RuntimeID:         admitted.TargetRuntimeID,
		RuntimeGeneration: admitted.TargetRuntimeGeneration,
		DeviceID:          admitted.ExecutionDeviceID,
		AgentActorID:      admitted.AgentActorID,
		OwnerGeneration:   admitted.OwnerGeneration,
		RunFence:          admitted.RunFence,
		ExpiresAt:         pgtype.Timestamptz{Time: time.Now().UTC().Add(10 * time.Minute), Valid: true},
	})
	if err != nil || lease.State != 1 {
		t.Fatalf("CreateRunExecutionLease %s failed: %v", leaseID, err)
	}
	return admitted, lease
}

func invalidRunCreationCases() []CreateTaskRunParams {
	wrongRuntime := alphaRunParams(runAlphaTask2, runAlphaCM2, "run-bad-rt", 1)
	wrongRuntime.TargetRuntimeID = "rt-other"
	wrongAgent := alphaRunParams(runAlphaTask2, runAlphaCM2, "run-bad-agent", 1)
	wrongAgent.AgentActorID = taskAgent2Actor
	wrongTaskManifest := alphaRunParams(runAlphaTask2, runAlphaCM1, "run-bad-cm", 1)
	crossTenantManifest := alphaRunParams(runAlphaTask2, runBetaCM1, "run-xtenant-cm", 1)
	attemptGap := alphaRunParams(runAlphaTask2, runAlphaCM2, "run-gap-attempt", 2)
	return []CreateTaskRunParams{wrongRuntime, wrongAgent, wrongTaskManifest, crossTenantManifest, attemptGap}
}

func requireRunOK(t *testing.T, label string, err error, ok bool) {
	t.Helper()
	if err != nil || !ok {
		t.Fatalf("%s failed: err=%v ok=%v", label, err, ok)
	}
}
