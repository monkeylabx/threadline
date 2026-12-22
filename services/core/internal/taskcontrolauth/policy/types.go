// Package policy composes the Task control authorization binding, operation,
// and eligibility guards behind one pure, default-deny interface.
// It returns one-use decisions bound to current facts; it never authenticates
// callers, reads persistence, caches allows, or mints Grants.
package policy

import (
	"context"

	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/ceiling"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/eligibility"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/operation"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
)

const (
	TaskCreate           model.Action   = ceiling.TaskCreate
	TaskRead             model.Action   = ceiling.TaskRead
	RunStart             model.Action   = ceiling.RunStart
	RunRead              model.Action   = ceiling.RunRead
	RunControl           model.Action   = ceiling.RunControl
	ApprovalRead         model.Action   = ceiling.ApprovalRead
	ApprovalRequest      model.Action   = ceiling.ApprovalRequest
	ApprovalDecide       model.Action   = ceiling.ApprovalDecide
	ApprovalRevoke       model.Action   = ceiling.ApprovalRevoke
	RunReport            model.Action   = ceiling.RunReport
	RouteHuman           model.Route    = ceiling.Human
	RouteAssignedRuntime model.Route    = ceiling.AssignedRuntime
	RoleNone             model.TaskRole = ceiling.None
	RoleOwner            model.TaskRole = ceiling.Owner
	RoleAssignee         model.TaskRole = ceiling.Assignee
	RoleObserver         model.TaskRole = ceiling.Observer
	RoleApprover         model.TaskRole = ceiling.Approver
)

type (
	OperationFacts   = operation.Facts
	CreateFacts      = operation.CreateFacts
	SourceFacts      = operation.SourceFacts
	TargetFacts      = operation.TargetFacts
	AuthorityCeiling = operation.AuthorityCeiling
	DelegationFacts  = operation.DelegationFacts
	ScopeRequest     = operation.ScopeRequest
	RuntimeFacts     = operation.RuntimeFacts
	GrantFacts       = operation.GrantFacts
	GrantState       = operation.GrantState

	ActionBinding    = eligibility.ActionBinding
	PolicyCeiling    = eligibility.PolicyCeiling
	CandidateFacts   = eligibility.CandidateFacts
	EligibilityFacts = eligibility.EligibilityFacts
	EligibleApprover = eligibility.EligibleApprover
	ApprovalSnapshot = eligibility.Snapshot
	StoredApproval   = eligibility.StoredApproval
	ApprovalScope    = eligibility.ApprovalScope
	ApprovalStatus   = eligibility.ApprovalStatus
)

const (
	GrantStateActive  GrantState     = operation.GrantStateActive
	GrantStateExpired GrantState     = operation.GrantStateExpired
	GrantStateRevoked GrantState     = operation.GrantStateRevoked
	ApprovalScopeOnce ApprovalScope  = eligibility.ApprovalScopeOnce
	ApprovalPending   ApprovalStatus = eligibility.ApprovalPending
	ApprovalApproved  ApprovalStatus = eligibility.ApprovalApproved
	ApprovalDenied    ApprovalStatus = eligibility.ApprovalDenied
	ApprovalRevoked   ApprovalStatus = eligibility.ApprovalRevoked
	ApprovalConsumed  ApprovalStatus = eligibility.ApprovalConsumed
)

// EligibilityInput carries only approval-specific facts not already in Core.
type EligibilityInput struct {
	PolicyCeiling PolicyCeiling
	Candidates    map[model.Actor]CandidateFacts
}

// ApprovalInput supplies request, stored, and decision inputs for Approval ops.
// Approved is propagated to operation.Facts so both guard layers agree.
type ApprovalInput struct {
	Action   ActionBinding
	Stored   StoredApproval
	Approved bool
	Scope    ApprovalScope
}

// Facts bundles one transaction-bound snapshot for AuthorizeTaskControl.
type Facts struct {
	Core        model.Facts
	Operation   OperationFacts
	Eligibility EligibilityInput
	Approval    ApprovalInput
}

// Revisions binds the decision to every current fact version observed.
type Revisions struct {
	Snapshot                  model.Snapshot
	OrganizationPolicyVersion string
	ParentACLVersion          string
	ParentIntervalID          string
	PolicyRevision            string
	ManifestRevision          string
}

// Decision is a one-use authorization output without credentials or Grant bytes.
type Decision struct {
	Allowed               bool
	Refusal               model.Refusal
	Principal             model.Principal
	Action                model.Action
	EffectiveAction       model.Action
	Purpose               model.Purpose
	ReceiptRecovery       bool
	ResultResource        model.ResourceRef
	Scope                 model.Scope
	TaskRole              model.TaskRole
	Revisions             Revisions
	EligibleApprovers     []EligibleApprover
	ApprovalSnapshot      ApprovalSnapshot
	Decider               *EligibleApprover
	UsedOwnerSelfApproval bool
}

// EligibilityDecision is a pure eligible-Human set; it authorizes no caller.
type EligibilityDecision struct {
	Refusal               model.Refusal
	Scope                 model.Scope
	PolicyRevision        string
	Eligible              []EligibleApprover
	Snapshot              ApprovalSnapshot
	UsedOwnerSelfApproval bool
}

// Interface is the production Task control authorization seam.
type Interface interface {
	AuthorizeTaskControl(ctx context.Context, principal model.Principal, req model.Request, facts Facts) (Decision, error)
	CurrentApprovalEligibility(ctx context.Context, action ActionBinding, facts EligibilityFacts) (EligibilityDecision, error)
}
