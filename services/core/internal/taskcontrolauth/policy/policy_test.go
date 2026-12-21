package policy_test

import (
	"context"
	"errors"
	"testing"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/capability/grantpolicy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
	"github.com/monkeylabx/threadline/services/internal/rpcmiddleware"
)

var (
	tNow    = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	tSnap   = model.Snapshot{TransactionID: "tx-7", Revision: 7}
	tOwner  = model.Actor{Type: rpcmiddleware.ActorTypeHuman, ID: "owner-1"}
	tApp    = model.Actor{Type: rpcmiddleware.ActorTypeHuman, ID: "approver-1"}
	tReader = model.Actor{Type: rpcmiddleware.ActorTypeHuman, ID: "reader-1"}
	tAgent  = model.Actor{Type: rpcmiddleware.ActorTypeAgent, ID: "agent-1"}
	tAnc    = model.Ancestry{Channel: "ch-1", Task: "task-1", Run: "run-1", Approval: "app-1"}
	tCaps   = []grantpolicy.Capability{grantpolicy.CapabilityActionExecute}
	tScope  = grantpolicy.ResourceScope{ChannelIDs: []string{"ch-1"}, ToolIDs: []string{"noop-tool"}}
	tCommit = [32]byte{1, 2, 3}
)

type env struct {
	p   model.Principal
	req model.Request
	f   policy.Facts
}

