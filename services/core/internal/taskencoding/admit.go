package taskencoding

import "context"

var errVersionUnsupported = Refusal{Reason: "version-unsupported", Status: StatusFailedPrecondition, Code: CodeEnvelopeVersionUnsupported}

// CheckReceivedWrapperBound enforces transport-specific raw wrapper caps before allocation.
func (g *Gate) CheckReceivedWrapperBound(transport Transport, encodedBytes int) Refusal {
	return checkWrapperBound(transport, encodedBytes)
}

// ValidateOuterAuthoredJSON rejects duplicate top-level keys/aliases and explicit null on authored fields.
func (g *Gate) ValidateOuterAuthoredJSON(raw []byte) Refusal {
	return validateOuterAuthoredJSON(raw)
}

// AdmitAuthored validates current binding/disclosure facts, sibling representation
// exclusivity, Task pinned-profile compatibility, and lossless opaque slot wrappers
// before permitting any business write or read disclosure.
func (g *Gate) AdmitAuthored(ctx context.Context, p Principal, req AdmitRequest) (AdmitDecision, error) {
	bd, err := g.AdmitBinding(ctx, p, req.BindingHandle)
	if err != nil || !bd.Allowed {
		return AdmitDecision{BindingDecision: bd}, err
	}
	if r := validateSlotModes(req.Slots); r.Refused() {
		return AdmitDecision{BindingDecision: BindingDecision{Refusal: r}}, nil
	}
	if req.TaskID != "" {
		if r := verifyTaskProfile(ctx, g.deps.Tasks, p.TenantID, req.TaskID, bd.Profile); r.Refused() {
			return AdmitDecision{BindingDecision: BindingDecision{Refusal: r}}, nil
		}
	}
	slots, r := admitSlots(bd.Profile, req.Slots)
	if r.Refused() {
		return AdmitDecision{BindingDecision: BindingDecision{Refusal: r}}, nil
	}
	if req.PinTaskID != "" && (g.deps.Tasks == nil || g.deps.Tasks.PinTaskProfile(ctx, p.TenantID, req.PinTaskID, bd.Profile) != nil) {
		return AdmitDecision{BindingDecision: BindingDecision{Refusal: errUnavailable}}, nil
	}
	return AdmitDecision{BindingDecision: bd, Slots: slots}, nil
}

func verifyTaskProfile(ctx context.Context, tasks TaskProfilePort, tenantID, taskID string, bound TaskProfile) Refusal {
	if tasks == nil {
		return errUnavailable
	}
	tp, found, err := tasks.LookupTaskProfile(ctx, tenantID, taskID)
	if err != nil {
		return errUnavailable
	}
	if !found || tp != bound {
		return errProfileUnsupported
	}
	return Refusal{}
}
