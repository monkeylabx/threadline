package runtimeidentity

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"sync"
	"time"
)

const cleanupTokenEntropyBytes = 32

type CleanupAuthorityConfig struct {
	Profile     ProfileSource
	Enrollments EnrollmentStore
	Facts       FactStore
	Cleanups    CleanupStore
	Secrets     SecretStore
	Now         func() time.Time
	Entropy     io.Reader
}

type IssueCleanupRequest struct {
	AssignmentID, CredentialID string
	Binding                    CleanupBinding
	TTL                        time.Duration
}

type RenewCleanupRequest struct {
	AssignmentID, CredentialID string
	ExpectedOwner              CleanupBinding
	TTL                        time.Duration
}

type CleanupAuthority struct {
	cfg       CleanupAuthorityConfig
	entropyMu sync.Mutex
}

func NewCleanupAuthority(cfg CleanupAuthorityConfig) (*CleanupAuthority, error) {
	if cfg.Profile == nil || cfg.Enrollments == nil || cfg.Facts == nil || cfg.Cleanups == nil {
		return nil, errInvalidInput
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Entropy == nil {
		cfg.Entropy = rand.Reader
	}
	return &CleanupAuthority{cfg: cfg}, nil
}

func (a *CleanupAuthority) Issue(ctx context.Context, req IssueCleanupRequest) (IssuedCleanupCredential, error) {
	if a == nil {
		return IssuedCleanupCredential{}, errUnavailable
	}
	if err := firstErr(checkDevProfile(ctx, a.cfg.Profile), cond(!validCleanupIssue(req.AssignmentID, req.CredentialID, req.Binding, req.TTL), errInvalidInput)); err != nil {
		return IssuedCleanupCredential{}, err
	}
	now, b := a.cfg.Now().UTC(), req.Binding
	if err := verifyCleanupEnrollment(ctx, a.cfg.Enrollments, b, now); err != nil {
		return IssuedCleanupCredential{}, err
	}
	if _, err := resolveCheckedFacts(ctx, a.cfg.Facts, FactQuery{TenantID: b.TenantID, OperatorID: b.OperatorID, DeviceID: b.DeviceID, RuntimeID: b.RuntimeID}); err != nil {
		return IssuedCleanupCredential{}, err
	}
	issued, stored, err := a.mintCleanup(CleanupPrincipal{AssignmentID: req.AssignmentID, CredentialID: req.CredentialID, CredentialVersion: 1, Binding: b, IssuedAt: now, ExpiresAt: now.Add(req.TTL)})
	if err != nil {
		return IssuedCleanupCredential{}, err
	}
	return issued, mapPortError(ctx, a.cfg.Cleanups.CreateCleanup(ctx, stored))
}

func (a *CleanupAuthority) Renew(ctx context.Context, req RenewCleanupRequest) (IssuedCleanupCredential, error) {
	if a == nil {
		return IssuedCleanupCredential{}, errUnavailable
	}
	if err := firstErr(checkDevProfile(ctx, a.cfg.Profile), cond(!validCleanupIssue(req.AssignmentID, req.CredentialID, req.ExpectedOwner, req.TTL), errInvalidInput)); err != nil {
		return IssuedCleanupCredential{}, err
	}
	prev, found, err := a.cfg.Cleanups.LookupCleanup(ctx, req.ExpectedOwner.TenantID, req.AssignmentID)
	if err != nil || !found {
		return IssuedCleanupCredential{}, cmp.Or(mapPortError(ctx, err), error(errAssignmentNotFound))
	}
	if err := firstErr(
		cond(!validStoredCleanup(prev), errUnavailable),
		cond(prev.Principal.Binding != req.ExpectedOwner, errNotExecutionOwner),
		cond(prev.Principal.CredentialID == req.CredentialID, errAssignmentTaken),
	); err != nil {
		return IssuedCleanupCredential{}, err
	}
	now := a.cfg.Now().UTC()
	issued, stored, err := a.mintCleanup(CleanupPrincipal{AssignmentID: req.AssignmentID, CredentialID: req.CredentialID, CredentialVersion: prev.Principal.CredentialVersion + 1, Binding: prev.Principal.Binding, IssuedAt: now, ExpiresAt: now.Add(req.TTL)})
	if err != nil {
		return IssuedCleanupCredential{}, err
	}
	return issued, mapPortError(ctx, a.cfg.Cleanups.RotateCleanup(ctx, stored))
}

func (a *CleanupAuthority) Revoke(ctx context.Context, tenantID, assignmentID string) error {
	if a == nil {
		return errUnavailable
	}
	if err := firstErr(checkDevProfile(ctx, a.cfg.Profile), cond(!validRequiredIDs(tenantID, assignmentID), errInvalidInput)); err != nil {
		return err
	}
	return mapPortError(ctx, a.cfg.Cleanups.RevokeCleanup(ctx, tenantID, assignmentID))
}

func (a *CleanupAuthority) Verify(ctx context.Context, ev TransportEvidence, target CleanupBinding) (CleanupPrincipal, error) {
	if a == nil {
		return CleanupPrincipal{}, errUnavailable
	}
	if err := checkDevTransport(ctx, a.cfg.Profile, ev); err != nil {
		return CleanupPrincipal{}, err
	}
	rec, found, err := a.cfg.Cleanups.LookupCleanupByDigest(ctx, sha256.Sum256([]byte(ev.BearerToken)))
	if err != nil || !found {
		return CleanupPrincipal{}, cmp.Or(mapPortError(ctx, err), lookupSecretMismatch(ctx, a.cfg.Secrets, ev.BearerToken), error(errInvalidCredential))
	}
	now, p := a.cfg.Now().UTC(), rec.Principal
	if err := firstErr(
		cond(!validStoredCleanup(rec), errUnavailable),
		cond(p.Audience != AudienceCleanupReport, errAudienceMismatch),
		cond(rec.Revoked, errCredRevoked),
		cond(now.Before(p.IssuedAt) || !now.Before(p.ExpiresAt), errCredExpired),
	); err != nil {
		return CleanupPrincipal{}, err
	}
	return p, firstErr(cond(!validCleanupBinding(target), errInvalidInput), cond(target.TenantID != p.Binding.TenantID, errAssignmentNotFound), cond(target != p.Binding, errNotExecutionOwner))
}

func (a *CleanupAuthority) mintCleanup(p CleanupPrincipal) (IssuedCleanupCredential, StoredCleanupAssignment, error) {
	var raw [cleanupTokenEntropyBytes]byte
	a.entropyMu.Lock()
	_, err := io.ReadFull(a.cfg.Entropy, raw[:])
	a.entropyMu.Unlock()
	if err != nil {
		return IssuedCleanupCredential{}, StoredCleanupAssignment{}, errUnavailable
	}
	token := base64.RawURLEncoding.EncodeToString(raw[:])
	p.Audience = AudienceCleanupReport
	return IssuedCleanupCredential{BearerToken: token, Principal: p}, StoredCleanupAssignment{TokenDigest: sha256.Sum256([]byte(token)), Principal: p}, nil
}

func verifyCleanupEnrollment(ctx context.Context, store EnrollmentStore, b CleanupBinding, now time.Time) error {
	rec, found, err := store.LookupEnrollment(ctx, b.TenantID, b.DeviceID)
	if err != nil || !found {
		return cmp.Or(mapPortError(ctx, err), error(errRuntimeUnenrolled))
	}
	p := rec.Principal
	return firstErr(
		cond(!validEnrolledShape(rec, b.TenantID, b.DeviceID), errUnavailable),
		cond(rec.Revoked, errDeviceRevoked),
		cond(p.OperatorID != b.OperatorID || p.RuntimeID != b.RuntimeID, errAssignmentDenied),
		cond(p.RuntimeGeneration != b.RuntimeGeneration, errCredSuperseded),
		cond(!p.ExpiresAt.IsZero() && !now.Before(p.ExpiresAt), errCredExpired),
	)
}

func lookupCleanupMismatch(ctx context.Context, cleanups CleanupStore, token string) error {
	if cleanups == nil {
		return nil
	}
	_, found, err := cleanups.LookupCleanupByDigest(ctx, sha256.Sum256([]byte(token)))
	return firstErr(mapPortError(ctx, err), cond(found, errAudienceMismatch))
}

func lookupSecretMismatch(ctx context.Context, secrets SecretStore, token string) error {
	if secrets == nil {
		return nil
	}
	_, found, err := secrets.LookupCredential(ctx, token)
	return firstErr(mapPortError(ctx, err), cond(found, errAudienceMismatch))
}