func newEnv(action model.Action, kind model.ResourceKind, actor model.Actor) env {
	chRef := standing.ResourceRef{TenantID: "t1", Kind: standing.ResourceKindChannel, ID: "ch-1"}
	lvl := map[model.ResourceKind]model.Level{model.ResourceChannel: model.LevelChannel, model.ResourceTask: model.LevelTask, model.ResourceRun: model.LevelRun, model.ResourceApproval: model.LevelApproval}[kind]
	b, chB, runB, appB := model.Bound{Snapshot: tSnap, Tenant: "t1"}, model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(model.LevelChannel)}, model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(model.LevelRun)}, model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc}
	ceil := policy.AuthorityCeiling{Capabilities: []grantpolicy.Capability{grantpolicy.CapabilityMessageRead, grantpolicy.CapabilityActionExecute}, Scope: grantpolicy.ResourceScope{ChannelIDs: []string{"ch-1"}, EventIDs: []string{"evt-1"}, ThreadIDs: []string{"thr-1"}, ToolIDs: []string{"noop-tool"}}, NotAfter: tNow.Add(time.Hour)}
	rules := map[model.Action]model.PolicyRule{}
	for _, a := range []model.Action{policy.TaskCreate, policy.TaskRead, policy.RunStart, policy.RunRead, policy.RunControl, policy.ApprovalRead, policy.ApprovalRequest, policy.ApprovalDecide, policy.ApprovalRevoke, policy.RunReport} {
		rules[a] = model.PolicyRule{Audiences: []model.ReadAudience{model.ReadChannelReaders}, Roles: []model.TaskRole{policy.RoleOwner, policy.RoleApprover, policy.RoleObserver}}
	}
	mem := standing.ChannelMembershipFacts{TenantID: "t1", ChannelID: "ch-1", Actor: actor, Current: true, IntervalID: "int-7", Role: standing.ChannelRoleMember}
	decs := []standing.Decision{
		{Effect: standing.EffectAllow, Reason: standing.ReasonAllowed, Action: standing.ActionChannelRead, Resource: chRef, Actor: actor, PolicyVersion: "org-7", ACLVersion: "acl-7"},
		{Effect: standing.EffectAllow, Reason: standing.ReasonAllowed, Action: standing.ActionChannelPublish, Resource: chRef, Actor: actor, PolicyVersion: "org-7", ACLVersion: "acl-7"},
	}
	for _, extra := range []model.Actor{tApp, tOwner} {
		if extra != actor {
			decs = append(decs, standing.Decision{Effect: standing.EffectAllow, Reason: standing.ReasonAllowed, Action: standing.ActionChannelRead, Resource: chRef, Actor: extra, PolicyVersion: "org-7", ACLVersion: "acl-7"})
		}
	}
	cand := func(a model.Actor) policy.CandidateFacts {
		return policy.CandidateFacts{Member: model.MemberFacts{Bound: b, Actor: a, Active: true, Role: standing.OrganizationRoleMember}, Membership: standing.ChannelMembershipFacts{TenantID: "t1", ChannelID: "ch-1", Actor: a, Current: true, IntervalID: "int-7", Role: standing.ChannelRoleMember}, SourceEntitled: true, AuthorityAvailable: true, Capabilities: tCaps, Scope: tScope}
	}
	actB := runB
	if kind == model.ResourceApproval {
		actB = appB
	}
	act := policy.ActionBinding{Bound: actB, ActionID: "act-1", ActionVersion: "1", AdapterID: "noop/1", Operation: "noop", Commitment: tCommit, Capabilities: tCaps, Scope: tScope, ApprovalScope: policy.ApprovalScopeOnce}
	el := []policy.EligibleApprover{{Actor: tApp, TaskRole: policy.RoleApprover}}
	snap := policy.ApprovalSnapshot{Bound: runB, ActionID: "act-1", ActionVersion: "1", Commitment: tCommit, PolicyRevision: "pol-7", Eligible: el}
	return env{
		p:   model.Principal{Route: policy.RouteHuman, Tenant: "t1", Actor: actor, Device: "dev-1", SessionGeneration: 7, Audience: model.AudienceHumanSession, ExpiresAt: tNow.Add(time.Hour)},
		req: model.Request{Action: action, Purpose: model.PurposeOperation, ParentKind: model.ParentChannel, Resource: model.ResourceRef{Kind: kind, ID: map[model.ResourceKind]string{model.ResourceChannel: "ch-1", model.ResourceTask: "task-1", model.ResourceRun: "run-1", model.ResourceApproval: "app-1"}[kind]}},
		f: policy.Facts{
			Core: model.Facts{
				Snapshot: tSnap, ObservedAt: tNow,
				Device:       model.DeviceFacts{Bound: b, Owner: actor, Device: "dev-1", Current: true},
				Organization: model.OrganizationFacts{Bound: b, Active: true, PolicyVersion: "org-7"},
				Member:       model.MemberFacts{Bound: b, Actor: actor, Active: true, Role: standing.OrganizationRoleMember},
				Lookup:       model.LookupFacts{Bound: model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(lvl)}, Found: true, Resource: model.ResourceRef{Kind: kind, ID: map[model.ResourceKind]string{model.ResourceChannel: "ch-1", model.ResourceTask: "task-1", model.ResourceRun: "run-1", model.ResourceApproval: "app-1"}[kind]}},
				Parent:       model.ParentFacts{Bound: chB, State: standing.ResourceStateActive, ACL: standing.ResourceACLFacts{Resource: chRef, Version: "acl-7", DefaultEffect: standing.ACLEffectAllow}, Membership: mem, Decisions: decs},
				Policy:       model.PolicyFacts{Bound: chB, Profile: model.PolicyProfile, Revision: "pol-7", Deployment: model.DeploymentDedicatedDev, Rules: rules},
				Task:         model.TaskFacts{Bound: model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(model.LevelTask)}, Creator: tOwner, TriggerEvent: "evt-1", ManifestRevision: "man-7", Participants: []model.Participant{{Actor: tOwner, Role: policy.RoleOwner}, {Actor: tAgent, Role: policy.RoleAssignee}, {Actor: tApp, Role: policy.RoleApprover}}},
			},
			Operation: policy.OperationFacts{
				Create:       policy.CreateFacts{DerivedParticipants: []model.Participant{{Actor: actor, Role: policy.RoleOwner}, {Actor: tAgent, Role: policy.RoleAssignee}}},
				Source:       policy.SourceFacts{Bound: chB, EventID: "evt-1", Retained: true, InCurrentInterval: true},
				Target:       policy.TargetFacts{Bound: chB, Enrollment: "enr-1", Device: "dev-rt", RuntimeGeneration: 1, ExpectedRuntimeGeneration: 1, DeviceGeneration: 1, ExpectedDeviceGeneration: 1, Agent: tAgent, AgentEnabled: true, Operator: actor, OperatorMemberActive: true, OperatorOrgRole: standing.OrganizationRoleMember, DeviceCurrent: true, PermittedByPolicy: true, Online: true},
				Delegation:   policy.DelegationFacts{Bound: model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(map[model.Action]model.Level{policy.TaskCreate: model.LevelChannel, policy.RunStart: model.LevelTask}[action])}, Initiator: actor, Agent: tAgent, Current: true, InitiatorAuthorityCurrent: true, ExpiresAt: tNow.Add(time.Hour), ConfiguredSyntheticToolID: "noop-tool", PolicyCeiling: ceil, InitiatorCeiling: ceil, AgentCeiling: ceil, ResourceCeiling: ceil},
				ScopeRequest: policy.ScopeRequest{Capabilities: tCaps, Scope: tScope, ExpiresAt: tNow.Add(10 * time.Minute), ActionAdapter: "noop/1", ArgumentsEmpty: true},
				Runtime:      policy.RuntimeFacts{Bound: runB, Verified: true, AssignedAgent: tAgent, AssignedRun: "run-1", ExecutionOwner: "enr-1", RuntimeGeneration: 1, AgentMemberCurrent: true, OperatorMemberCurrent: true, OperatorOrgRole: standing.OrganizationRoleMember, LeaseCurrent: true, FenceCurrent: true},
				Grant:        policy.GrantFacts{Bound: runB, Present: true, State: policy.GrantStateActive, SignatureValid: true, ExpiresAt: tNow.Add(10 * time.Minute)},
			},
			Eligibility: policy.EligibilityInput{PolicyCeiling: policy.PolicyCeiling{Available: true, Capabilities: tCaps, Scope: tScope}, Candidates: map[model.Actor]policy.CandidateFacts{tApp: cand(tApp), tOwner: cand(tOwner)}},
			Approval:    policy.ApprovalInput{Action: act, Stored: policy.StoredApproval{Bound: appB, Action: act, Snapshot: snap, Status: policy.ApprovalPending, ExpiresAt: tNow.Add(time.Hour)}, Approved: true, Scope: policy.ApprovalScopeOnce},
		},
	}
}

