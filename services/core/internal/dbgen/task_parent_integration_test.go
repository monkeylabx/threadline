package dbgen

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestTaskParentPersistenceIntegration(t *testing.T) {
	ctx, db := openPostgresIntegrationTest(t, "task_parent")
	applyPostgresTestMigrations(t, ctx, db,
		"000001_core_foundation.up.sql",
		"000002_organization.up.sql",
		"000003_member.up.sql",
		"000004_space.up.sql",
		"000005_channel_dm.up.sql",
		"000006_channel_membership.up.sql",
		"000011_channel_event.up.sql",
		"000013_task_parent.up.sql",
	)
	env := taskTestEnv{ctx: ctx, db: db, q: New(db)}
	env.seedFixtures(t)
	env.testIsolationAndAuthoredRejection(t)
	env.testParticipantCeilingAndSealing(t)
	env.testManifestsAndStateLifecycle(t)
	env.testLocksAndRollback(t)
}

func (e taskTestEnv) testIsolationAndAuthoredRejection(t *testing.T) {
	t.Helper()
	alpha := e.createSealedTask(t, devTaskParams(taskAlphaTenant, "task-shared", "thr-shared"), baseParticipants(taskAlphaTenant, "task-shared"))
	beta := e.createSealedTask(t, encryptedTaskParams(taskBetaTenant, "task-shared", "thr-shared"), baseParticipants(taskBetaTenant, "task-shared"))
	if alpha.AuthoredProfileMode != 2 || beta.AuthoredProfileMode != 1 {
		t.Fatal("unexpected Task authored profile modes")
	}
	if !alpha.CreatedAt.Valid {
		t.Fatal("expected Core-assigned CreatedAt")
	}
	prof, err := e.q.GetTaskAuthoredProfile(e.ctx, GetTaskAuthoredProfileParams{TenantID: taskAlphaTenant, TaskID: "task-shared"})
	if err != nil {
		t.Fatalf("GetTaskAuthoredProfile failed: %v", err)
	}
	if prof.AuthoredProfileID != "tl-slice-a-dev-authored" || prof.AuthoredFormatVersion != 1 {
		t.Fatalf("unexpected authored profile: %+v", prof)
	}
	if _, err := e.q.GetTask(e.ctx, GetTaskParams{TenantID: taskAlphaTenant, TaskID: "missing"}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("expected pgx.ErrNoRows on missing Task")
	}
	for _, bad := range invalidTaskCases() {
		if _, err := e.q.CreateTask(e.ctx, bad); err == nil {
			t.Fatalf("expected invalid CreateTask %s to fail", bad.TaskID)
		}
	}
}

func invalidTaskCases() []CreateTaskParams {
	dual := encryptedTaskParams(taskAlphaTenant, "task-dual", "thr-dual")
	dual.DevTitleOpaquePayload, dual.DevGoalOpaquePayload = []byte("t"), []byte("g")
	spoofID := "tl-slice-a-dev-authored"
	spoof := encryptedTaskParams(taskAlphaTenant, "task-spoof", "thr-spoof")
	spoof.AuthoredProfileID = spoofID
	spoof.TitleCryptoProfile, spoof.GoalCryptoProfile = &spoofID, &spoofID
	arch := devTaskParams(taskAlphaTenant, "task-arch", "thr-arch")
	arch.ChannelID = taskArchChanID
	crossMem := devTaskParams(taskAlphaTenant, "task-xmem", "thr-xmem")
	crossMem.CreatedByActorID = "beta-only-human"
	crossCh := devTaskParams(taskBetaTenant, "task-xch", "thr-xch")
	crossCh.ChannelID = taskOtherChanID
	return []CreateTaskParams{dual, spoof, arch, crossMem, crossCh}
}

