package contracttest

import (
	"slices"
	"strconv"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
	"github.com/monkeylabx/threadline/services/internal/rpcmiddleware"
)

var (
	baseObs     = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	baseSnap    = model.Snapshot{TransactionID: "tx-7", Revision: 7}
	humanA      = model.Actor{Type: rpcmiddleware.ActorTypeHuman, ID: "synthetic-human-a"}
	humanOwn    = model.Actor{Type: rpcmiddleware.ActorTypeHuman, ID: "synthetic-human-owner"}
	agentA      = model.Actor{Type: rpcmiddleware.ActorTypeAgent, ID: "synthetic-agent-a"}
	baseAnc     = model.Ancestry{Channel: "synthetic-channel", Task: "synthetic-task", Run: "synthetic-run", Approval: "synthetic-approval"}
	defDig      = [32]byte{7, 7, 7}
	actionKinds = map[model.Action]model.ResourceKind{
		policy.TaskCreate: model.ResourceChannel, policy.TaskRead: model.ResourceTask, policy.RunStart: model.ResourceTask,
		policy.RunRead: model.ResourceRun, policy.RunControl: model.ResourceRun, policy.ApprovalRead: model.ResourceApproval,
		policy.ApprovalRequest: model.ResourceRun, policy.ApprovalDecide: model.ResourceApproval, policy.ApprovalRevoke: model.ResourceApproval, policy.RunReport: model.ResourceRun,
	}
	kindLevels = map[model.ResourceKind]model.Level{model.ResourceChannel: model.LevelChannel, model.ResourceTask: model.LevelTask, model.ResourceRun: model.LevelRun, model.ResourceApproval: model.LevelApproval}
	kindIDs    = map[model.ResourceKind]string{model.ResourceChannel: baseAnc.Channel, model.ResourceTask: baseAnc.Task, model.ResourceRun: baseAnc.Run, model.ResourceApproval: baseAnc.Approval}
)

// DecodeScenario translates one merged Scenario into typed policy inputs.
func DecodeScenario(sc Scenario) (model.Principal, model.Request, policy.Facts) {
	obs := sc.Time("clock.now", baseObs)
	p := decodePrincipal(sc, obs)
	req := decodeRequest(sc)
	core := decodeCoreFacts(sc, p, req, obs)
	op, el, ap := decodeOpsAndApproval(sc, p, req, core, obs)
	return p, req, policy.Facts{Core: core, Operation: op, Eligibility: el, Approval: ap}
}

// BuildCeilingCase builds a valid request for one decisions.json matrix cell.
func BuildCeilingCase(row CeilingRow, action model.Action) (model.Principal, model.Request, policy.Facts) {
	given := map[string]any{
		"principal.route":                row.Route,
		"task.role":                      row.TaskRole,
		"organization.role":              row.Tier,
		"parent.role":                    row.Tier,
		"runtime.verified":               row.Route == string(policy.RouteAssignedRuntime),
		"parent.agentRead":               true,
		"parent.operatorRead":            true,
		"policy.allowOwnerSelfApproval":  row.DevSelfException,
		"policy.configuredOwnerApprover": row.DevSelfException,
	}
	if row.DevSelfException {
		given["policy.approvalRoles"], given["principal.actor"] = []any{"APPROVER", "OWNER"}, humanOwn.ID
	} else if row.TaskRole == string(policy.RoleOwner) {
		given["principal.actor"] = humanOwn.ID
	}
	return DecodeScenario(Scenario{ID: row.ID + "-" + string(action), Action: string(action), Merged: defaultMerged(given)})
}

func decodePrincipal(sc Scenario, obs time.Time) model.Principal {
	route := model.Route(sc.Str("principal.route"))
	actor := actorForID(sc.Str("principal.actor"))
	aud := model.AudienceHumanSession
	if sc.Str("principal.credentialAudience") != "human" && route == policy.RouteAssignedRuntime {
		aud = model.AudienceRuntimeControl
	}
	var op model.Actor
	var enr string
	var rtGen uint64
	if route == policy.RouteAssignedRuntime {
		actor, op, enr, rtGen = agentA, humanOwn, "enroll-1", 1
		if sc.Str("task.role") == string(policy.RoleOwner) {
			actor = humanOwn
		}
	}
	if route == "bare-agent" {
		actor = agentA
	}
	if !sc.Bool("principal.authenticated") {
		actor.ID = ""
	}
	exp := obs.Add(time.Hour)
	if !sc.Bool("principal.sessionUnexpired") {
		exp = obs.Add(-time.Second)
	}
	gen, _ := strconv.ParseUint(sc.Str("principal.sessionGeneration"), 10, 64)
	return model.Principal{Route: route, Tenant: sc.Str("principal.tenant"), Actor: actor, Device: sc.Str("principal.device"), SessionGeneration: gen, Audience: aud, ExpiresAt: exp, Operator: op, Enrollment: enr, RuntimeGeneration: rtGen}
}

