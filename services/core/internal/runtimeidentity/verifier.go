package runtimeidentity

import (
	"cmp"
	"context"
	"slices"
	"time"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type VerifierConfig struct {
	Profile     ProfileSource
	Secrets     SecretStore
	Facts       FactStore
	Enrollments EnrollmentStore
	Now         func() time.Time
}

type Verifier struct{ cfg VerifierConfig }

func NewVerifier(cfg VerifierConfig) (*Verifier, error) {
	if cfg.Profile == nil || cfg.Secrets == nil || cfg.Facts == nil || cfg.Enrollments == nil {
		return nil, errInvalidInput
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Verifier{cfg: cfg}, nil
}

func (v *Verifier) EnrollRuntime(ctx context.Context, evidence TransportEvidence, req EnrollRequest) (EnrollmentRecord, error) {
	cred, now, err := v.authenticateCredential(ctx, evidence)
	if err != nil {
		return EnrollmentRecord{}, err
	}
	if err := validateEnrollRequest(req, cred.DeviceID); err != nil {
		return EnrollmentRecord{}, err
	}
	facts, err := v.resolveCheckedFacts(ctx, FactQuery{TenantID: cred.TenantID, OperatorID: cred.OperatorID, DeviceID: cred.DeviceID, RuntimeID: cred.RuntimeID})
	if err != nil {
		return EnrollmentRecord{}, err
	}
	p := RuntimePrincipal{TenantID: cred.TenantID, OperatorID: cred.OperatorID, DeviceID: cred.DeviceID, RuntimeID: cmp.Or(cred.RuntimeID, facts.AssignedRuntimeID), RuntimeGeneration: cred.RuntimeGeneration, CredentialID: cred.CredentialID, CredentialVersion: cred.CredentialVersion, Audience: AudienceRuntimeControl, ExpiresAt: cred.ExpiresAt}
	rec, err := v.cfg.Enrollments.UpsertEnrollment(ctx, EnrollmentRecord{Principal: p, AgentdVersion: req.AgentdVersion, AvailableToolIDs: slices.Clone(req.AvailableToolIDs), ConnectorAvailable: req.ConnectorAvailable, EnrolledAt: now})
	if err := firstErr(mapPortError(ctx, err), cond(!validEnrolledShape(rec, cred.TenantID, cred.DeviceID), errUnavailable), cond(facts.AssignedRuntimeID != "" && rec.Principal.RuntimeID != facts.AssignedRuntimeID, errAssignmentDenied)); err != nil {
		return EnrollmentRecord{}, err
	}
	rec.Principal.Audience, rec.Principal.ExpiresAt = AudienceRuntimeControl, cred.ExpiresAt
	return cloneEnrollment(rec), nil
}

func (v *Verifier) VerifyRuntime(ctx context.Context, evidence TransportEvidence, a RuntimeAssertions) (RuntimePrincipal, error) {
	cred, _, err := v.authenticateCredential(ctx, evidence)
	if err != nil {
		return RuntimePrincipal{}, err
	}
	if !validOptionalIDs(a.ExpectedDeviceID, a.ExpectedRuntimeID) {
		return RuntimePrincipal{}, errInvalidInput
	}
	rec, err := verifyEnrolledRecord(ctx, v.cfg.Enrollments, cred)
	if err != nil {
		return RuntimePrincipal{}, err
	}
	if _, err := v.resolveCheckedFacts(ctx, FactQuery{TenantID: cred.TenantID, OperatorID: cred.OperatorID, DeviceID: cred.DeviceID, RuntimeID: rec.Principal.RuntimeID}); err != nil {
		return RuntimePrincipal{}, err
	}
	rec.Principal.Audience, rec.Principal.ExpiresAt = AudienceRuntimeControl, cred.ExpiresAt
	return rec.Principal, matchRuntimeAssertions(rec.Principal, a)
}

func (v *Verifier) OpenControlStream(ctx context.Context, evidence TransportEvidence, a RuntimeAssertions) (RuntimePrincipal, error) {
	if a.ExpectedConnectionEpoch != 0 {
		return RuntimePrincipal{}, errInvalidInput
	}
	p, err := v.VerifyRuntime(ctx, evidence, a)
	if err != nil {
		return RuntimePrincipal{}, err
	}
	epoch, err := v.cfg.Enrollments.AdvanceConnectionEpoch(ctx, p.TenantID, p.RuntimeID, p.RuntimeGeneration)
	p.ConnectionEpoch = epoch
	return p, firstErr(mapPortError(ctx, err), cond(epoch == 0, errUnavailable))
}

func (v *Verifier) authenticateCredential(ctx context.Context, ev TransportEvidence) (CredentialRecord, time.Time, error) {
	if err := firstErr(cond(v == nil, errUnavailable), ctx.Err()); err != nil {
		return CredentialRecord{}, time.Time{}, err
	}
	profile, err := v.cfg.Profile.CurrentProfile(ctx)
	if err := firstErr(mapPortError(ctx, err), cond(!profile.AllowsDevRuntime(), errProfileDisabled), cond(!ev.TLSVerified || !ev.GatewayAuthenticated || !validBearerToken(ev.BearerToken), errInvalidTransport)); err != nil {
		return CredentialRecord{}, time.Time{}, err
	}
	cred, found, err := v.cfg.Secrets.LookupCredential(ctx, ev.BearerToken)
	if err != nil || !found {
		return CredentialRecord{}, time.Time{}, cmp.Or(mapPortError(ctx, err), error(errInvalidCredential))
	}
	now := v.cfg.Now().UTC()
	return cred, now, firstErr(
		cond(!validCredentialShape(cred), errUnavailable),
		cond(cred.Deployment != DeploymentDedicatedDev, errProfileDisabled),
		cond(cred.Audience != AudienceRuntimeControl, newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonAudienceMismatch)),
		cond(cred.Revoked, newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonCredentialRevoked)),
		cond(!now.Before(cred.ExpiresAt), newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonCredentialExpired)),
	)
}

