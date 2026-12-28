package dbgen

import (
	"bytes"
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
)

const (
	taskAlphaTenant = "tenant-task-go-alpha-synthetic"
	taskBetaTenant  = "tenant-task-go-beta-synthetic"
	taskOwnerActor  = "actor-task-go-owner-synthetic"
	taskAgentActor  = "actor-task-go-agent-synthetic"
	taskAgent2Actor = "actor-task-go-agent2-synthetic"
	taskChannelID   = "channel-task-go-shared-synthetic"
	taskOtherChanID = "channel-task-go-other-synthetic"
	taskArchChanID  = "channel-task-go-archived-synthetic"
	taskDMID        = "dm-task-go-alpha-synthetic"
)

type taskTestEnv struct {
	ctx context.Context
	db  *pgx.Conn
	q   *Queries
}

func (e taskTestEnv) seedFixtures(t *testing.T) {
	t.Helper()
	for _, org := range []CreateOrganizationParams{
		{TenantID: taskAlphaTenant, DisplayName: "Task Alpha Syn", State: 1, PolicyVersion: "pol-v1"},
		{TenantID: taskBetaTenant, DisplayName: "Task Beta Syn", State: 1, PolicyVersion: "pol-v1"},
	} {
		mustTaskFixture(t, "org", func() error { _, err := e.q.CreateOrganization(e.ctx, org); return err })
	}
	e.seedMembers(t)
	e.seedSpacesAndChannels(t)
	createFinalizedDirectMessage(t, e.ctx, e.db, e.q,
		CreateDirectMessageParams{TenantID: taskAlphaTenant, DmID: taskDMID, E2eeGroupID: "g-dm"},
		[]AddDirectMessageParticipantParams{{TenantID: taskAlphaTenant, DmID: taskDMID, ActorType: 1, ActorID: taskOwnerActor}},
	)
	e.seedTriggerEvents(t)
}

func (e taskTestEnv) seedMembers(t *testing.T) {
	t.Helper()
	members := []CreateMemberParams{
		{TenantID: taskAlphaTenant, ActorType: 1, ActorID: taskOwnerActor, DisplayName: "Owner", Role: 4, State: 2},
		{TenantID: taskAlphaTenant, ActorType: 2, ActorID: taskAgentActor, DisplayName: "Agent1", Role: 4, State: 2},
		{TenantID: taskAlphaTenant, ActorType: 2, ActorID: taskAgent2Actor, DisplayName: "Agent2", Role: 4, State: 2},
		{TenantID: taskAlphaTenant, ActorType: 3, ActorID: "svc-task-syn", DisplayName: "Svc", Role: 4, State: 2},
		{TenantID: taskBetaTenant, ActorType: 1, ActorID: taskOwnerActor, DisplayName: "BOwner", Role: 4, State: 2},
		{TenantID: taskBetaTenant, ActorType: 1, ActorID: "beta-only-human", DisplayName: "BOnly", Role: 4, State: 2},
		{TenantID: taskBetaTenant, ActorType: 2, ActorID: taskAgentActor, DisplayName: "BAgent", Role: 4, State: 2},
	}
	for i := 1; i <= 15; i++ {
		members = append(members, CreateMemberParams{
			TenantID:    taskAlphaTenant,
			ActorType:   1,
			ActorID:     fmt.Sprintf("h-extra-%02d", i),
			DisplayName: fmt.Sprintf("Extra %d", i),
			Role:        4,
			State:       2,
		})
	}
	for _, m := range members {
		mustTaskFixture(t, "member", func() error { _, err := e.q.CreateMember(e.ctx, m); return err })
	}
}

func (e taskTestEnv) seedSpacesAndChannels(t *testing.T) {
	t.Helper()
	for _, sp := range []CreateSpaceParams{
		{TenantID: taskAlphaTenant, SpaceID: "sp-a", DisplayName: "Space A", Discoverable: true},
		{TenantID: taskBetaTenant, SpaceID: "sp-b", DisplayName: "Space B", Discoverable: true},
	} {
		mustTaskFixture(t, "space", func() error { _, err := e.q.CreateSpace(e.ctx, sp); return err })
	}
	for _, ch := range []CreateChannelParams{
		{TenantID: taskAlphaTenant, ChannelID: taskChannelID, SpaceID: "sp-a", Name: "Active", Visibility: 1, State: 1, E2eeGroupID: "g-a1"},
		{TenantID: taskAlphaTenant, ChannelID: taskOtherChanID, SpaceID: "sp-a", Name: "Other", Visibility: 1, State: 1, E2eeGroupID: "g-a2"},
		{TenantID: taskAlphaTenant, ChannelID: taskArchChanID, SpaceID: "sp-a", Name: "Arch", Visibility: 1, State: 2, E2eeGroupID: "g-a3"},
		{TenantID: taskBetaTenant, ChannelID: taskChannelID, SpaceID: "sp-b", Name: "Beta", Visibility: 1, State: 1, E2eeGroupID: "g-b1"},
	} {
		mustTaskFixture(t, "channel", func() error { _, err := e.q.CreateChannel(e.ctx, ch); return err })
	}
}

