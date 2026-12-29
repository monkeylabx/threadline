package dbgen

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestRuntimeControlStreamPersistenceIntegration(t *testing.T) {
	if !safePostgresTestDatabaseName("threadline_runtime_control_stream_go_test_123_456", "runtime_control_stream") {
		t.Fatal("expected generated Runtime Control Stream test database name to pass deletion guard")
	}
	ctx, db := openPostgresIntegrationTest(t, "runtime_control_stream")
	applyPostgresTestMigrations(t, ctx, db,
		"000001_core_foundation.up.sql", "000002_organization.up.sql", "000003_member.up.sql",
		"000004_space.up.sql", "000005_channel_dm.up.sql", "000006_channel_membership.up.sql",
		"000011_channel_event.up.sql", "000013_task_parent.up.sql", "000014_task_run_barrier.up.sql",
		"000015_approval_and_receipts.up.sql", "000016_runtime_control_stream.up.sql",
	)
	base := taskRunTestEnv{taskTestEnv: taskTestEnv{ctx: ctx, db: db, q: New(db)}}
	env := seedRuntimeControlStreamFixtures(t, base)
	env.testStreamsCapacityAndRetirement(t)
	nextSeq := assertEightDispatchesAndNeverAdmittedCancel(t, base, env.alphaRuns[0], 1)
	nextSeq = assertSlotCeilingsAndStopReserveProtection(t, base, env.alphaRuns[1], nextSeq)
	headSeq := assertReleaseBlockersAndTerminalRun(t, base, env.alphaRuns[2], nextSeq)
	env.testAckFencingPurgeReleaseAndRollback(t, headSeq)
}

func (e runtimeControlStreamTestEnv) testStreamsCapacityAndRetirement(t *testing.T) {
	t.Helper()
	s1, err := e.q.CreateRuntimeControlStream(e.ctx, CreateRuntimeControlStreamParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1,
		OperatorActorID: taskOwnerActor, DeviceID: "dev-alpha-1", CredentialID: "cred-a1", CredentialVersion: 1,
	})
	requireRunOK(t, "CreateRuntimeControlStream alpha gen1", err, s1.RetainedFloorSequence == 1)
	_, err = e.q.CreateRuntimeControlStream(e.ctx, CreateRuntimeControlStreamParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 2,
		OperatorActorID: taskOwnerActor, DeviceID: "dev-alpha-1", CredentialID: "cred-a2", CredentialVersion: 2,
	})
	requireRunOK(t, "CreateRuntimeControlStream alpha gen2", err, true)
	leg, err := e.q.BindLegacyReceiveDispatchConsumer(e.ctx, BindLegacyReceiveDispatchConsumerParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 2, DeviceID: "dev-alpha-1",
	})
	requireRunOK(t, "BindLegacyReceiveDispatchConsumer", err, leg.ConsumerMode == streamModeLegacyDispatch)
	if _, err := e.q.OpenRuntimeControlStreamEpoch(e.ctx, OpenRuntimeControlStreamEpochParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 2, DeviceID: "dev-alpha-1",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected ReceiveDispatch generation to reject OpenRuntimeControlStreamEpoch")
	}
	if _, err := e.q.CreateRuntimeControlStream(e.ctx, CreateRuntimeControlStreamParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-xtenant", RuntimeGeneration: 1,
		OperatorActorID: "beta-only-human", DeviceID: "dev-alpha-1", CredentialID: "cred-x", CredentialVersion: 1,
	}); err == nil {
		t.Fatal("expected cross-tenant operator FK to fail")
	}
	for i := 0; i < 8; i++ {
		res, err := e.q.CreateRuntimeControlRunReservation(e.ctx, reservationParamsForRun(e.alphaRuns[i], fmt.Sprintf("res-a-%d", i+1)))
		requireRunOK(t, "CreateRuntimeControlRunReservation", err, res.ReservedSlots == 128)
	}
	if _, err := e.q.CreateRuntimeControlRunReservation(e.ctx, reservationParamsForRun(e.alphaRuns[8], "res-a-9-cap")); err == nil {
		t.Fatal("expected 9th concurrent Run reservation (1024-slot ceiling) to fail")
	}
	assertRedispatchRequiresExpiredPredecessor(t, e.taskRunTestEnv, e.alphaRuns[3])
	e.assertBetaStreamRetirement(t)
}