func newRuntimeEnv(action model.Action) env {
	e := newEnv(action, model.ResourceRun, tAgent)
	e.p.Route, e.p.Operator, e.p.Audience, e.p.Enrollment, e.p.RuntimeGeneration = policy.RouteAssignedRuntime, tOwner, model.AudienceRuntimeControl, "enr-1", 1
	e.f.Core.Device.Owner = tOwner
	e.f.Operation.Delegation.Bound.Ancestry, e.f.Operation.Delegation.Initiator = tAnc.Truncate(model.LevelRun), tOwner
	e.f.Operation.Target.Operator = tOwner
	return e
}

func TestAuthorizeAllTenActions(t *testing.T) {
	var ev policy.Interface = policy.NewEvaluator()
	cases := []struct {
		name string
		e    env
	}{
		{"task.create", newEnv(policy.TaskCreate, model.ResourceChannel, tOwner)},
		{"task.read", newEnv(policy.TaskRead, model.ResourceTask, tReader)},
		{"run.start", newEnv(policy.RunStart, model.ResourceTask, tOwner)},
		{"run.read", newEnv(policy.RunRead, model.ResourceRun, tReader)},
		{"run.control", newEnv(policy.RunControl, model.ResourceRun, tOwner)},
		{"approval.read", newEnv(policy.ApprovalRead, model.ResourceApproval, tReader)},
		{"approval.request", newRuntimeEnv(policy.ApprovalRequest)},
		{"approval.decide", newEnv(policy.ApprovalDecide, model.ResourceApproval, tApp)},
		{"approval.revoke", newEnv(policy.ApprovalRevoke, model.ResourceApproval, tApp)},
		{"run.report", newRuntimeEnv(policy.RunReport)},
	}
	wantRev := policy.Revisions{Snapshot: tSnap, OrganizationPolicyVersion: "org-7", ParentACLVersion: "acl-7", ParentIntervalID: "int-7", PolicyRevision: "pol-7", ManifestRevision: "man-7"}
	for _, tc := range cases {
		d, err := ev.AuthorizeTaskControl(context.Background(), tc.e.p, tc.e.req, tc.e.f)
		if err != nil || !d.Allowed || d.Refusal.Refused() || d.Action != tc.e.req.Action || d.EffectiveAction != tc.e.req.Action || d.Revisions != wantRev {
			t.Fatalf("%s: got (%+v, %v)", tc.name, d, err)
		}
		if tc.e.req.Action == policy.ApprovalRequest && len(d.ApprovalSnapshot.Eligible) != 1 {
			t.Fatalf("expected snapshot eligible on request, got %+v", d.ApprovalSnapshot)
		}
		if tc.e.req.Action == policy.ApprovalDecide && (d.Decider == nil || d.Decider.Actor != tApp) {
			t.Fatalf("expected decider %+v, got %+v", tApp, d.Decider)
		}
	}
}

