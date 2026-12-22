package policy_test

import (
	"context"
	"slices"
	"testing"

	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/contracttest"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
)

const fixtureDir = "../../../../../test/fixtures/proto/task-control-authorization"

func loadConformanceSuite(t *testing.T) contracttest.Suite {
	t.Helper()
	s, err := contracttest.Load(fixtureDir)
	if err != nil {
		t.Fatalf("load conformance fixtures: %v", err)
	}
	return s
}

func TestProductionConformance175Scenarios(t *testing.T) {
	s := loadConformanceSuite(t)
	if len(s.Authorize) != 175 {
		t.Fatalf("expected 175 AuthorizeTaskControl scenarios, got %d", len(s.Authorize))
	}
	var ev policy.Interface = policy.NewEvaluator()
	for _, sc := range s.Authorize {
		p, req, f := contracttest.DecodeScenario(sc)
		d, err := ev.AuthorizeTaskControl(context.Background(), p, req, f)
		if err != nil {
			t.Fatalf("scenario %s unexpected error: %v", sc.ID, err)
		}
		assertScenarioDecision(t, sc, d)
	}
}

func assertScenarioDecision(t *testing.T, sc contracttest.Scenario, d policy.Decision) {
	t.Helper()
	wantAllow := sc.Then.Decision == "allow"
	if d.Allowed != wantAllow {
		t.Errorf("scenario %s: allowed=%v want=%v refusal=%+v", sc.ID, d.Allowed, wantAllow, d.Refusal)
		return
	}
	if !wantAllow {
		want := model.Refusal{Reason: model.Reason(sc.Then.Reason), Status: model.Status(sc.Then.Status), Code: model.Code(sc.Then.Code)}
		if d.Refusal != want || d.ReceiptRecovery {
			t.Errorf("scenario %s: got refusal=%+v receipt=%v want=%+v", sc.ID, d.Refusal, d.ReceiptRecovery, want)
		}
		return
	}
	if d.Refusal.Refused() || d.ReceiptRecovery != sc.Then.CurrentViewOnly || d.Revisions.Snapshot.TransactionID == "" {
		t.Errorf("scenario %s: invalid allow decision=%+v", sc.ID, d)
	}
}

func TestProductionConformance100CeilingCells(t *testing.T) {
	s := loadConformanceSuite(t)
	if len(s.RoleCeilings) != 10 || len(s.Actions) != 10 || s.ExpectedCeilingCells != 100 {
		t.Fatalf("unexpected matrix shape: rows=%d actions=%d expected=%d", len(s.RoleCeilings), len(s.Actions), s.ExpectedCeilingCells)
	}
	var ev policy.Interface = policy.NewEvaluator()
	cells := 0
	for _, row := range s.RoleCeilings {
		for _, act := range s.Actions {
			cells++
			p, req, f := contracttest.BuildCeilingCase(row, model.Action(act))
			d, err := ev.AuthorizeTaskControl(context.Background(), p, req, f)
			want := slices.Contains(row.AllowedActions, act)
			if err != nil || d.Allowed != want {
				t.Errorf("cell %s/%s: got allowed=%v refusal=%+v err=%v want=%v", row.ID, act, d.Allowed, d.Refusal, err, want)
			}
		}
	}
	if cells != 100 {
		t.Fatalf("expected 100 evaluated ceiling cells, got %d", cells)
	}
}

func TestNonTaskActionRowsAccountedExplicitly(t *testing.T) {
	s := loadConformanceSuite(t)
	if len(s.ProtectedUse) != 13 || len(s.RuntimeOnly) != 2 || len(s.Authorize)+len(s.ProtectedUse)+len(s.RuntimeOnly) != 190 {
		t.Fatalf("unexpected partition: auth=%d use=%d runtime=%d", len(s.Authorize), len(s.ProtectedUse), len(s.RuntimeOnly))
	}
	var ev policy.Interface = policy.NewEvaluator()
	overlaps := map[string]bool{
		"use-approver-facts-unavailable": true,
		"use-approver-removed":           true,
		"use-owner-self-disabled":        true,
		"use-empty-resource-scope":       true,
	}
	for _, sc := range s.ProtectedUse {
		if sc.Action != "" {
			t.Fatalf("protected-use row %s must not be relabeled as Task action %q", sc.ID, sc.Action)
		}
		if overlaps[sc.ID] {
			assertProtectedUseOverlap(t, ev, sc)
		}
	}
	for _, sc := range s.RuntimeOnly {
		if sc.Action != "" {
			t.Fatalf("runtime-only row %s must not be relabeled as Task action %q", sc.ID, sc.Action)
		}
	}
	revoked := newRuntimeEnv(policy.RunReport)
	revoked.f.Operation.Grant.State = policy.GrantStateRevoked
	if d, err := ev.AuthorizeTaskControl(context.Background(), revoked.p, revoked.req, revoked.f); err != nil || d.Allowed {
		t.Fatalf("ordinary run.report after revocation must deny, got (%+v, %v)", d, err)
	}
}

func assertProtectedUseOverlap(t *testing.T, ev policy.Interface, sc contracttest.Scenario) {
	t.Helper()
	act, ef := contracttest.BuildProtectedUseEligibility(sc)
	ed, err := ev.CurrentApprovalEligibility(context.Background(), act, ef)
	if err != nil {
		t.Fatalf("overlap %s err: %v", sc.ID, err)
	}
	if sc.ID == "use-approver-facts-unavailable" && ed.Refusal.Status != model.StatusUnavailable {
		t.Fatalf("overlap %s: got %+v want UNAVAILABLE", sc.ID, ed.Refusal)
	}
	if sc.ID != "use-approver-facts-unavailable" && len(ed.Eligible) != 0 {
		t.Fatalf("overlap %s: expected empty eligible set, got %+v", sc.ID, ed.Eligible)
	}
}
