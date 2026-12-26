package localcaller

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"slices"
	"sync"
	"time"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type VerifierConfig struct {
	Profile      ProfileSource
	HostSessions HostSessionVerifier
	Runtimes     RuntimeVerifier
	Facts        CurrentFactResolver
	Store        ReferenceStore
	Clock        Clock
	Rand         RandSource
}

type Verifier struct {
	cfg    VerifierConfig
	randMu sync.Mutex
}

func NewVerifier(cfg VerifierConfig) (*Verifier, error) {
	if cfg.Profile == nil || cfg.HostSessions == nil || cfg.Runtimes == nil || cfg.Facts == nil || cfg.Store == nil {
		return nil, errInvalidInput
	}
	if cfg.Clock == nil {
		cfg.Clock = func() (time.Time, bool) { return time.Now().UTC(), true }
	}
	cfg.Rand = cmp.Or[RandSource](cfg.Rand, rand.Reader)
	return &Verifier{cfg: cfg}, nil
}

func (v *Verifier) IssueLocalCallerReference(ctx context.Context, transport TransportEvidence, req IssueRequest) (IssueResult, error) {
	startedAt, opCtx, cancel, err := v.prepareOp(ctx, validateIssueRequest(req), transport, CallerKindNativeHost)
	if err != nil {
		return IssueResult{}, err
	}
	defer cancel()
	sess, err := v.cfg.HostSessions.VerifyHostSession(opCtx, transport)
	now, tErr := checkElapsed(v.cfg.Clock, opCtx, startedAt)
	if err := cmp.Or(mapPortErr(opCtx, err), tErr, checkVerifiedSession(sess, now)); err != nil {
		return IssueResult{}, err
	}
	idFacts, now, err := v.resolveLiveFacts(opCtx, FactQuery{sess.TenantID, sess.ActorID, sess.DeviceID, sess.SessionID, req.Linkage.TargetRuntimeID, req.Linkage.TargetRuntimeGeneration}, cond(slices.ContainsFunc([][2]string{{req.ExpectedTenantID, sess.TenantID}, {req.ExpectedActorID, sess.ActorID}, {req.ExpectedDeviceID, sess.DeviceID}, {req.ExpectedSessionID, sess.SessionID}}, func(p [2]string) bool { return p[0] != "" && p[0] != p[1] }), errPermissionDenied), startedAt)
	if err != nil {
		return IssueResult{}, err
	}
	exp, expErr := clampExpiry(now, sess.ExpiresAt, idFacts.SessionExpiresAt, req.RequestedExpiresAt)
	scope := LaunchScope{sess.TenantID, sess.ActorID, sess.DeviceID, sess.SessionID, req.Linkage.HostIncarnationID}
	rec, replayed, err := v.cfg.Store.IssueOrReplay(opCtx, IssueCommitInput{scope, CanonicalRetryNamespace(scope, req.OperationID), sha256.Sum256(CanonicalIssuanceProjection(req)), ReferenceRecord{ProtocolProfile, "", 0, PrincipalFacts{sess.TenantID, sess.ActorID, sess.DeviceID, sess.SessionID, req.Linkage.TargetRuntimeID, sess.PolicyVersion, sess.ActorType, req.Linkage.TargetRuntimeGeneration, sess.AuthMode}, req.Linkage, now, exp}}, v.mintOpaqueReference)
	_, tErr = checkElapsed(v.cfg.Clock, opCtx, startedAt)
	if err := cmp.Or(mapPortErr(opCtx, err), cond(!replayed && expErr != nil, expErr), tErr); err != nil {
		return IssueResult{}, err
	}
	return IssueResult{rec.ReferenceRecord, replayed}, nil
}