func (e taskTestEnv) testParticipantCeilingAndSealing(t *testing.T) {
	t.Helper()
	parts := baseParticipants(taskAlphaTenant, "task-16")
	for i := 1; i <= 14; i++ {
		parts = append(parts, AddTaskParticipantParams{
			TenantID: taskAlphaTenant, TaskID: "task-16", ActorType: 1,
			ActorID: fmt.Sprintf("h-extra-%02d", i), Role: 4,
		})
	}
	e.createSealedTask(t, devTaskParams(taskAlphaTenant, "task-16", "thr-16"), parts)
	listed, err := e.q.ListTaskParticipants(e.ctx, ListTaskParticipantsParams{TenantID: taskAlphaTenant, TaskID: "task-16"})
	if err != nil || len(listed) != 16 {
		t.Fatalf("expected 16 sealed participants, got %d (err=%v)", len(listed), err)
	}
	if _, err := e.q.AddTaskParticipant(e.ctx, AddTaskParticipantParams{
		TenantID: taskAlphaTenant, TaskID: "task-16", ActorType: 1, ActorID: "h-extra-15", Role: 3,
	}); err == nil {
		t.Fatal("expected post-seal AddTaskParticipant to fail")
	}
	e.assertSeventeenthParticipantRejected(t)
	for _, bad := range []AddTaskParticipantParams{
		{TenantID: taskAlphaTenant, TaskID: "task-neg", ActorType: 1, ActorID: taskOwnerActor, Role: 4},
		{TenantID: taskAlphaTenant, TaskID: "task-neg", ActorType: 2, ActorID: taskAgent2Actor, Role: 2},
		{TenantID: taskAlphaTenant, TaskID: "task-neg", ActorType: 1, ActorID: "h-extra-01", Role: 1},
		{TenantID: taskAlphaTenant, TaskID: "task-neg", ActorType: 2, ActorID: taskAgent2Actor, Role: 4},
		{TenantID: taskAlphaTenant, TaskID: "task-neg", ActorType: 3, ActorID: "svc-task-syn", Role: 3},
	} {
		e.assertParticipantRejected(t, bad)
	}
}

func (e taskTestEnv) assertSeventeenthParticipantRejected(t *testing.T) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	tq := e.q.WithTx(tx)
	mustTaskFixture(t, "task-17", func() error {
		_, err := tq.CreateTask(e.ctx, devTaskParams(taskAlphaTenant, "task-17", "thr-17"))
		return err
	})
	for _, p := range baseParticipants(taskAlphaTenant, "task-17") {
		mustTaskFixture(t, "base-p", func() error { _, err := tq.AddTaskParticipant(e.ctx, p); return err })
	}
	for i := 1; i <= 14; i++ {
		p := AddTaskParticipantParams{TenantID: taskAlphaTenant, TaskID: "task-17", ActorType: 1, ActorID: fmt.Sprintf("h-extra-%02d", i), Role: 3}
		mustTaskFixture(t, "extra-p", func() error { _, err := tq.AddTaskParticipant(e.ctx, p); return err })
	}
	if _, err := tq.AddTaskParticipant(e.ctx, AddTaskParticipantParams{
		TenantID: taskAlphaTenant, TaskID: "task-17", ActorType: 1, ActorID: "h-extra-15", Role: 3,
	}); err == nil {
		t.Fatal("expected 17th participant to be rejected")
	}
}

func (e taskTestEnv) assertParticipantRejected(t *testing.T, bad AddTaskParticipantParams) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	tq := e.q.WithTx(tx)
	mustTaskFixture(t, "task-neg", func() error {
		_, err := tq.CreateTask(e.ctx, devTaskParams(taskAlphaTenant, "task-neg", "thr-neg"))
		return err
	})
	for _, p := range baseParticipants(taskAlphaTenant, "task-neg") {
		mustTaskFixture(t, "base", func() error { _, err := tq.AddTaskParticipant(e.ctx, p); return err })
	}
	if _, err := tq.AddTaskParticipant(e.ctx, bad); err == nil {
		t.Fatalf("expected invalid participant %+v to fail", bad)
	}
}

func (e taskTestEnv) testManifestsAndStateLifecycle(t *testing.T) {
	t.Helper()
	for _, v := range []int64{1, 2} {
		cm, err := e.q.CreateTaskContextManifest(e.ctx, CreateTaskContextManifestParams{
			TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: v,
			TaskID: "task-shared", TriggerEventID: "ev-a1",
			CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: fmt.Sprintf("pol-v%d", v),
		})
		if err != nil || !cm.CreatedAt.Valid {
			t.Fatalf("create manifest v%d failed: %v", v, err)
		}
	}
	latest, err := e.q.GetLatestTaskContextManifest(e.ctx, GetLatestTaskContextManifestParams{TenantID: taskAlphaTenant, TaskID: "task-shared"})
	if err != nil || latest.ManifestVersion != 2 {
		t.Fatalf("expected latest manifest v2, got %+v (%v)", latest, err)
	}
	got, err := e.q.GetTaskContextManifest(e.ctx, GetTaskContextManifestParams{TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: 1})
	if err != nil || got.TriggerEventID != "ev-a1" {
		t.Fatalf("GetTaskContextManifest v1 failed: %v", err)
	}
	e.assertInvalidManifestsRejected(t)
}

