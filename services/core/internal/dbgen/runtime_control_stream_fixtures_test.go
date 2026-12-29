package dbgen

import (
	"bytes"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

const (
	streamModeControlV1      int16 = 1
	streamModeLegacyDispatch int16 = 2
	streamStateRevoked       int16 = 2
	streamStateRetired       int16 = 3

	dispatchStateIssued      int16 = 1
	dispatchStateAdmitted    int16 = 2
	dispatchStateExpired     int16 = 3
	dispatchStateInvalidated int16 = 4

	controlKindDispatch    int16 = 1
	controlKindApproval    int16 = 2
	controlKindInvalidated int16 = 3
	controlKindCancel      int16 = 4
	controlKindTerminal    int16 = 5

	approvalStatePending  int16 = 1
	approvalStateApproved int16 = 2
	approvalStateExpired  int16 = 4
	approvalStateRevoked  int16 = 5

	runStateFailed    int16 = 6
	runStateCancelled int16 = 7
)

type runtimeControlStreamTestEnv struct {
	taskRunTestEnv
	alphaRuns [9]DomainTaskRun
	betaRun1  DomainTaskRun
}

func seedRuntimeControlStreamFixtures(t *testing.T, base taskRunTestEnv) runtimeControlStreamTestEnv {
	t.Helper()
	base.seedFixtures(t)
	env := runtimeControlStreamTestEnv{taskRunTestEnv: base}
	for i := 0; i < 9; i++ {
		taskID, cmID, runID := fmt.Sprintf("task-cs-a-%d", i+1), fmt.Sprintf("cm-cs-a-%d", i+1), fmt.Sprintf("run-cs-a-%d", i+1)
		parts := append(baseParticipants(taskAlphaTenant, taskID), AddTaskParticipantParams{
			TenantID: taskAlphaTenant, TaskID: taskID, ActorType: 1, ActorID: "h-extra-01", Role: 4,
		})
		base.createSealedTask(t, devTaskParams(taskAlphaTenant, taskID, fmt.Sprintf("thr-cs-a-%d", i+1)), parts)
		mustTaskFixture(t, cmID, func() error {
			_, err := base.q.CreateTaskContextManifest(base.ctx, CreateTaskContextManifestParams{
				TenantID: taskAlphaTenant, ContextManifestID: cmID, ManifestVersion: 1,
				TaskID: taskID, TriggerEventID: "ev-a1", CreatedByActorType: 1,
				CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1",
			})
			return err
		})
		env.alphaRuns[i] = base.createQueuedRun(t, alphaRunParams(taskID, cmID, runID, 1))
	}
	base.createSealedTask(t, encryptedTaskParams(taskBetaTenant, runBetaTask1, "thr-cs-b-1"), baseParticipants(taskBetaTenant, runBetaTask1))
	mustTaskFixture(t, runBetaCM1, func() error {
		_, err := base.q.CreateTaskContextManifest(base.ctx, CreateTaskContextManifestParams{
			TenantID: taskBetaTenant, ContextManifestID: runBetaCM1, ManifestVersion: 1,
			TaskID: runBetaTask1, TriggerEventID: "ev-b1", CreatedByActorType: 1,
			CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v1",
		})
		return err
	})
	env.betaRun1 = base.createQueuedRun(t, betaRunParams("run-cs-b-1", 1))
	return env
}

func baseEnvelopeParams(run DomainTaskRun, seq int64, deliveryID string, kind int16) AppendRuntimeControlEnvelopeParams {
	return AppendRuntimeControlEnvelopeParams{
		TenantID: run.TenantID, RuntimeID: run.TargetRuntimeID, RuntimeGeneration: run.TargetRuntimeGeneration,
		Sequence: seq, DeliveryID: deliveryID, TaskID: run.TaskID, RunID: run.RunID,
		AgentActorID: run.AgentActorID, DeviceID: run.ExecutionDeviceID,
		OwnerGeneration: run.OwnerGeneration, RunFence: run.RunFence,
		ControlRevision: run.ControlRevision, Kind: kind, EncodedSizeBytes: 256,
	}
}

func approvalEnvelopeParams(run DomainTaskRun, ap GetRunApprovalRow, seq int64, state int16, rev *int64) AppendRuntimeControlEnvelopeParams {
	apID, actID, actVer := ap.ApprovalID, ap.ActionID, ap.ActionVersion
	p := baseEnvelopeParams(run, seq, fmt.Sprintf("deliv-a-%d", seq), controlKindApproval)
	p.ApprovalID, p.ApprovalState, p.ActionID = &apID, &state, &actID
	p.ActionVersion, p.DecisionRevision, p.ApprovalExpiresAt = &actVer, rev, ap.ExpiresAt
	return p
}

func dispatchParamsForRun(run DomainTaskRun, dispatchID string, number int32) CreateRuntimeRunDispatchParams {
	return CreateRuntimeRunDispatchParams{
		TenantID: run.TenantID, DispatchID: dispatchID, TaskID: run.TaskID, RunID: run.RunID,
		RuntimeID: run.TargetRuntimeID, RuntimeGeneration: run.TargetRuntimeGeneration,
		DeviceID: run.ExecutionDeviceID, DispatchNumber: number,
		OwnerGeneration: run.OwnerGeneration, RunFence: run.RunFence, ControlRevision: run.ControlRevision,
		ContextManifestID: run.ContextManifestID, ContextManifestVersion: run.ContextManifestVersion,
		ExpiresAt: pgtype.Timestamptz{Time: time.Now().UTC().Add(5 * time.Minute), Valid: true},
	}
}

func ackParamsForAlpha(seq, epoch int64, opID, deliveryID string) CreateRuntimeControlAckReceiptParams {
	return CreateRuntimeControlAckReceiptParams{
		TenantID: taskAlphaTenant, AckReceiptID: "ack-" + opID, OperatorActorID: taskOwnerActor,
		DeviceID: "dev-alpha-1", RuntimeID: "rt-syn", RuntimeGeneration: 1,
		OperationID: opID, ConnectionEpoch: epoch, AcknowledgedDeliveryID: deliveryID,
		AcknowledgedSequence: seq, HandlingOutcome: 1,
		RequestCommitment: bytes.Repeat([]byte{byte(0x20 + (seq % 200))}, 32),
	}
}

func reservationParamsForRun(run DomainTaskRun, reservationID string) CreateRuntimeControlRunReservationParams {
	return CreateRuntimeControlRunReservationParams{
		TenantID: run.TenantID, ReservationID: reservationID, TaskID: run.TaskID, RunID: run.RunID,
		RuntimeID: run.TargetRuntimeID, RuntimeGeneration: run.TargetRuntimeGeneration, DeviceID: run.ExecutionDeviceID,
	}
}