func (v *Verifier) CheckLocalCallerReference(ctx context.Context, transport TransportEvidence, req CheckRequest) (CheckResult, error) {
	startedAt, opCtx, cancel, err := v.prepareOp(ctx, validateCheckRequest(req), transport, CallerKindAgentd)
	if err != nil {
		return CheckResult{}, err
	}
	defer cancel()
	rt, err := v.cfg.Runtimes.VerifyRuntime(opCtx, transport)
	now, tErr := checkElapsed(v.cfg.Clock, opCtx, startedAt)
	if err := cmp.Or(mapPortErr(opCtx, err), tErr, cond(slices.Contains([]bool{rt.CredentialKind == RuntimeCredentialIdentity, !rt.Revoked, validIdentifiers(rt.TenantID, rt.OperatorID, rt.DeviceID, rt.RuntimeID), rt.RuntimeGeneration >= 1 && rt.RuntimeGeneration <= MaxSignedBigInt, rt.ExpiresAt.IsZero() || now.Before(rt.ExpiresAt)}, false), errRuntimeUnauth)); err != nil {
		return CheckResult{}, err
	}
	rec, found, err := v.cfg.Store.LookupReference(opCtx, req.CallerReference)
	now, tErr = checkElapsed(v.cfg.Clock, opCtx, startedAt)
	if err := cmp.Or(mapPortErr(opCtx, err), tErr, cond(!found, errRefUnavailable), checkRecordBinding(rt, req, rec, now)); err != nil {
		return CheckResult{}, err
	}
	_, checkedAt, err := v.resolveLiveFacts(opCtx, FactQuery{rec.Principal.TenantID, rec.Principal.ActorID, rec.Principal.DeviceID, rec.Principal.SessionID, rec.Linkage.TargetRuntimeID, rec.Linkage.TargetRuntimeGeneration}, nil, startedAt)
	if err := cmp.Or(err, cond(checkedAt.Before(rec.IssuedAt) || !checkedAt.Before(rec.ExpiresAt), errRefUnavailable)); err != nil {
		return CheckResult{}, err
	}
	return CheckResult{rec.ReferenceRecord, checkedAt}, nil
}

func (v *Verifier) RevokeReference(ctx context.Context, tenantID, callerReference string) error {
	if err := cmp.Or(cond(v == nil || ctx.Err() != nil, errUnavailable), cond(!validIdentifier(tenantID) || !validASCIIOpaque(callerReference), errInvalidInput)); err != nil {
		return err
	}
	opCtx, cancel := context.WithTimeout(ctx, RPCDeadline)
	defer cancel()
	return mapPortErr(opCtx, v.cfg.Store.RevokeReference(opCtx, tenantID, callerReference))
}

func (v *Verifier) prepareOp(ctx context.Context, reqErr error, t TransportEvidence, want CallerKind) (time.Time, context.Context, context.CancelFunc, error) {
	if v == nil || ctx.Err() != nil {
		return time.Time{}, nil, nil, errUnavailable
	}
	now, ok := v.cfg.Clock()
	if err := cmp.Or(reqErr, cond(!t.TLSVerified || t.PlaintextLoopback, errInvalidTransport), cond(t.CallerKind == CallerKindRenderer, errPermissionDenied), cond(t.CallerKind != want, errInvalidTransport), cond(!ok || now.IsZero(), errUnavailable)); err != nil {
		return time.Time{}, nil, nil, err
	}
	opCtx, cancel := context.WithTimeout(ctx, RPCDeadline)
	p, err := v.cfg.Profile.CurrentProfile(opCtx)
	if err := cmp.Or(mapPortErr(opCtx, err), cond(!p.AllowsDevStaticSessionMap(), errProfileDisabled)); err != nil {
		cancel()
		return time.Time{}, nil, nil, err
	}
	return now.UTC(), opCtx, cancel, nil
}

func (v *Verifier) resolveLiveFacts(ctx context.Context, q FactQuery, narrowErr error, startedAt time.Time) (IdentityFacts, time.Time, error) {
	f, rt, err := v.cfg.Facts.ResolveFacts(ctx, q)
	now, tErr := checkElapsed(v.cfg.Clock, ctx, startedAt)
	return f, now, cmp.Or(mapPortErr(ctx, err), tErr, checkLiveFacts(f, rt, q, narrowErr, now))
}