func (e taskTestEnv) assertInvalidManifestsRejected(t *testing.T) {
	t.Helper()
	for _, bad := range []CreateTaskContextManifestParams{
		{TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: 3, TaskID: "task-shared", TriggerEventID: "ev-other", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v3"},
		{TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: 3, TaskID: "task-shared", TriggerEventID: "ev-dm", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v3"},
		{TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: 3, TaskID: "task-shared", TriggerEventID: "ev-b1", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v3"},
		{TenantID: taskAlphaTenant, ContextManifestID: "cm-a", ManifestVersion: 4, TaskID: "task-shared", TriggerEventID: "ev-a1", CreatedByActorType: 1, CreatedByActorID: taskOwnerActor, PolicyVersion: "pol-v4"},
	} {
		if _, err := e.q.CreateTaskContextManifest(e.ctx, bad); err == nil {
			t.Fatalf("expected invalid manifest %+v to fail", bad)
		}
	}
}

func (e taskTestEnv) testLocksAndRollback(t *testing.T) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	tq := e.q.WithTx(tx)
	mustTaskFixture(t, "lock-org", func() error { _, err := tq.LockAuthorizationOrganization(e.ctx, taskAlphaTenant); return err })
	mustTaskFixture(t, "lock-mem", func() error {
		_, err := tq.LockAuthorizationMember(e.ctx, LockAuthorizationMemberParams{TenantID: taskAlphaTenant, ActorType: 1, ActorID: taskOwnerActor})
		return err
	})
	mustTaskFixture(t, "lock-ch", func() error {
		_, err := tq.LockAuthorizationChannel(e.ctx, LockAuthorizationChannelParams{TenantID: taskAlphaTenant, ResourceID: taskChannelID})
		return err
	})
	mustTaskFixture(t, "lock-task-u", func() error {
		_, err := tq.LockTaskForUpdate(e.ctx, LockTaskForUpdateParams{TenantID: taskAlphaTenant, TaskID: "task-shared"})
		return err
	})
	mustTaskFixture(t, "lock-task-s", func() error {
		_, err := tq.LockTaskForShare(e.ctx, LockTaskForShareParams{TenantID: taskAlphaTenant, TaskID: "task-shared"})
		return err
	})
	done, err := tq.UpdateTaskState(e.ctx, UpdateTaskStateParams{TenantID: taskAlphaTenant, TaskID: "task-shared", State: 5})
	if err != nil || !done.CompletedAt.Valid {
		t.Fatalf("transition to COMPLETED failed: %v", err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := e.q.UpdateTaskState(e.ctx, UpdateTaskStateParams{TenantID: taskAlphaTenant, TaskID: "task-shared", State: 2}); err == nil {
		t.Fatal("expected reopening COMPLETED Task to fail")
	}
	e.assertUnsealedRollback(t)
}

func (e taskTestEnv) assertUnsealedRollback(t *testing.T) {
	t.Helper()
	tx, err := e.db.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	tq := e.q.WithTx(tx)
	mustTaskFixture(t, "unsealed", func() error {
		_, err := tq.CreateTask(e.ctx, devTaskParams(taskAlphaTenant, "task-unsealed", "thr-unsealed"))
		return err
	})
	mustTaskFixture(t, "unsealed-owner", func() error {
		_, err := tq.AddTaskParticipant(e.ctx, AddTaskParticipantParams{TenantID: taskAlphaTenant, TaskID: "task-unsealed", ActorType: 1, ActorID: taskOwnerActor, Role: 1})
		return err
	})
	if err := tx.Commit(e.ctx); err == nil {
		t.Fatal("expected unsealed Task commit to fail")
	}
	if _, err := e.q.GetTask(e.ctx, GetTaskParams{TenantID: taskAlphaTenant, TaskID: "task-unsealed"}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("failed unsealed Task left parent row")
	}
	rows, err := e.q.ListTaskParticipants(e.ctx, ListTaskParticipantsParams{TenantID: taskAlphaTenant, TaskID: "task-unsealed"})
	if err != nil || len(rows) != 0 {
		t.Fatal("failed unsealed Task left participant rows")
	}
}
