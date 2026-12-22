package contracttest

import (
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/capability/grantpolicy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
)

var (
	noopCaps  = []grantpolicy.Capability{grantpolicy.CapabilityActionExecute}
	noopScope = grantpolicy.ResourceScope{ChannelIDs: []string{baseAnc.Channel}, ToolIDs: []string{"noop-tool"}}
)

func decodeOpsAndApproval(sc Scenario, p model.Principal, req model.Request, core model.Facts, obs time.Time) (policy.OperationFacts, policy.EligibilityInput, policy.ApprovalInput) {
	chB := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelChannel)}
	runB := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelRun)}
	ceil := policy.AuthorityCeiling{Capabilities: []grantpolicy.Capability{grantpolicy.CapabilityMessageRead, grantpolicy.CapabilityActionExecute}, Scope: grantpolicy.ResourceScope{ChannelIDs: []string{baseAnc.Channel}, EventIDs: []string{"evt-1"}, ThreadIDs: []string{"thr-1"}, ToolIDs: []string{"noop-tool"}}, NotAfter: obs.Add(time.Hour)}
	tgtB := chB
	if !sc.Bool("target.factsAvailable") {
		tgtB.Snapshot.TransactionID = ""
	}
	delLvl := map[model.Action]model.Level{policy.TaskCreate: model.LevelChannel, policy.RunStart: model.LevelTask}[req.Action]
	if p.Route == policy.RouteAssignedRuntime {
		delLvl = model.LevelRun
	}
	delInit := p.Actor
	if p.Route == policy.RouteAssignedRuntime {
		delInit = humanOwn
	}
	expReq := obs.Add(10 * time.Minute)
	if !sc.Bool("delegation.requestFits") {
		expReq = ceil.NotAfter.Add(time.Second)
	}
	assignedRun := baseAnc.Run
	if !sc.Bool("runtime.runAssigned") {
		assignedRun = "other-run"
	}
	execOwner := p.Enrollment
	if !sc.Bool("runtime.ownerMatches") {
		execOwner = "other-owner"
	}
	rtAgent := p.Actor
	if !sc.Bool("runtime.agentMatches") {
		rtAgent = model.Actor{Type: p.Actor.Type, ID: "other-agent"}
	}
	op := policy.OperationFacts{
		Create:       decodeCreate(sc, p),
		Source:       policy.SourceFacts{Bound: chB, EventID: "evt-1", Retained: sc.Bool("source.retained"), InCurrentInterval: sc.Bool("source.inCurrentInterval"), HistorySharingCurrent: sc.Bool("source.historySharingCurrent")},
		Target:       policy.TargetFacts{Bound: tgtB, Enrollment: "enroll-1", Device: "dev-rt", RuntimeGeneration: 1, ExpectedRuntimeGeneration: 1, DeviceGeneration: 1, ExpectedDeviceGeneration: 1, Agent: agentA, AgentEnabled: sc.Bool("target.agentEnabled"), Operator: humanOwn, OperatorMemberActive: true, OperatorOrgRole: standing.OrganizationRoleMember, DeviceCurrent: sc.Bool("target.deviceCurrent"), PermittedByPolicy: sc.Bool("target.bindingMatches"), Online: sc.Bool("target.online")},
		Delegation:   policy.DelegationFacts{Bound: model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(delLvl)}, Initiator: delInit, Agent: agentA, Current: sc.Bool("delegation.current"), InitiatorAuthorityCurrent: sc.Bool("delegation.initiatorAuthorityCurrent"), ExpiresAt: obs.Add(time.Hour), ConfiguredSyntheticToolID: "noop-tool", PolicyCeiling: ceil, InitiatorCeiling: ceil, AgentCeiling: ceil, ResourceCeiling: ceil},
		ScopeRequest: policy.ScopeRequest{Capabilities: noopCaps, Scope: noopScope, ExpiresAt: expReq, ActionAdapter: "noop/1", ArgumentsEmpty: true},
		Runtime:      policy.RuntimeFacts{Bound: runB, Verified: sc.Bool("runtime.verified"), AssignedAgent: rtAgent, AssignedRun: assignedRun, ExecutionOwner: execOwner, RuntimeGeneration: 1, AgentMemberCurrent: sc.Bool("runtime.agentMemberCurrent"), OperatorMemberCurrent: sc.Bool("runtime.operatorMemberCurrent"), OperatorOrgRole: orgRole(sc.Str("runtime.operatorOrganizationRole")), LeaseCurrent: sc.Bool("runtime.leaseCurrent"), FenceCurrent: sc.Bool("runtime.fenceCurrent")},
		Grant:        policy.GrantFacts{Bound: runB, Present: sc.Bool("grant.present"), State: policy.GrantState(sc.Str("grant.state")), SignatureValid: sc.Bool("grant.signatureValid"), ExpiresAt: obs.Add(10 * time.Minute)},
	}
	el, ap := decodeEligibilityAndApproval(sc, p, req, core, obs)
	return op, el, ap
}

