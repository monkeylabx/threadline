package dbgen

import (
	"bytes"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

type runApprovalTestEnv struct {
	taskRunTestEnv
	alphaRun1 DomainTaskRun
	alphaRun2 DomainTaskRun
	betaRun1  DomainTaskRun
}

func seedApprovalFixtures(t *testing.T, base taskRunTestEnv) runApprovalTestEnv {
	t.Helper()
	base.seedRunParentFixtures(t)
	q1 := base.createQueuedRun(t, alphaRunParams(runAlphaTask1, runAlphaCM1, "run-ap-a1", 1))
	a1, _ := base.admitAndIssueLease(t, q1, "lease-ap-a1")
	q2 := base.createQueuedRun(t, alphaRunParams(runAlphaTask2, runAlphaCM2, "run-ap-a2", 1))
	a2, _ := base.admitAndIssueLease(t, q2, "lease-ap-a2")
	qb := base.createQueuedRun(t, betaRunParams("run-ap-b1", 1))
	b1, _ := base.admitAndIssueLease(t, qb, "lease-ap-b1")

	ownerGen := a1.OwnerGeneration
	mustTaskFixture(t, "run-started-event", func() error {
		_, err := base.q.AppendRunEvent(base.ctx, AppendRunEventParams{
			TenantID: taskAlphaTenant, RunID: a1.RunID, Sequence: 1,
			RunEventID: "rev-ap-start-1", EventType: 1,
			FencingToken: &a1.RunFence, OwnerGeneration: &ownerGen,
		})
		return err
	})
	return runApprovalTestEnv{taskRunTestEnv: base, alphaRun1: a1, alphaRun2: a2, betaRun1: b1}
}

func devApprovalParams(run DomainTaskRun, approvalID, actionID string, commitByte byte) CreateRunApprovalParams {
	empty := []string{}
	return CreateRunApprovalParams{
		TenantID:                      run.TenantID,
		ApprovalID:                    approvalID,
		TaskID:                        run.TaskID,
		RunID:                         run.RunID,
		TargetRuntimeID:               run.TargetRuntimeID,
		TargetDeviceID:                run.ExecutionDeviceID,
		OwnerGeneration:               run.OwnerGeneration,
		RunFence:                      run.RunFence,
		RequestedAction:               "action.execute",
		ActionID:                      actionID,
		ActionVersion:                 1,
		AdapterID:                     "noop",
		AdapterVersion:                1,
		ActionOperation:               "noop/1",
		ArgumentEncoding:              "empty",
		BindingProfile:                1,
		ActionCommitment:              bytes.Repeat([]byte{commitByte}, 32),
		RequestedCapabilities:         []int16{9, 10},
		ScopeChannelIds:               empty,
		ScopeDmIds:                    empty,
		ScopeEventIds:                 empty,
		ScopeThreadIds:                empty,
		ScopeFileIds:                  empty,
		ScopeWorkspaceBindingIds:      empty,
		ScopeWorkspacePathPrefixes:    empty,
		ScopeToolIds:                  []string{"noop/1"},
		AuthoredProfileMode:           2,
		AuthoredProfileID:             "tl-slice-a-dev-authored",
		AuthoredFormatVersion:         1,
		DevJustificationOpaquePayload: []byte("synthetic-justification"),
		PolicyVersion:                 "pol-v1",
		ExpiresAt:                     pgtype.Timestamptz{Time: time.Now().UTC().Add(10 * time.Minute), Valid: true},
	}
}

func encryptedApprovalParams(run DomainTaskRun, approvalID, actionID string) CreateRunApprovalParams {
	p := devApprovalParams(run, approvalID, actionID, 0xee)
	grp, prof, epoch, ver := "g-b1", "tl-mls-1", int64(1), int32(1)
	p.AuthoredProfileMode = 1
	p.AuthoredProfileID = prof
	p.AuthoredFormatVersion = ver
	p.DevJustificationOpaquePayload = nil
	p.JustificationCiphertext = []byte{0xca, 0xfe}
	p.JustificationE2eeGroupID = &grp
	p.JustificationEpoch = &epoch
	p.JustificationCryptoProfile = &prof
	p.JustificationEnvelopeVersion = &ver
	return p
}

func (e runApprovalTestEnv) createSealedApproval(t *testing.T, params CreateRunApprovalParams, approvers []string) GetRunApprovalRow {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	requireRunOK(t, "begin approval tx", err, true)
	defer func() { _ = tx.Rollback(e.ctx) }()
	tq := e.q.WithTx(tx)
	_, err = tq.CreateRunApproval(e.ctx, params)
	requireRunOK(t, "CreateRunApproval "+params.ApprovalID, err, true)
	for _, actorID := range approvers {
		_, err = tq.AddRunApprovalEligibleApprover(e.ctx, AddRunApprovalEligibleApproverParams{
			TenantID: params.TenantID, RunID: params.RunID, ApprovalID: params.ApprovalID, ActorID: actorID,
		})
		requireRunOK(t, "AddRunApprovalEligibleApprover "+actorID, err, true)
	}
	sealed, err := tq.FinalizeRunApprovalEligibleApprovers(e.ctx, FinalizeRunApprovalEligibleApproversParams{
		TenantID: params.TenantID, ApprovalID: params.ApprovalID,
	})
	requireRunOK(t, "FinalizeRunApprovalEligibleApprovers", err, sealed.EligibleApproversSealed)
	requireRunOK(t, "commit sealed approval", tx.Commit(e.ctx), true)
	got, err := e.q.GetRunApproval(e.ctx, GetRunApprovalParams{TenantID: params.TenantID, ApprovalID: params.ApprovalID})
	requireRunOK(t, "GetRunApproval", err, got.State == 1)
	return got
}

func grantParamsForApproval(run DomainTaskRun, approvalID, grantID string, nonceByte byte) CreateRunCapabilityGrantParams {
	empty := []string{}
	now := time.Now().UTC()
	return CreateRunCapabilityGrantParams{
		TenantID:                   run.TenantID,
		CapabilityGrantID:          grantID,
		TaskID:                     run.TaskID,
		RunID:                      run.RunID,
		SourceApprovalID:           &approvalID,
		GranteeActorID:             run.AgentActorID,
		InitiatorActorID:           "h-extra-01",
		Capabilities:               []int16{10},
		ScopeChannelIds:            empty,
		ScopeDmIds:                 empty,
		ScopeEventIds:              empty,
		ScopeThreadIds:             empty,
		ScopeFileIds:               empty,
		ScopeWorkspaceBindingIds:   empty,
		ScopeWorkspacePathPrefixes: empty,
		ScopeToolIds:               []string{"noop/1"},
		IssuedAt:                   pgtype.Timestamptz{Time: now, Valid: true},
		ExpiresAt:                  pgtype.Timestamptz{Time: now.Add(5 * time.Minute), Valid: true},
		Nonce:                      bytes.Repeat([]byte{nonceByte}, 32),
		PolicyVersion:              "pol-v1",
		Signature:                  bytes.Repeat([]byte{0x5a}, 64),
		ExecutionDeviceID:          run.ExecutionDeviceID,
		SigningKeyID:               "key-ed25519-v1-syn",
	}
}
