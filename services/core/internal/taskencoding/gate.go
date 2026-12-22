package taskencoding

import (
	"context"
	"slices"
	"time"
)

var (
	errCancelled          = Refusal{Reason: "context-cancelled", Status: StatusUnavailable}
	errUnavailable        = Refusal{Reason: "facts-unavailable", Status: StatusUnavailable}
	errUnauthenticated    = Refusal{Reason: "authentication-required", Status: StatusUnauthenticated}
	errPermissionDenied   = Refusal{Reason: "permission-denied", Status: StatusPermissionDenied, Code: CodePermissionDenied}
	errForeignBinding     = Refusal{Reason: "foreign-binding", Status: StatusPermissionDenied, Code: CodePermissionDenied}
	errProfileUnsupported = Refusal{Reason: "profile-unsupported", Status: StatusFailedPrecondition, Code: CodeCryptoProfileUnsupported}
	errInvalidInput       = Refusal{Reason: "invalid-input", Status: StatusInvalidArgument}
	errPayloadTooLarge    = Refusal{Reason: "payload-too-large", Status: StatusResourceExhausted, Code: CodePayloadTooLarge}
	errEditUnimpl         = Refusal{Reason: "editing-unsupported", Status: StatusUnimplemented}
)

// Gate is the stateless production implementation of Interface.
type Gate struct{ deps Dependencies }

var _ Interface = (*Gate)(nil)

func (g *Gate) RejectUnsupportedEdit(ctx context.Context, p Principal) (BindingDecision, error) {
	now, r, err := g.clockNow(ctx)
	if r.Refused() {
		return BindingDecision{Refusal: r}, err
	}
	if r := validateAuthOnly(p, now); r.Refused() {
		return BindingDecision{Refusal: r}, nil
	}
	return BindingDecision{Refusal: errEditUnimpl}, nil
}

func (g *Gate) AdmitMetadataControl(ctx context.Context, p Principal, op MetadataOp) (BindingDecision, error) {
	if err := ctx.Err(); err != nil {
		return BindingDecision{Refusal: errCancelled}, err
	}
	if op == MetadataOpLocalStop || op == MetadataOpRevocationDelivery {
		return BindingDecision{Allowed: true}, nil
	}
	if op != MetadataOpCancelRun && op != MetadataOpRunRead && op != MetadataOpReportCleanup {
		return BindingDecision{Refusal: errInvalidInput}, nil
	}
	if g.deps.Clock == nil {
		return BindingDecision{Refusal: errUnavailable}, nil
	}
	if r := validatePrincipal(p, g.deps.Clock.Now().UTC()); r.Refused() {
		return BindingDecision{Refusal: r}, nil
	}
	return BindingDecision{Allowed: true}, nil
}

func (g *Gate) NegotiateAuthoredProfile(ctx context.Context, p Principal, offers []Offer) (NegotiateDecision, error) {
	now, r, err := g.verifyPortsAndPrincipal(ctx, p)
	if r.Refused() {
		return NegotiateDecision{Refusal: r}, err
	}
	if r := validateOffers(offers); r.Refused() {
		return NegotiateDecision{Refusal: r}, nil
	}
	pol, err := g.deps.Policy.ResolvePolicy(ctx)
	if err != nil {
		return NegotiateDecision{Refusal: errUnavailable}, nil
	}
	if r := validatePolicy(pol); r.Refused() {
		return NegotiateDecision{Refusal: r}, nil
	}
	sel, r := selectOffer(pol, offers)
	if r.Refused() {
		return NegotiateDecision{Refusal: r}, nil
	}
	stored, reused, r, err := g.deps.Bindings.Acquire(ctx, now, buildCandidateBinding(p, pol, sel, now))
	if err != nil {
		return NegotiateDecision{Refusal: errUnavailable}, nil
	}
	if r.Refused() {
		return NegotiateDecision{Refusal: r}, nil
	}
	return NegotiateDecision{Allowed: true, Reused: reused, NotProductionVisible: pol.Mode == ModeDevAuthored, Binding: stored}, nil
}