func (e taskTestEnv) seedTriggerEvents(t *testing.T) {
	t.Helper()
	chA, chO, dmA, chB := taskChannelID, taskOtherChanID, taskDMID, taskChannelID
	hash := bytes.Repeat([]byte{0xab}, 32)
	events := []InsertChannelEventParams{
		{TenantID: taskAlphaTenant, EventID: "ev-a1", ChannelID: &chA, ChannelSeq: 1, SenderActorType: 1, SenderActorID: taskOwnerActor, SenderDeviceID: "d1", IdempotencyKey: "k1", Category: 1, Envelope: []byte{1}, ContentHash: hash},
		{TenantID: taskAlphaTenant, EventID: "ev-other", ChannelID: &chO, ChannelSeq: 1, SenderActorType: 1, SenderActorID: taskOwnerActor, SenderDeviceID: "d1", IdempotencyKey: "k2", Category: 1, Envelope: []byte{2}, ContentHash: hash},
		{TenantID: taskAlphaTenant, EventID: "ev-dm", DmID: &dmA, ChannelSeq: 1, SenderActorType: 1, SenderActorID: taskOwnerActor, SenderDeviceID: "d1", IdempotencyKey: "k3", Category: 1, Envelope: []byte{3}, ContentHash: hash},
		{TenantID: taskBetaTenant, EventID: "ev-b1", ChannelID: &chB, ChannelSeq: 1, SenderActorType: 1, SenderActorID: taskOwnerActor, SenderDeviceID: "db1", IdempotencyKey: "kb1", Category: 1, Envelope: []byte{4}, ContentHash: hash},
	}
	for _, ev := range events {
		mustTaskFixture(t, "event", func() error { _, err := e.q.InsertChannelEvent(e.ctx, ev); return err })
	}
}

func (e taskTestEnv) createSealedTask(t *testing.T, params CreateTaskParams, parts []AddTaskParticipantParams) DomainTask {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	tq := e.q.WithTx(tx)
	if _, err := tq.CreateTask(e.ctx, params); err != nil {
		t.Fatalf("CreateTask %s failed: %v", params.TaskID, err)
	}
	for _, p := range parts {
		if _, err := tq.AddTaskParticipant(e.ctx, p); err != nil {
			t.Fatalf("AddTaskParticipant %s failed: %v", p.ActorID, err)
		}
	}
	sealed, err := tq.FinalizeTaskParticipants(e.ctx, FinalizeTaskParticipantsParams{TenantID: params.TenantID, TaskID: params.TaskID})
	if err != nil || !sealed.ParticipantsSealed {
		t.Fatalf("FinalizeTaskParticipants failed: %v", err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		t.Fatalf("commit sealed Task failed: %v", err)
	}
	return sealed
}

func devTaskParams(tenantID, taskID, threadID string) CreateTaskParams {
	return CreateTaskParams{
		TenantID:              tenantID,
		TaskID:                taskID,
		ChannelID:             taskChannelID,
		TaskThreadID:          threadID,
		CreatedByActorType:    1,
		CreatedByActorID:      taskOwnerActor,
		Priority:              2,
		TargetRuntimeID:       "rt-syn",
		AuthoredProfileMode:   2,
		AuthoredProfileID:     "tl-slice-a-dev-authored",
		AuthoredFormatVersion: 1,
		DevTitleOpaquePayload: []byte("dev-title"),
		DevGoalOpaquePayload:  []byte("dev-goal"),
	}
}

func encryptedTaskParams(tenantID, taskID, threadID string) CreateTaskParams {
	grp, prof, epoch, ver := "g-b1", "tl-mls-1", int64(1), int32(1)
	return CreateTaskParams{
		TenantID:              tenantID,
		TaskID:                taskID,
		ChannelID:             taskChannelID,
		TaskThreadID:          threadID,
		CreatedByActorType:    1,
		CreatedByActorID:      taskOwnerActor,
		Priority:              3,
		TargetRuntimeID:       "rt-b1",
		AuthoredProfileMode:   1,
		AuthoredProfileID:     prof,
		AuthoredFormatVersion: ver,
		TitleCiphertext:       []byte{0xaa},
		TitleE2eeGroupID:      &grp,
		TitleEpoch:            &epoch,
		TitleCryptoProfile:    &prof,
		TitleEnvelopeVersion:  &ver,
		GoalCiphertext:        []byte{0xbb},
		GoalE2eeGroupID:       &grp,
		GoalEpoch:             &epoch,
		GoalCryptoProfile:     &prof,
		GoalEnvelopeVersion:   &ver,
	}
}

func baseParticipants(tenantID, taskID string) []AddTaskParticipantParams {
	return []AddTaskParticipantParams{
		{TenantID: tenantID, TaskID: taskID, ActorType: 1, ActorID: taskOwnerActor, Role: 1},
		{TenantID: tenantID, TaskID: taskID, ActorType: 2, ActorID: taskAgentActor, Role: 2},
	}
}

func mustTaskFixture(t *testing.T, label string, fn func() error) {
	t.Helper()
	if err := fn(); err != nil {
		t.Fatalf("fixture %s failed: %v", label, err)
	}
}