func (v *Verifier) mintOpaqueReference() (string, error) {
	var raw [ReferenceEntropyBytes]byte
	v.randMu.Lock()
	_, err := io.ReadFull(v.cfg.Rand, raw[:])
	v.randMu.Unlock()
	return base64.RawURLEncoding.EncodeToString(raw[:]), cond(err != nil, errUnavailable)
}

func checkVerifiedSession(s VerifiedHostSession, now time.Time) error {
	return cmp.Or(cond(s.AuthMode > AuthModeDevStaticSessionMap, errUnsupportedVer), cond(s.AuthMode != AuthModeDevStaticSessionMap || s.Deployment != DeploymentDedicatedDev, errProfileDisabled), cond(slices.Contains([]bool{!s.Revoked, s.ActorType == typev1.ActorType_ACTOR_TYPE_HUMAN, !s.ExpiresAt.IsZero(), now.Before(s.ExpiresAt), validIdentifiers(s.TenantID, s.ActorID, s.DeviceID, s.SessionID, s.PolicyVersion)}, false), errInvalidSession))
}

func checkLiveFacts(f IdentityFacts, rt RuntimeFacts, q FactQuery, narrowErr error, now time.Time) error {
	idOK := !slices.Contains([]bool{f.TenantID == q.TenantID, f.ActorID == q.ActorID, f.DeviceID == q.DeviceID, f.SessionID == q.SessionID, f.OrganizationActive, f.MemberActive, f.ActorType == typev1.ActorType_ACTOR_TYPE_HUMAN, f.SessionActive, f.DeviceAuthorized, !f.DeviceRevoked, !f.SessionExpiresAt.IsZero(), now.Before(f.SessionExpiresAt)}, false)
	rtOK := !slices.Contains([]bool{rt.Authorized, !rt.Revoked, rt.TenantID == q.TenantID, rt.OperatorID == q.ActorID, rt.DeviceID == q.DeviceID, rt.RuntimeID == q.TargetRuntimeID, rt.RuntimeGeneration == q.TargetRuntimeGeneration}, false)
	return cmp.Or(cond(!f.Available, errUnavailable), cond(f.StoreTenantInconsistent || (f.TenantID != "" && f.TenantID != q.TenantID), errTenantMismatch), cond(!idOK, errIdentityInactive), narrowErr, cond(rt.StoreTenantInconsistent, errTenantMismatch), cond(!rtOK, errPermissionDenied))
}

func checkRecordBinding(rt AuthenticatedRuntime, req CheckRequest, rec StoredReference, now time.Time) error {
	return cmp.Or(cond(rec.Retired || now.Before(rec.IssuedAt) || !now.Before(rec.ExpiresAt), errRefUnavailable), cond(rec.StoreTenantInconsistent, errTenantMismatch), cond(rec.Principal.AuthMode > AuthModeDevStaticSessionMap, errUnsupportedVer), cond(rec.Principal.AuthMode != AuthModeDevStaticSessionMap, errProfileDisabled), cond(slices.Contains([]bool{rt.TenantID == rec.Principal.TenantID, rt.OperatorID == rec.Principal.ActorID, rt.RuntimeID == req.RuntimeID, rt.RuntimeGeneration == req.RuntimeGeneration, rt.DeviceID == req.DeviceID, rt.DeviceID == rec.Principal.DeviceID, rec.Linkage.Purpose == PurposeAgentdLocal, req.Linkage == rec.Linkage, rec.Principal.TargetRuntimeID == rec.Linkage.TargetRuntimeID, rec.Principal.TargetRuntimeGeneration == rec.Linkage.TargetRuntimeGeneration}, false), errPermissionDenied))
}