func decodeCreate(sc Scenario, p model.Principal) policy.CreateFacts {
	derived := []model.Participant{{Actor: p.Actor, Role: policy.RoleOwner}, {Actor: agentA, Role: policy.RoleAssignee}}
	parts := derived
	if sc.Int("request.participantCount") > 16 {
		parts = make([]model.Participant, sc.Int("request.participantCount"))
	} else if sc.Bool("request.duplicateActorRole") {
		parts = append(append([]model.Participant(nil), derived...), model.Participant{Actor: p.Actor, Role: policy.RoleApprover})
	} else if sc.Bool("request.extraOwner") {
		parts = append(append([]model.Participant(nil), derived...), model.Participant{Actor: humanA, Role: policy.RoleOwner})
	} else if sc.Bool("request.participantsNonempty") && !sc.Bool("request.participantsMatchDerived") {
		parts = append(append([]model.Participant(nil), derived...), model.Participant{Actor: humanA, Role: policy.RoleApprover})
	} else if !sc.Bool("request.participantsNonempty") {
		parts = nil
	}
	return policy.CreateFacts{AdditionalReferences: sc.Bool("request.additionalReferences"), HasParticipantTimestamps: sc.Bool("request.participantTimestamp"), Participants: parts, DerivedParticipants: derived}
}

func decodeEligibilityAndApproval(sc Scenario, p model.Principal, req model.Request, core model.Facts, obs time.Time) (policy.EligibilityInput, policy.ApprovalInput) {
	actLvl := model.LevelRun
	if req.Action == policy.ApprovalDecide || req.Action == policy.ApprovalRevoke {
		actLvl = model.LevelApproval
	}
	actB := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(actLvl)}
	runB := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelRun)}
	tb := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant}
	candScope := noopScope
	if !sc.Bool("approval.resourceAuthorityCurrent") {
		candScope = grantpolicy.ResourceScope{}
	}
	mkCand := func(a model.Actor, orgR standing.OrganizationRole, chR standing.ChannelRole) policy.CandidateFacts {
		return policy.CandidateFacts{Member: model.MemberFacts{Bound: tb, Actor: a, Active: true, Role: orgR}, Membership: standing.ChannelMembershipFacts{TenantID: p.Tenant, ChannelID: baseAnc.Channel, Actor: a, Current: true, IntervalID: sc.Str("parent.intervalId"), Role: chR}, SourceEntitled: true, AuthorityAvailable: true, Capabilities: noopCaps, Scope: candScope}
	}
	cands := map[model.Actor]policy.CandidateFacts{
		humanA:   mkCand(humanA, orgRole(sc.Str("organization.role")), chanRole(sc.Str("parent.role"))),
		humanOwn: mkCand(humanOwn, orgRole(sc.Str("organization.role")), chanRole(sc.Str("parent.role"))),
	}
	if sc.Has("approval.eligibleCount") && sc.Int("approval.eligibleCount") == 0 {
		delete(core.Policy.Rules, policy.ApprovalDecide)
	}
	el := policy.EligibilityInput{PolicyCeiling: policy.PolicyCeiling{Available: true, Capabilities: noopCaps, Scope: noopScope}, Candidates: cands}
	if !sc.Bool("approval.currentEligible") && (req.Action == policy.ApprovalDecide || req.Action == policy.ApprovalRevoke) {
		r := core.Policy.Rules[req.Action]
		r.Roles = nil
		core.Policy.Rules[req.Action] = r
	}
	var snapEl []policy.EligibleApprover
	callerRole := model.TaskRole(sc.Str("task.role"))
	if sc.Bool("approval.snapshotIncludesCaller") && (callerRole == policy.RoleApprover || callerRole == policy.RoleOwner) {
		snapEl = []policy.EligibleApprover{{Actor: p.Actor, TaskRole: callerRole}}
	}
	exp := obs.Add(time.Hour)
	if !sc.Bool("approval.unexpired") {
		exp = obs.Add(-time.Second)
	}
	act := policy.ActionBinding{Bound: actB, ActionID: "act-1", ActionVersion: "1", AdapterID: "noop/1", Operation: "noop", Commitment: defDig, Capabilities: noopCaps, Scope: noopScope, ApprovalScope: policy.ApprovalScopeOnce}
	snap := policy.ApprovalSnapshot{Bound: runB, ActionID: "act-1", ActionVersion: "1", Commitment: defDig, PolicyRevision: sc.Str("policy.revision"), Eligible: snapEl}
	ap := policy.ApprovalInput{Action: act, Stored: policy.StoredApproval{Bound: actB, Action: act, Snapshot: snap, Status: policy.ApprovalPending, ExpiresAt: exp}, Approved: sc.Bool("request.approved"), Scope: policy.ApprovalScope(sc.Str("request.approvalScope"))}
	return el, ap
}

