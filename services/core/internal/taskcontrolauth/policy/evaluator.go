package policy

import (
	"context"

	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/binding"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/eligibility"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/internal/operation"
	"github.com/monkeylabx/threadline/services/core/internal/taskcontrolauth/policy/model"
)

// Evaluator is the stateless production implementation of Interface.
type Evaluator struct{}

var _ Interface = (*Evaluator)(nil)

// NewEvaluator returns a pure Evaluator with no stored state or side effects.
func NewEvaluator() *Evaluator { return &Evaluator{} }

// AuthorizeTaskControl evaluates binding, operation, receipt, and approval
// guards in contract refusal order. Any cancellation or refusal denies.
func (e *Evaluator) AuthorizeTaskControl(ctx context.Context, p model.Principal, req model.Request, facts Facts) (Decision, error) {
	bindRes, err := binding.Validate(ctx, p, req, facts.Core)
	if err != nil {
		return Decision{}, err
	}
	if bindRes.Refusal.Refused() {
		return refusedDecision(p, req, bindRes.Scope, bindRes.Refusal), nil
	}
	opFacts := facts.Operation
	opFacts.Approved = facts.Approval.Approved
	if r := operation.Validate(p, facts.Core, bindRes, opFacts); r.Refused() {
		return refusedDecision(p, req, bindRes.Scope, r), nil
	}
	if bindRes.ReceiptSelected {
		return recoverReceipt(p, req, facts.Core, bindRes), nil
	}
	elRes, err := evaluateApproval(ctx, p, req, bindRes, facts)
	if err != nil {
		return Decision{}, err
	}
	if elRes.Refusal.Refused() {
		return refusedDecision(p, req, bindRes.Scope, elRes.Refusal), nil
	}
	return allowedDecision(p, req, bindRes, facts.Core, elRes), nil
}

// CurrentApprovalEligibility computes the current eligible Human intersection
// for an Approval action binding. The returned set alone grants no authority.
func (e *Evaluator) CurrentApprovalEligibility(ctx context.Context, act ActionBinding, facts EligibilityFacts) (EligibilityDecision, error) {
	res, err := eligibility.Current(ctx, act, facts)
	if err != nil {
		return EligibilityDecision{}, err
	}
	if res.Refusal.Refused() {
		return EligibilityDecision{Refusal: res.Refusal}, nil
	}
	return EligibilityDecision{
		Scope:                 res.Scope,
		PolicyRevision:        res.PolicyRevision,
		Eligible:              res.Eligible,
		Snapshot:              res.Snapshot,
		UsedOwnerSelfApproval: res.UsedOwnerSelfApproval,
	}, nil
}

func recoverReceipt(p model.Principal, req model.Request, core model.Facts, bindRes binding.Result) Decision {
	if r := binding.ValidateReceipt(p, req, core, bindRes); r.Refused() {
		return refusedDecision(p, req, bindRes.Scope, r)
	}
	d := allowedDecision(p, req, bindRes, core, eligibility.Result{})
	d.ReceiptRecovery = true
	d.ResultResource = core.Receipt.Result
	return d
}

func evaluateApproval(ctx context.Context, p model.Principal, req model.Request, bindRes binding.Result, facts Facts) (eligibility.Result, error) {
	ef := buildEligibilityFacts(bindRes.Scope, facts)
	switch req.Action {
	case ApprovalRequest:
		return eligibility.ValidateRequest(ctx, facts.Approval.Action, ef)
	case ApprovalDecide, ApprovalRevoke:
		dr := eligibility.DecisionRequest{
			Caller:        p.Actor,
			Action:        req.Action,
			Approved:      facts.Approval.Approved,
			ApprovalScope: facts.Approval.Scope,
		}
		return eligibility.ValidateDecision(ctx, dr, facts.Approval.Stored, ef)
	default:
		return eligibility.Result{}, nil
	}
}

func buildEligibilityFacts(scope model.Scope, facts Facts) EligibilityFacts {
	return EligibilityFacts{
		Scope:         scope,
		ObservedAt:    facts.Core.ObservedAt,
		Organization:  facts.Core.Organization,
		Parent:        facts.Core.Parent,
		Policy:        facts.Core.Policy,
		Task:          facts.Core.Task,
		PolicyCeiling: facts.Eligibility.PolicyCeiling,
		Candidates:    facts.Eligibility.Candidates,
	}
}

func refusedDecision(p model.Principal, req model.Request, scope model.Scope, r model.Refusal) Decision {
	return Decision{
		Allowed:   false,
		Refusal:   r,
		Principal: p,
		Action:    req.Action,
		Purpose:   req.Purpose,
		Scope:     scope,
	}
}

func allowedDecision(p model.Principal, req model.Request, bindRes binding.Result, core model.Facts, elRes eligibility.Result) Decision {
	return Decision{
		Allowed:         true,
		Principal:       p,
		Action:          req.Action,
		EffectiveAction: bindRes.EffectiveAction,
		Purpose:         req.Purpose,
		Scope:           bindRes.Scope,
		TaskRole:        bindRes.TaskRole,
		Revisions: Revisions{
			Snapshot:                  bindRes.Scope.Snapshot,
			OrganizationPolicyVersion: core.Organization.PolicyVersion,
			ParentACLVersion:          core.Parent.ACL.Version,
			ParentIntervalID:          core.Parent.Membership.IntervalID,
			PolicyRevision:            core.Policy.Revision,
			ManifestRevision:          core.Task.ManifestRevision,
		},
		EligibleApprovers:     elRes.Eligible,
		ApprovalSnapshot:      elRes.Snapshot,
		Decider:               elRes.Decider,
		UsedOwnerSelfApproval: elRes.UsedOwnerSelfApproval,
	}
}
