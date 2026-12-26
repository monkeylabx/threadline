package localcaller

import (
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"slices"
	"strings"
	"time"

	ri "github.com/monkeylabx/threadline/services/core/internal/runtimeidentity"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

const tokenChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~+/"

// DevSessionEntry configures one explicit NOT PRODUCTION static dev Session.
type DevSessionEntry struct {
	BearerToken string
	Session     VerifiedHostSession
}

func (DevSessionEntry) String() string   { return "<redacted-dev-session-entry>" }
func (DevSessionEntry) GoString() string { return "<redacted-dev-session-entry>" }

type storedDevSession struct {
	digest  [32]byte
	session VerifiedHostSession
}

// DevStaticSessionMap is an immutable server-owned NOT PRODUCTION dev Session map.
type DevStaticSessionMap struct{ entries []storedDevSession }

func NewDevStaticSessionMap(entries []DevSessionEntry) (*DevStaticSessionMap, error) {
	out := make([]storedDevSession, 0, len(entries))
	for _, e := range entries {
		d, s := sha256.Sum256([]byte(e.BearerToken)), e.Session
		dup := slices.ContainsFunc(out, func(x storedDevSession) bool { return subtle.ConstantTimeCompare(x.digest[:], d[:]) == 1 })
		if !validBearerToken(e.BearerToken) || !validIdentifiers(s.TenantID, s.ActorID, s.DeviceID, s.SessionID, s.PolicyVersion) || s.ActorType != typev1.ActorType_ACTOR_TYPE_HUMAN || s.Deployment != DeploymentDedicatedDev || s.ExpiresAt.IsZero() || dup {
			return nil, errInvalidInput
		}
		s.AuthMode, s.ExpiresAt = AuthModeDevStaticSessionMap, s.ExpiresAt.UTC()
		out = append(out, storedDevSession{d, s})
	}
	return &DevStaticSessionMap{out}, cond(len(out) == 0, errInvalidInput)
}

func (m *DevStaticSessionMap) VerifyHostSession(ctx context.Context, ev TransportEvidence) (VerifiedHostSession, error) {
	if err := cmp.Or(cond(ctx.Err() != nil, errUnavailable), cond(!ev.TLSVerified || ev.PlaintextLoopback, errInvalidTransport), cond(m == nil || !validBearerToken(ev.BearerToken), errInvalidSession)); err != nil {
		return VerifiedHostSession{}, err
	}
	d, matched, found := sha256.Sum256([]byte(ev.BearerToken)), VerifiedHostSession{}, false
	for _, e := range m.entries {
		if subtle.ConstantTimeCompare(e.digest[:], d[:]) == 1 {
			matched, found = e.session, true
		}
	}
	return matched, cond(!found, errInvalidSession)
}

func validBearerToken(v string) bool {
	base := strings.TrimRight(v, "=")
	return len(v) >= MinSecretBytes && len(v) <= MaxSecretBytes && base != "" && !strings.ContainsFunc(base, func(r rune) bool { return !strings.ContainsRune(tokenChars, r) })
}

// RuntimeIdentityAdapter adapts #362's runtimeidentity.Verifier to RuntimeVerifier.
type RuntimeIdentityAdapter struct{ Verifier *ri.Verifier }

func (a RuntimeIdentityAdapter) VerifyRuntime(ctx context.Context, ev TransportEvidence) (AuthenticatedRuntime, error) {
	if a.Verifier == nil {
		return AuthenticatedRuntime{}, errUnavailable
	}
	p, err := a.Verifier.VerifyRuntime(ctx, ri.TransportEvidence{TLSVerified: ev.TLSVerified && !ev.PlaintextLoopback, GatewayAuthenticated: ev.GatewayAuthenticated, BearerToken: ev.BearerToken}, ri.RuntimeAssertions{})
	if err != nil {
		riErr, isRI := errors.AsType[*ri.Error](err)
		return AuthenticatedRuntime{}, cmp.Or(cond(ctx.Err() != nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || (isRI && riErr.Status == ri.StatusUnavailable), errUnavailable), errRuntimeUnauth)
	}
	return AuthenticatedRuntime{RuntimeFacts{p.TenantID, p.OperatorID, p.DeviceID, p.RuntimeID, p.RuntimeGeneration, true, false, false}, RuntimeCredentialIdentity, p.ExpiresAt}, nil
}

func cond(fail bool, err error) error {
	if fail {
		return err
	}
	return nil
}
func mapPortErr(ctx context.Context, err error) error {
	if typed, ok := errors.AsType[*Error](err); ok && ctx.Err() == nil {
		return typed
	}
	return cond(err != nil, errUnavailable)
}
func checkElapsed(clock Clock, ctx context.Context, startedAt time.Time) (time.Time, error) {
	now, ok := clock()
	utc := now.UTC()
	return utc, cond(ctx.Err() != nil || !ok || now.IsZero() || utc.Sub(startedAt) < 0 || utc.Sub(startedAt) >= RPCDeadline, errUnavailable)
}