// BuildProtectedUseEligibility builds eligibility inputs for #365 overlap rows.
func BuildProtectedUseEligibility(sc Scenario) (policy.ActionBinding, policy.EligibilityFacts) {
	p, _, f := DecodeScenario(sc)
	f.Approval.Action.Bound = model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelRun)}
	if sc.Has("approval.eligibilityFactsAvailable") && !sc.Bool("approval.eligibilityFactsAvailable") {
		delete(f.Eligibility.Candidates, humanA)
	}
	if sc.Str("approval.decidingHumanRole") == string(policy.RoleOwner) {
		f.Core.Task.Participants = []model.Participant{{Actor: humanOwn, Role: policy.RoleOwner}, {Actor: agentA, Role: policy.RoleAssignee}}
	}
	if sc.Has("approval.currentEligible") && !sc.Bool("approval.currentEligible") {
		r := f.Core.Policy.Rules[policy.ApprovalDecide]
		r.Roles = nil
		f.Core.Policy.Rules[policy.ApprovalDecide] = r
	}
	if sc.Bool("approval.grantedScopeEmpty") {
		f.Approval.Action.Scope = grantpolicy.ResourceScope{}
	}
	if sc.Has("approval.decidingHumanRole") && sc.Str("approval.decidingHumanRole") != string(policy.RoleOwner) {
		f.Core.Task.Participants = append(f.Core.Task.Participants, model.Participant{Actor: humanA, Role: policy.RoleApprover})
	}
	return f.Approval.Action, policy.EligibilityFacts{
		Scope:         model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelRun)},
		ObservedAt:    f.Core.ObservedAt,
		Organization:  f.Core.Organization,
		Parent:        f.Core.Parent,
		Policy:        f.Core.Policy,
		Task:          f.Core.Task,
		PolicyCeiling: f.Eligibility.PolicyCeiling,
		Candidates:    f.Eligibility.Candidates,
	}
}

func actorForID(id string) model.Actor {
	if id == humanOwn.ID {
		return humanOwn
	}
	if id == agentA.ID {
		return agentA
	}
	return humanA
}

func aclEffect(v string) standing.ACLEffect {
	if v == "allow" {
		return standing.ACLEffectAllow
	}
	return standing.ACLEffectDeny
}

func orgRole(v string) standing.OrganizationRole {
	m := map[string]standing.OrganizationRole{"OWNER": standing.OrganizationRoleOwner, "ADMIN": standing.OrganizationRoleAdmin, "SECURITY_ADMIN": standing.OrganizationRoleSecurityAdmin, "MEMBER": standing.OrganizationRoleMember, "GUEST": standing.OrganizationRoleGuest}
	if mapped, ok := m[v]; ok {
		return mapped
	}
	return standing.OrganizationRole(v)
}