func (e runtimeControlStreamTestEnv) assertBetaStreamRetirement(t *testing.T) {
	t.Helper()
	_, err := e.q.CreateRuntimeControlStream(e.ctx, CreateRuntimeControlStreamParams{
		TenantID: taskBetaTenant, RuntimeID: "rt-b1", RuntimeGeneration: 1,
		OperatorActorID: taskOwnerActor, DeviceID: "dev-beta-1", CredentialID: "cred-b1",
		CredentialVersion: 1, ConsumerMode: streamModeControlV1,
	})
	requireRunOK(t, "CreateRuntimeControlStream beta", err, true)
	rev, err := e.q.UpdateRuntimeControlStreamState(e.ctx, UpdateRuntimeControlStreamStateParams{
		TenantID: taskBetaTenant, RuntimeID: "rt-b1", RuntimeGeneration: 1, State: streamStateRevoked,
	})
	requireRunOK(t, "UpdateRuntimeControlStreamState REVOKED", err, rev.RevokedAt.Valid)
	ret, err := e.q.UpdateRuntimeControlStreamState(e.ctx, UpdateRuntimeControlStreamStateParams{
		TenantID: taskBetaTenant, RuntimeID: "rt-b1", RuntimeGeneration: 1, State: streamStateRetired,
	})
	requireRunOK(t, "UpdateRuntimeControlStreamState RETIRED", err, ret.RetiredAt.Valid)
	if _, err := e.q.CreateRuntimeControlRunReservation(e.ctx, reservationParamsForRun(e.betaRun1, "res-b-ret")); err == nil {
		t.Fatal("expected RETIRED stream to reject new Run reservation")
	}
}

func (e runtimeControlStreamTestEnv) testAckFencingPurgeReleaseAndRollback(t *testing.T, headSeq int64) {
	t.Helper()
	opened, err := e.q.OpenRuntimeControlStreamEpoch(e.ctx, OpenRuntimeControlStreamEpochParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, DeviceID: "dev-alpha-1",
	})
	requireRunOK(t, "OpenRuntimeControlStreamEpoch", err, opened.ConnectionEpoch == 1 && opened.HeadSequence == headSeq)
	rot, err := e.q.RotateRuntimeControlStreamCredential(e.ctx, RotateRuntimeControlStreamCredentialParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, CredentialID: "cred-a1-v2", CredentialVersion: 2,
	})
	requireRunOK(t, "RotateRuntimeControlStreamCredential", err, rot.ConnectionEpoch == 2)
	_, err = e.q.LockRuntimeControlStreamForUpdate(e.ctx, LockRuntimeControlStreamForUpdateParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1,
	})
	requireRunOK(t, "LockRuntimeControlStreamForUpdate", err, true)
	if _, err := e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(1, 1, "op-fenced", "deliv-a-1")); err == nil {
		t.Fatal("expected fenced connection_epoch ACK to fail")
	}
	if _, err := e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(2, 2, "op-gap", "deliv-a-2")); err == nil {
		t.Fatal("expected predecessor-skipping ACK to fail")
	}
	if _, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, ReleaseRuntimeControlRunReservationParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, RunID: e.alphaRuns[0].RunID,
	}); err == nil {
		t.Fatal("expected reservation release before terminal checkpoint to fail")
	}
	for s := int64(1); s <= headSeq; s++ {
		_, err = e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(s, 2, fmt.Sprintf("op-ack-%d", s), fmt.Sprintf("deliv-a-%d", s)))
		requireRunOK(t, "CreateRuntimeControlAckReceipt", err, true)
	}
	e.assertDuplicateAckPurgeReleaseGuardsAndRollback(t, headSeq)
}

func (e runtimeControlStreamTestEnv) assertDuplicateAckPurgeReleaseGuardsAndRollback(t *testing.T, headSeq int64) {
	t.Helper()
	if _, err := e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(1, 2, "op-ack-1", "deliv-a-1")); err == nil {
		t.Fatal("expected duplicate ACTIVE ACK operation_id to fail")
	}
	reAck, err := e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(1, 2, "op-reack-lower", "deliv-a-1"))
	requireRunOK(t, "lower sequence ACK preserves monotonic checkpoint", err, reAck.CommittedCheckpointSequence == headSeq)
	gotAck, err := e.q.GetRuntimeControlAckReceipt(e.ctx, GetRuntimeControlAckReceiptParams{
		TenantID: taskAlphaTenant, OperatorActorID: taskOwnerActor, DeviceID: "dev-alpha-1", RuntimeID: "rt-syn", RuntimeGeneration: 1, OperationID: "op-ack-1",
	})
	requireRunOK(t, "GetRuntimeControlAckReceipt", err, gotAck.AckReceiptID == "ack-op-ack-1")
	tomb, err := e.q.TombstoneRuntimeControlAckReceipt(e.ctx, TombstoneRuntimeControlAckReceiptParams{TenantID: taskAlphaTenant, AckReceiptID: "ack-op-ack-1"})
	requireRunOK(t, "TombstoneRuntimeControlAckReceipt", err, tomb.ReceiptState == 2)
	if _, err := e.q.CreateRuntimeControlAckReceipt(e.ctx, ackParamsForAlpha(headSeq, 2, "op-ack-1", fmt.Sprintf("deliv-a-%d", headSeq))); err == nil {
		t.Fatal("expected tombstoned ACK operation_id recreation to fail")
	}
	e.assertReleaseBlockersClearedAndRollback(t, headSeq)
}