func (g *Gate) AdmitBinding(ctx context.Context, p Principal, bindingHandle string) (BindingDecision, error) {
	now, r, err := g.verifyPortsAndPrincipal(ctx, p)
	if r.Refused() {
		return BindingDecision{Refusal: r}, err
	}
	pol, err := g.deps.Policy.ResolvePolicy(ctx)
	if err != nil || !pol.Available {
		return BindingDecision{Refusal: errUnavailable}, nil
	}
	b, found, r := g.lookupOwnedBinding(ctx, p, bindingHandle)
	if r.Refused() {
		return BindingDecision{Refusal: r}, nil
	}
	if r := validatePolicy(pol); r.Refused() {
		return BindingDecision{Refusal: r}, nil
	}
	if !found || !bindingCurrent(p, pol, b, now) {
		return BindingDecision{Refusal: errProfileUnsupported}, nil
	}
	return BindingDecision{Allowed: true, Profile: b.Profile, DeploymentID: pol.DeploymentID, PolicyGeneration: pol.PolicyGeneration}, nil
}

func (g *Gate) clockNow(ctx context.Context) (time.Time, Refusal, error) {
	if err := ctx.Err(); err != nil {
		return time.Time{}, errCancelled, err
	}
	if g.deps.Clock == nil {
		return time.Time{}, errUnavailable, nil
	}
	return g.deps.Clock.Now().UTC(), Refusal{}, nil
}

func (g *Gate) verifyPortsAndPrincipal(ctx context.Context, p Principal) (time.Time, Refusal, error) {
	now, r, err := g.clockNow(ctx)
	if r.Refused() {
		return time.Time{}, r, err
	}
	if g.deps.Policy == nil || g.deps.Bindings == nil {
		return time.Time{}, errUnavailable, nil
	}
	return now, validatePrincipal(p, now), nil
}

func (g *Gate) lookupOwnedBinding(ctx context.Context, p Principal, handle string) (Binding, bool, Refusal) {
	if handle == "" {
		return Binding{}, false, Refusal{}
	}
	b, found, err := g.deps.Bindings.Lookup(ctx, handle)
	if err != nil {
		return Binding{}, false, errUnavailable
	}
	if found && !ownsBinding(p, b) {
		return Binding{}, false, errForeignBinding
	}
	return b, found, Refusal{}
}

func selectOffer(pol OperatorPolicy, offers []Offer) (TaskProfile, Refusal) {
	if pol.Mode == ModeDevAuthored {
		if slices.Contains(offers, Offer{ProfileID: DevAuthoredProfileID, FormatVersion: DevAuthoredFormatVersion}) {
			return TaskProfile{Mode: ModeDevAuthored, ProfileID: DevAuthoredProfileID, FormatVersion: DevAuthoredFormatVersion}, Refusal{}
		}
		return TaskProfile{}, errProfileUnsupported
	}
	for _, a := range pol.AllowedEncrypted {
		cand := TaskProfile{Mode: ModeEncryptedOnly, ProfileID: a.ProfileID, FormatVersion: a.FormatVersion}
		if supportsProfile(pol, cand) && slices.Contains(offers, Offer{ProfileID: a.ProfileID, FormatVersion: a.FormatVersion}) {
			return cand, Refusal{}
		}
	}
	return TaskProfile{}, errProfileUnsupported
}

func bindingCurrent(p Principal, pol OperatorPolicy, b Binding, now time.Time) bool {
	if !isPrintableASCII(b.Handle, MaxBindingHandleBytes) || !now.Before(b.ExpiresAt) ||
		b.DeploymentID != pol.DeploymentID || b.DeploymentClass != pol.DeploymentClass ||
		b.PolicyGeneration != pol.PolicyGeneration || !supportsProfile(pol, b.Profile) {
		return false
	}
	if p.Kind == PrincipalHuman {
		return b.HumanSession == p.HumanSession
	}
	return b.Runtime == p.Runtime
}