func chanRole(v string) standing.ChannelRole {
	m := map[string]standing.ChannelRole{"OWNER": standing.ChannelRoleOwner, "MODERATOR": standing.ChannelRoleModerator, "MEMBER": standing.ChannelRoleMember, "GUEST": standing.ChannelRoleGuest, "NONE": standing.ChannelRoleNone}
	if mapped, ok := m[v]; ok {
		return mapped
	}
	return standing.ChannelRole(v)
}

func rolesForAction(sc Scenario, act model.Action) []model.TaskRole {
	key := map[model.Action]string{
		policy.RunStart:       "policy.startRoles",
		policy.RunControl:     "policy.controlRoles",
		policy.ApprovalDecide: "policy.approvalRoles",
		policy.ApprovalRevoke: "policy.approvalRoles",
	}[act]
	if key == "" {
		return []model.TaskRole{policy.RoleOwner, policy.RoleApprover, policy.RoleObserver, policy.RoleAssignee}
	}
	raw := sc.StrSlice(key)
	out := make([]model.TaskRole, len(raw))
	for i, r := range raw {
		out[i] = model.TaskRole(r)
	}
	return out
}

func defaultMerged(override map[string]any) map[string]any {
	m := map[string]any{
		"clock.now": "2030-01-01T00:00:00Z", "principal.authenticated": true, "principal.actor": humanA.ID,
		"principal.tenant": "synthetic-tenant", "principal.device": "synthetic-device", "principal.sessionGeneration": "7",
		"principal.sessionUnexpired": true, "principal.deviceCurrent": true, "principal.route": "human",
		"request.purpose": "operation", "request.parentKind": "channel", "request.valid": true,
		"request.approvalScope": "ONCE", "request.approved": true, "request.participantsMatchDerived": true,
		"facts.available": true, "facts.tenantMatches": true, "facts.actorMatches": true, "facts.resourceMatches": true, "facts.transactionCurrent": true,
		"lookup.exists": true, "lookup.existsInAuthenticatedTenant": true, "lookup.requestedChildBindingMatches": true,
		"organization.active": true, "organization.memberActive": true, "organization.role": "MEMBER",
		"parent.state": "active", "parent.membershipCurrent": true, "parent.intervalId": "7", "parent.role": "MEMBER",
		"parent.aclRevision": "7", "parent.aclDefault": "allow", "parent.decisionBindingCurrent": true, "parent.read": true, "parent.publish": true,
		"policy.available": true, "policy.profile": "task-control-auth/1", "policy.revision": "7", "policy.scopeMatches": true,
		"policy.deploymentClass": "dedicated-dev", "policy.readAudience": "channel_readers",
		"policy.enabledActions": []any{"task.create", "task.read", "run.start", "run.read", "run.control", "approval.read", "approval.request", "approval.decide", "approval.revoke", "run.report"},
		"policy.startRoles":     []any{"OWNER"}, "policy.controlRoles": []any{"OWNER", "OBSERVER", "APPROVER"}, "policy.approvalRoles": []any{"APPROVER"},
		"source.retained": true, "source.inCurrentInterval": true,
		"target.factsAvailable": true, "target.bindingMatches": true, "target.agentEnabled": true, "target.deviceCurrent": true, "target.online": true,
		"delegation.current": true, "delegation.initiatorAuthorityCurrent": true, "delegation.requestFits": true,
		"runtime.agentMatches": true, "runtime.agentMemberCurrent": true, "runtime.operatorMemberCurrent": true, "runtime.operatorOrganizationRole": "MEMBER",
		"runtime.ownerMatches": true, "runtime.runAssigned": true, "runtime.leaseCurrent": true, "runtime.fenceCurrent": true,
		"grant.present": true, "grant.state": "ACTIVE", "grant.signatureValid": true,
		"approval.snapshotIncludesCaller": true, "approval.currentEligible": true, "approval.resourceAuthorityCurrent": true, "approval.unexpired": true,
	}
	for k, v := range override {
		m[k] = v
	}
	return m
}