func TestAuthorizeRefusalLayersAndApprovalSync(t *testing.T) {
	ev := policy.NewEvaluator()
	cases := []struct {
		name   string
		mod    func() env
		reason model.Reason
		status model.Status
		code   model.Code
	}{
		{"binding-unauth", func() env { e := newEnv(policy.TaskRead, model.ResourceTask, tReader); e.p.Actor.ID = ""; return e }, "authentication-required", model.StatusUnauthenticated, ""},
		{"operation-archived-create", func() env {
			e := newEnv(policy.TaskCreate, model.ResourceChannel, tOwner)
			e.f.Core.Parent.State = standing.ResourceStateArchived
			return e
		}, "parent-state-denied", model.StatusPermissionDenied, model.CodePermissionDenied},
		{"approval-sync-archived-approve", func() env {
			e := newEnv(policy.ApprovalDecide, model.ResourceApproval, tApp)
			e.f.Core.Parent.State, e.f.Approval.Approved = standing.ResourceStateArchived, true
			return e
		}, "parent-state-denied", model.StatusPermissionDenied, model.CodePermissionDenied},
		{"runtime-lease-lost", func() env {
			e := newRuntimeEnv(policy.RunReport)
			e.f.Operation.Runtime.LeaseCurrent = false
			return e
		}, "lease-lost", model.StatusFailedPrecondition, model.CodeLeaseLost},
		{"request-empty-eligible", func() env {
			e := newRuntimeEnv(policy.ApprovalRequest)
			e.f.Core.Policy.Rules[policy.ApprovalDecide] = model.PolicyRule{}
			return e
		}, "approver-current-denied", model.StatusPermissionDenied, model.CodePermissionDenied},
		{"decide-not-in-snapshot", func() env {
			e := newEnv(policy.ApprovalDecide, model.ResourceApproval, tApp)
			e.f.Approval.Stored.Snapshot.Eligible = nil
			return e
		}, "approver-snapshot-denied", model.StatusPermissionDenied, model.CodePermissionDenied},
		{"decide-time-bounded", func() env {
			e := newEnv(policy.ApprovalDecide, model.ResourceApproval, tApp)
			e.f.Approval.Scope = "TIME_BOUNDED"
			return e
		}, "unsupported-mode", model.StatusUnimplemented, ""},
	}
	for _, tc := range cases {
		e := tc.mod()
		d, err := ev.AuthorizeTaskControl(context.Background(), e.p, e.req, e.f)
		if err != nil || d.Allowed || d.Refusal != (model.Refusal{Reason: tc.reason, Status: tc.status, Code: tc.code}) {
			t.Fatalf("%s: got (%+v, %v)", tc.name, d, err)
		}
	}
	e := newEnv(policy.ApprovalDecide, model.ResourceApproval, tApp)
	e.f.Core.Parent.State, e.f.Operation.Approved, e.f.Approval.Approved = standing.ResourceStateArchived, true, false
	if d, err := ev.AuthorizeTaskControl(context.Background(), e.p, e.req, e.f); err != nil || !d.Allowed {
		t.Fatalf("archived rejection should sync Approval.Approved=false over Operation.Approved=true, got (%+v, %v)", d, err)
	}
}