func decodeRequest(sc Scenario) model.Request {
	act := model.Action(sc.Action)
	kind, ok := actionKinds[act]
	if !ok {
		kind = model.ResourceTask
	}
	resID := kindIDs[kind]
	if !sc.Bool("request.valid") {
		resID = ""
	}
	anc := model.Ancestry{}
	if !sc.Bool("lookup.requestedChildBindingMatches") {
		anc.Channel = "other-channel"
	}
	rpc := ""
	if sc.Str("request.purpose") == string(model.PurposeOwnReceiptRead) {
		rpc = "TaskService." + string(act)
	}
	return model.Request{
		Action: act, Purpose: model.Purpose(sc.Str("request.purpose")),
		ParentKind: model.ParentKind(sc.Str("request.parentKind")),
		Resource:   model.ResourceRef{Kind: kind, ID: resID},
		Ancestry:   anc, RPC: rpc, RequestDigest: defDig,
	}
}

func decodeCoreFacts(sc Scenario, p model.Principal, req model.Request, obs time.Time) model.Facts {
	tenant := p.Tenant
	if !sc.Bool("facts.tenantMatches") {
		tenant = "other-tenant"
	}
	snap := baseSnap
	if !sc.Bool("facts.transactionCurrent") {
		snap.Revision = 6
	}
	memActor := p.Actor
	if !sc.Bool("facts.actorMatches") {
		memActor.ID = "other-actor"
	}
	res := req.Resource
	if !sc.Bool("facts.resourceMatches") {
		res.ID = "other-resource"
	}
	lookupTenant := p.Tenant
	if !sc.Bool("lookup.existsInAuthenticatedTenant") {
		lookupTenant = "foreign-tenant"
	}
	tb := model.Bound{Snapshot: baseSnap, Tenant: tenant}
	devB := model.Bound{Snapshot: snap, Tenant: tenant}
	chB := model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelChannel)}
	if !sc.Bool("facts.available") {
		chB.Snapshot.TransactionID = ""
	}
	devOwner := p.Actor
	if p.Route == policy.RouteAssignedRuntime {
		devOwner = p.Operator
	}
	return model.Facts{
		Snapshot: baseSnap, ObservedAt: obs,
		Device:       model.DeviceFacts{Bound: devB, Owner: devOwner, Device: p.Device, Current: sc.Bool("principal.deviceCurrent")},
		Organization: model.OrganizationFacts{Bound: tb, Active: sc.Bool("organization.active"), PolicyVersion: "7"},
		Member:       model.MemberFacts{Bound: tb, Actor: memActor, Active: sc.Bool("organization.memberActive"), Role: orgRole(sc.Str("organization.role"))},
		Lookup:       model.LookupFacts{Bound: model.Bound{Snapshot: baseSnap, Tenant: lookupTenant, Ancestry: baseAnc.Truncate(kindLevels[req.Resource.Kind])}, Found: sc.Bool("lookup.exists"), Resource: res},
		Parent:       decodeParent(sc, p, chB),
		Policy:       decodePolicy(sc, p.Tenant),
		Task:         decodeTask(sc, p),
		Receipt:      decodeReceipt(sc, p, req),
	}
}

func decodeParent(sc Scenario, p model.Principal, chB model.Bound) model.ParentFacts {
	chRef := standing.ResourceRef{TenantID: p.Tenant, Kind: standing.ResourceKindChannel, ID: baseAnc.Channel}
	state := standing.ResourceState(sc.Str("parent.state"))
	aclVer := sc.Str("parent.aclRevision")
	decACL := aclVer
	if !sc.Bool("parent.decisionBindingCurrent") {
		decACL = "6"
	}
	acl := standing.ResourceACLFacts{Resource: chRef, Version: aclVer, DefaultEffect: aclEffect(sc.Str("parent.aclDefault"))}
	if sc.Bool("parent.aclMatchedAllow") {
		acl.Entries = append(acl.Entries, standing.ACLEntry{Actor: p.Actor, Action: standing.ActionChannelRead, Effect: standing.ACLEffectAllow})
	}
	if sc.Bool("parent.aclMatchedDeny") {
		acl.Entries = append(acl.Entries, standing.ACLEntry{Actor: p.Actor, Action: standing.ActionChannelRead, Effect: standing.ACLEffectDeny})
	}
	decs := buildDecisions(sc, p, chRef, decACL)
	return model.ParentFacts{
		Bound: chB, State: state, ACL: acl, Decisions: decs,
		Membership: standing.ChannelMembershipFacts{TenantID: p.Tenant, ChannelID: baseAnc.Channel, Actor: p.Actor, Current: sc.Bool("parent.membershipCurrent"), IntervalID: sc.Str("parent.intervalId"), Role: chanRole(sc.Str("parent.role"))},
	}
}