func (v *Verifier) resolveCheckedFacts(ctx context.Context, q FactQuery) (CurrentFacts, error) {
	f, err := v.cfg.Facts.ResolveRuntimeFacts(ctx, q)
	if err != nil {
		return CurrentFacts{}, mapPortError(ctx, err)
	}
	bound := f.Available && f.TenantID == q.TenantID && f.OperatorID == q.OperatorID && f.DeviceID == q.DeviceID
	return f, firstErr(cond(!bound, errUnavailable), cond(f.DeviceRevoked || f.RuntimeRevoked, errDeviceRevoked), cond(!f.DeviceExists || !f.DeviceAuthorized, errDeviceNotEnrolled), cond(!factsPermit(q, f), errAssignmentDenied))
}

func factsPermit(q FactQuery, f CurrentFacts) bool {
	return f.OrganizationActive && f.OperatorActive && f.RuntimeAllowed && f.DeviceOwnerID == q.OperatorID && (q.RuntimeID == "" || f.AssignedRuntimeID == "" || f.AssignedRuntimeID == q.RuntimeID)
}

func verifyEnrolledRecord(ctx context.Context, store EnrollmentStore, cred CredentialRecord) (EnrollmentRecord, error) {
	rec, found, err := store.LookupEnrollment(ctx, cred.TenantID, cred.DeviceID)
	if err != nil || !found {
		return EnrollmentRecord{}, cmp.Or(mapPortError(ctx, err), error(errRuntimeUnenrolled))
	}
	p := rec.Principal
	sup := cred.RuntimeGeneration != p.RuntimeGeneration || cred.CredentialID != p.CredentialID || cred.CredentialVersion != p.CredentialVersion
	return rec, firstErr(cond(!validEnrolledShape(rec, cred.TenantID, cred.DeviceID), errUnavailable), cond(sup, errCredSuperseded), cond(p.OperatorID != cred.OperatorID || (cred.RuntimeID != "" && p.RuntimeID != cred.RuntimeID), errAssignmentDenied), cond(rec.Revoked, errDeviceRevoked))
}

func validateEnrollRequest(req EnrollRequest, verifiedDeviceID string) error {
	if !validRequiredIDs(req.DeviceID, req.AgentdVersion) || len(req.AvailableToolIDs) > MaxAdvertisedTools || !validRequiredIDs(req.AvailableToolIDs...) {
		return errInvalidInput
	}
	sorted := slices.Clone(req.AvailableToolIDs)
	slices.Sort(sorted)
	return firstErr(cond(len(slices.Compact(sorted)) != len(req.AvailableToolIDs), errInvalidInput), cond(req.DeviceID != verifiedDeviceID, errRecipientMismatch))
}

func matchRuntimeAssertions(p RuntimePrincipal, a RuntimeAssertions) error {
	mismatch := (a.ExpectedDeviceID != "" && a.ExpectedDeviceID != p.DeviceID) || (a.ExpectedRuntimeID != "" && a.ExpectedRuntimeID != p.RuntimeID) || (a.ExpectedGeneration != 0 && a.ExpectedGeneration != p.RuntimeGeneration)
	return firstErr(cond(mismatch, errRecipientMismatch), cond(a.ExpectedConnectionEpoch != 0 && a.ExpectedConnectionEpoch != p.ConnectionEpoch, errEpochFenced))
}