func TestReceiptRecoveryAndFallback(t *testing.T) {
	ev := policy.NewEvaluator()
	mk := func(actor model.Actor, committed bool) env {
		e := newEnv(policy.RunStart, model.ResourceTask, actor)
		e.req.Purpose, e.req.RPC, e.req.RequestDigest = model.PurposeOwnReceiptRead, "TaskService.StartRun", [32]byte{9}
		e.f.Core.Receipt = model.ReceiptFacts{Bound: model.Bound{Snapshot: tSnap, Tenant: "t1"}, Committed: committed, Action: policy.RunStart, Resource: e.req.Resource, Result: model.ResourceRef{Kind: model.ResourceRun, ID: "run-9"}, RequestDigest: [32]byte{9}, Namespace: model.ReceiptNamespace{Actor: actor, Device: "dev-1", RPC: "TaskService.StartRun"}}
		return e
	}
	okEnv := mk(tOwner, true)
	d, err := ev.AuthorizeTaskControl(context.Background(), okEnv.p, okEnv.req, okEnv.f)
	if err != nil || !d.Allowed || !d.ReceiptRecovery || d.EffectiveAction != policy.RunRead || d.ResultResource.ID != "run-9" || d.Decider != nil || len(d.ApprovalSnapshot.Eligible) != 0 {
		t.Fatalf("receipt ok: got (%+v, %v)", d, err)
	}
	ns := mk(tOwner, true)
	ns.f.Core.Receipt.Namespace.Device = "other"
	if d, _ := ev.AuthorizeTaskControl(context.Background(), ns.p, ns.req, ns.f); d.Allowed || d.Refusal.Status != model.StatusPermissionDenied {
		t.Fatalf("foreign receipt ns: got %+v", d)
	}
	dig := mk(tOwner, true)
	dig.req.RequestDigest = [32]byte{8}
	if d, _ := ev.AuthorizeTaskControl(context.Background(), dig.p, dig.req, dig.f); d.Allowed || d.Refusal.Code != model.CodeIdempotencyConflict {
		t.Fatalf("digest mismatch: got %+v", d)
	}
	miss := mk(tReader, false)
	if d, _ := ev.AuthorizeTaskControl(context.Background(), miss.p, miss.req, miss.f); d.Allowed || d.Refusal.Reason != "task-role-denied" {
		t.Fatalf("missing receipt must run full op rules: got %+v", d)
	}
}

func TestEligibilityAndCancellation(t *testing.T) {
	ev := policy.NewEvaluator()
	e := newEnv(policy.ApprovalRequest, model.ResourceRun, tAgent)
	ef := policy.EligibilityFacts{Scope: model.Bound{Snapshot: tSnap, Tenant: "t1", Ancestry: tAnc.Truncate(model.LevelRun)}, ObservedAt: tNow, Organization: e.f.Core.Organization, Parent: e.f.Core.Parent, Policy: e.f.Core.Policy, Task: e.f.Core.Task, PolicyCeiling: e.f.Eligibility.PolicyCeiling, Candidates: e.f.Eligibility.Candidates}
	ed, err := ev.CurrentApprovalEligibility(context.Background(), e.f.Approval.Action, ef)
	if err != nil || ed.Refusal.Refused() || len(ed.Eligible) != 1 || ed.Eligible[0].Actor != tApp {
		t.Fatalf("eligibility ok: got (%+v, %v)", ed, err)
	}
	delete(ef.Candidates, tApp)
	if ed, err := ev.CurrentApprovalEligibility(context.Background(), e.f.Approval.Action, ef); err != nil || ed.Refusal.Status != model.StatusUnavailable || len(ed.Eligible) != 0 {
		t.Fatalf("eligibility missing candidate: got (%+v, %v)", ed, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if d, err := ev.AuthorizeTaskControl(ctx, e.p, e.req, e.f); !errors.Is(err, context.Canceled) || d.Allowed {
		t.Fatalf("cancelled auth: got (%+v, %v)", d, err)
	}
	if ed, err := ev.CurrentApprovalEligibility(ctx, e.f.Approval.Action, ef); !errors.Is(err, context.Canceled) || len(ed.Eligible) != 0 {
		t.Fatalf("cancelled eligibility: got (%+v, %v)", ed, err)
	}
}