func (e runtimeControlStreamTestEnv) assertReleaseBlockersClearedAndRollback(t *testing.T, headSeq int64) {
	t.Helper()
	r3 := e.alphaRuns[2]
	rel3 := ReleaseRuntimeControlRunReservationParams{TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, RunID: r3.RunID}
	if _, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, rel3); err == nil {
		t.Fatal("expected ACTIVE safety barrier to block reservation release")
	}
	_, err := e.q.ClearRunSafetyBarrier(e.ctx, ClearRunSafetyBarrierParams{TenantID: taskAlphaTenant, SafetyBarrierID: "sb-r3", ClearanceReconciliationID: "recon-r3"})
	requireRunOK(t, "ClearRunSafetyBarrier", err, true)
	if _, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, rel3); err == nil {
		t.Fatal("expected unconfirmed cancellation intent to block reservation release")
	}
	_, err = e.q.UpdateRunCancellationDisposition(e.ctx, UpdateRunCancellationDispositionParams{TenantID: taskAlphaTenant, RunID: r3.RunID, CancellationIntentID: "ci-r3", Disposition: 4})
	requireRunOK(t, "confirm superseded cancellation intent", err, true)
	if _, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, rel3); err == nil {
		t.Fatal("expected unreconciled consumed approval to block reservation release")
	}
	_, err = e.q.ReconcileConsumedRunApproval(e.ctx, ReconcileConsumedRunApprovalParams{TenantID: taskAlphaTenant, ApprovalID: "ap-r3-1"})
	requireRunOK(t, "ReconcileConsumedRunApproval", err, true)
	released, err := e.q.ReleaseRuntimeControlRunReservation(e.ctx, rel3)
	requireRunOK(t, "ReleaseRuntimeControlRunReservation r3", err, released.State == 2)
	_, err = e.q.CreateRuntimeControlRunReservation(e.ctx, reservationParamsForRun(e.alphaRuns[8], "res-a-9"))
	requireRunOK(t, "9th Run reservation succeeds after release", err, true)

	purged, err := e.q.PurgeCheckpointedRuntimeControlPrefix(e.ctx, PurgeCheckpointedRuntimeControlPrefixParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, NewRetainedFloorSequence: headSeq,
	})
	requireRunOK(t, "PurgeCheckpointedRuntimeControlPrefix", err, purged == headSeq-1)
	rem, err := e.q.ListRuntimeControlEnvelopesAfterSequence(e.ctx, ListRuntimeControlEnvelopesAfterSequenceParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-syn", RuntimeGeneration: 1, AfterSequence: 0, BatchLimit: 10,
	})
	requireRunOK(t, "ListRuntimeControlEnvelopesAfterSequence", err, len(rem) == 1 && rem[0].Sequence == headSeq)
	assertRolledBackStreamLeavesNoRow(t, e.taskRunTestEnv)
}

func assertRolledBackStreamLeavesNoRow(t *testing.T, base taskRunTestEnv) {
	t.Helper()
	tx, err := base.db.Begin(base.ctx)
	requireRunOK(t, "begin rollback tx", err, true)
	_, err = base.q.WithTx(tx).CreateRuntimeControlStream(base.ctx, CreateRuntimeControlStreamParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-rb", RuntimeGeneration: 1,
		OperatorActorID: taskOwnerActor, DeviceID: "dev-alpha-1", CredentialID: "cred-rb", CredentialVersion: 1,
	})
	requireRunOK(t, "insert stream in tx", err, true)
	requireRunOK(t, "rollback stream tx", tx.Rollback(base.ctx), true)
	if _, err := base.q.GetRuntimeControlStream(base.ctx, GetRuntimeControlStreamParams{
		TenantID: taskAlphaTenant, RuntimeID: "rt-rb", RuntimeGeneration: 1,
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("rolled-back RuntimeControlStream persisted")
	}
}