func buildDecisions(sc Scenario, p model.Principal, chRef standing.ResourceRef, aclVer string) []standing.Decision {
	readEff := standing.EffectDeny
	if (p.Route == policy.RouteAssignedRuntime && sc.Bool("parent.agentRead")) || (p.Route != policy.RouteAssignedRuntime && sc.Bool("parent.read")) {
		readEff = standing.EffectAllow
	}
	pubEff := standing.EffectDeny
	if sc.Bool("parent.publish") {
		pubEff = standing.EffectAllow
	}
	decs := []standing.Decision{
		{Effect: readEff, Action: standing.ActionChannelRead, Resource: chRef, Actor: p.Actor, PolicyVersion: "7", ACLVersion: aclVer},
		{Effect: pubEff, Action: standing.ActionChannelPublish, Resource: chRef, Actor: p.Actor, PolicyVersion: "7", ACLVersion: aclVer},
	}
	if p.Route == policy.RouteAssignedRuntime && p.Operator != p.Actor {
		opEff := standing.EffectDeny
		if sc.Bool("parent.operatorRead") {
			opEff = standing.EffectAllow
		}
		decs = append(decs, standing.Decision{Effect: opEff, Action: standing.ActionChannelRead, Resource: chRef, Actor: p.Operator, PolicyVersion: "7", ACLVersion: aclVer})
	}
	for _, extra := range []model.Actor{humanA, humanOwn} {
		if !slices.ContainsFunc(decs, func(d standing.Decision) bool { return d.Actor == extra && d.Action == standing.ActionChannelRead }) {
			decs = append(decs, standing.Decision{Effect: standing.EffectAllow, Action: standing.ActionChannelRead, Resource: chRef, Actor: extra, PolicyVersion: "7", ACLVersion: aclVer})
		}
	}
	return decs
}

func decodePolicy(sc Scenario, tenant string) model.PolicyFacts {
	polB := model.Bound{Snapshot: baseSnap, Tenant: tenant, Ancestry: baseAnc.Truncate(model.LevelChannel)}
	if !sc.Bool("policy.available") {
		polB.Snapshot.TransactionID = ""
	}
	if !sc.Bool("policy.scopeMatches") {
		polB.Ancestry.Channel = "other"
	}
	var auds []model.ReadAudience
	if aud := sc.Str("policy.readAudience"); aud != "" {
		auds = []model.ReadAudience{model.ReadAudience(aud)}
	}
	rules := map[model.Action]model.PolicyRule{}
	for _, a := range sc.StrSlice("policy.enabledActions") {
		act := model.Action(a)
		rules[act] = model.PolicyRule{Audiences: auds, Roles: rolesForAction(sc, act)}
	}
	return model.PolicyFacts{
		Bound: polB, Profile: sc.Str("policy.profile"), Revision: sc.Str("policy.revision"),
		Deployment: sc.Str("policy.deploymentClass"), Rules: rules,
		ActorDenied:             sc.Bool("policy.actorDenied"),
		AllowOwnerSelfApproval:  sc.Bool("policy.allowOwnerSelfApproval"),
		ConfiguredOwnerApprover: sc.Bool("policy.configuredOwnerApprover"),
	}
}

func decodeTask(sc Scenario, p model.Principal) model.TaskFacts {
	parts := []model.Participant{{Actor: humanOwn, Role: policy.RoleOwner}, {Actor: agentA, Role: policy.RoleAssignee}}
	role := model.TaskRole(sc.Str("task.role"))
	if p.Route != policy.RouteAssignedRuntime && p.Actor != humanOwn && p.Actor != agentA && role != policy.RoleNone && role != "" {
		parts = append(parts, model.Participant{Actor: p.Actor, Role: role})
	}
	if p.Route == policy.RouteAssignedRuntime && (sc.Str("task.role") == string(policy.RoleAssignee)) {
		parts = append(parts, model.Participant{Actor: humanA, Role: policy.RoleApprover})
	}
	return model.TaskFacts{
		Bound:   model.Bound{Snapshot: baseSnap, Tenant: p.Tenant, Ancestry: baseAnc.Truncate(model.LevelTask)},
		Creator: humanOwn, TriggerEvent: "evt-1", ManifestRevision: "7", Participants: parts,
	}
}

func decodeReceipt(sc Scenario, p model.Principal, req model.Request) model.ReceiptFacts {
	if req.Purpose != model.PurposeOwnReceiptRead {
		return model.ReceiptFacts{}
	}
	ns := model.ReceiptNamespace{Actor: p.Actor, Device: p.Device, RPC: req.RPC}
	if p.Route == policy.RouteAssignedRuntime {
		ns.Enrollment, ns.RuntimeGeneration, ns.Run = p.Enrollment, p.RuntimeGeneration, baseAnc.Run
	}
	if !sc.Bool("receipt.namespaceMatches") {
		ns.Device = "foreign-device"
	}
	dig := req.RequestDigest
	if !sc.Bool("receipt.exactRequest") {
		dig = [32]byte{9, 9, 9}
	}
	result := req.Resource
	if req.Action == policy.TaskCreate {
		result = model.ResourceRef{Kind: model.ResourceTask, ID: baseAnc.Task}
	}
	return model.ReceiptFacts{
		Bound:     model.Bound{Snapshot: baseSnap, Tenant: p.Tenant},
		Committed: sc.Bool("receipt.exists"), Namespace: ns,
		Action: req.Action, Resource: req.Resource, Result: result, RequestDigest: dig,
	}
}
