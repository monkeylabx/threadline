package localcaller_test

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	lc "github.com/monkeylabx/threadline/services/core/internal/localcaller"
	ri "github.com/monkeylabx/threadline/services/core/internal/runtimeidentity"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

const (
	hostTok, foreignHostTok       = "dev-host-session-secret-token-0001", "dev-host-foreign-secret-token-0002"
	rtTok, humanRtTok, cleanRtTok = "dev-runtime-secret-high-entropy-01", "dev-human-audience-secret-token-02", "dev-cleanup-audience-secret-tok-03"
	wantNSHex, wantProjHex        = "7468726561646c696e652e6c6f63616c2d63616c6c65722d7265662d6e732f31000000000d74656e616e742d73796e2d3031000000126163746f722d68756d616e2d73796e2d30310000000d6465766963652d73796e2d30310000000e73657373696f6e2d73796e2d30310000000f686f73742d696e632d73796e2d30310000000f6f702d69737375652d73796e2d3031", "fe8c2401e4f7ed11ac6778172b764f72fa9e591cf7a0f0a294276a210645e1fe"
)

var baseTime, t3m = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(2030, 1, 1, 0, 3, 0, 0, time.UTC)
var devHostMap, _ = lc.NewDevStaticSessionMap([]lc.DevSessionEntry{{hostTok, lc.VerifiedHostSession{"tenant-syn-01", "actor-human-syn-01", "device-syn-01", "session-syn-01", "policy-v1", typev1.ActorType_ACTOR_TYPE_HUMAN, lc.AuthModeDevStaticSessionMap, lc.DeploymentDedicatedDev, baseTime.Add(time.Hour), false}}})
var wUnauth, wPerm, wTenant, wVer, wInvalid, wUnavail, wConflict, wRate = lc.Error{Status: lc.StatusUnauthenticated}, lc.Error{Status: lc.StatusPermissionDenied, Code: typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED}, lc.Error{Status: lc.StatusPermissionDenied, Code: typev1.ErrorCode_ERROR_CODE_TENANT_MISMATCH}, lc.Error{Status: lc.StatusUnimplemented, Code: typev1.ErrorCode_ERROR_CODE_ENVELOPE_VERSION_UNSUPPORTED}, lc.Error{Status: lc.StatusInvalidArg}, lc.Error{Status: lc.StatusUnavailable}, lc.Error{Status: lc.StatusAlreadyExists, Code: typev1.ErrorCode_ERROR_CODE_IDEMPOTENCY_CONFLICT}, lc.Error{Status: lc.StatusResourceExhausted, Code: typev1.ErrorCode_ERROR_CODE_RATE_LIMITED}

type harness struct {
	*lc.MemoryReferenceStore
	now                  time.Time
	clockStep            time.Duration
	profile              lc.DeploymentProfile
	profileErr, storeErr error
	hostOverride         *lc.VerifiedHostSession
	lookupMut            func(*lc.StoredReference)
	rtAuth               lc.AuthenticatedRuntime
	idFacts              lc.IdentityFacts
	rtFacts              lc.RuntimeFacts
	v                    *lc.Verifier
	hEv, rEv             lc.TransportEvidence
	iReq                 lc.IssueRequest
	cReq                 lc.CheckRequest
}

func (h *harness) CurrentProfile(ctx context.Context) (lc.DeploymentProfile, error) {
	return h.profile, cmp.Or(h.profileErr, ctx.Err())
}
func (h *harness) VerifyHostSession(ctx context.Context, ev lc.TransportEvidence) (lc.VerifiedHostSession, error) {
	if h.hostOverride != nil {
		return *h.hostOverride, nil
	}
	return devHostMap.VerifyHostSession(ctx, ev)
}
func (h *harness) VerifyRuntime(context.Context, lc.TransportEvidence) (lc.AuthenticatedRuntime, error) {
	return h.rtAuth, nil
}
func (h *harness) ResolveFacts(ctx context.Context, _ lc.FactQuery) (lc.IdentityFacts, lc.RuntimeFacts, error) {
	if h.clockStep != 0 {
		h.now = h.now.Add(h.clockStep)
	}
	return h.idFacts, h.rtFacts, ctx.Err()
}
func (h *harness) ResolveRuntimeFacts(_ context.Context, q ri.FactQuery) (ri.CurrentFacts, error) {
	return ri.CurrentFacts{Available: true, OrganizationActive: true, OperatorActive: true, DeviceExists: true, DeviceAuthorized: true, RuntimeAllowed: true, TenantID: q.TenantID, OperatorID: q.OperatorID, DeviceID: q.DeviceID, DeviceOwnerID: q.OperatorID, AssignedRuntimeID: "runtime-syn-01"}, nil
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	link := lc.Linkage{"runtime-syn-01", "host-inc-syn-01", "agentd-inc-syn-01", "win-inst-syn-01", "doc-gen-syn-01", lc.PurposeAgentdLocal, 7, 3, 1}
	rtFacts := lc.RuntimeFacts{"tenant-syn-01", "actor-human-syn-01", "device-syn-01", "runtime-syn-01", 7, true, false, false}
	h := &harness{lc.NewMemoryReferenceStore(), baseTime, 0, lc.DeploymentProfile{lc.DeploymentDedicatedDev, true, false}, nil, nil, nil, nil, lc.AuthenticatedRuntime{rtFacts, lc.RuntimeCredentialIdentity, baseTime.Add(time.Hour)}, lc.IdentityFacts{"tenant-syn-01", "actor-human-syn-01", "device-syn-01", "session-syn-01", typev1.ActorType_ACTOR_TYPE_HUMAN, true, true, true, true, true, false, false, baseTime.Add(time.Hour)}, rtFacts, nil, lc.TransportEvidence{TLSVerified: true, CallerKind: lc.CallerKindNativeHost, BearerToken: hostTok}, lc.TransportEvidence{TLSVerified: true, GatewayAuthenticated: true, CallerKind: lc.CallerKindAgentd, BearerToken: rtTok}, lc.IssueRequest{lc.ProtocolProfile, "op-issue-syn-01", "tenant-syn-01", "actor-human-syn-01", "device-syn-01", "session-syn-01", link, nil}, lc.CheckRequest{lc.ProtocolProfile, "", "runtime-syn-01", "device-syn-01", 7, link}}
	h.v, _ = lc.NewVerifier(lc.VerifierConfig{h, h, h, h, h, func() (time.Time, bool) { return h.now, !h.now.IsZero() }, nil})
	return h
}

func assertErr(t *testing.T, err error, want lc.Error, secrets ...string) {
	t.Helper()
	got, ok := errors.AsType[*lc.Error](err)
	if !ok || got.Status != want.Status || got.Code != want.Code || got.ErrorDetail().GetCode() != want.Code || got.ErrorDetail().GetSubjectId() != "" {
		t.Fatalf("err=%v (%+v), want (%s, %v)", err, got, want.Status, want.Code)
	}
	s := fmt.Sprintf("%v|%s|%#v|%+v|%v", got, got.String(), got, got, got.ErrorDetail())
	if slices.ContainsFunc(append([]string{hostTok, foreignHostTok, rtTok, humanRtTok, cleanRtTok, "session-syn-01", "tenant-foreign-99"}, secrets...), func(sec string) bool { return sec != "" && strings.Contains(s, sec) }) {
		t.Fatalf("error leaked secret: %s", s)
	}
}

func TestCanonicalIssueCheckRetryClampingAndRevoke(t *testing.T) {
	t.Parallel()
	h, ctx, t90, t10m := newHarness(t), t.Context(), baseTime.Add(90*time.Second), baseTime.Add(10*time.Minute)
	nsHex, proj := hex.EncodeToString(lc.CanonicalRetryNamespace(lc.LaunchScope{"tenant-syn-01", "actor-human-syn-01", "device-syn-01", "session-syn-01", "host-inc-syn-01"}, h.iReq.OperationID)), sha256.Sum256(lc.CanonicalIssuanceProjection(h.iReq))
	iss, e1 := h.issue("op-issue-syn-01", nil)
	h.now, h.iReq.ExpectedTenantID, h.cReq.CallerReference = baseTime.Add(45*time.Second), "", iss.CallerReference
	rep, e2 := h.issue("op-issue-syn-01", nil)
	chk, e3 := h.v.CheckLocalCallerReference(ctx, h.rEv, h.cReq)
	r90, e4 := h.issue("op-90s", &t90)
	r5m, e5 := h.issue("op-10m", &t10m)
	h.idFacts.SessionExpiresAt = h.now.Add(2 * time.Minute)
	rSess, e6 := h.issue("op-sess", nil)
	_ = h.v.RevokeReference(ctx, "tenant-foreign-99", iss.CallerReference)
	_, e7 := h.v.CheckLocalCallerReference(ctx, h.rEv, h.cReq)
	if slices.Contains([]bool{nsHex == wantNSHex, hex.EncodeToString(proj[:]) == wantProjHex, e1 == nil, !iss.ReceiptReplayed, iss.ReferenceVersion == 1, iss.Principal.AuthMode == lc.AuthModeDevStaticSessionMap, len(iss.CallerReference) == 43, iss.ExpiresAt.Sub(iss.IssuedAt) == lc.MaxTTL, e2 == nil, rep.ReceiptReplayed, rep.CallerReference == iss.CallerReference, rep.ExpiresAt.Equal(iss.ExpiresAt), e3 == nil, chk.Principal == iss.Principal, chk.Linkage == iss.Linkage, chk.CheckedAt.Equal(h.now), !strings.Contains(fmt.Sprintf("%+v|%+v", iss, chk), hostTok), !strings.Contains(fmt.Sprintf("%+v|%+v", iss, chk), rtTok), e4 == nil, r90.ExpiresAt.Sub(r90.IssuedAt) == 45*time.Second, e5 == nil, r5m.ExpiresAt.Sub(r5m.IssuedAt) == lc.MaxTTL, e6 == nil, rSess.ExpiresAt.Sub(rSess.IssuedAt) == 2*time.Minute, e7 == nil}, false) {
		t.Fatalf("positive/clamping flow failed: %v %v %v %v %v %v %v", e1, e2, e3, e4, e5, e6, e7)
	}
	_ = h.v.RevokeReference(ctx, "tenant-syn-01", iss.CallerReference)
	_, e8 := h.v.CheckLocalCallerReference(ctx, h.rEv, h.cReq)
	_, e9 := h.issue("op-issue-syn-01", nil)
	assertErr(t, e8, wUnauth, iss.CallerReference)
	assertErr(t, e9, wUnauth, iss.CallerReference)
}

func TestRuntimeIdentityAdapterAndConcurrentRace(t *testing.T) {
	t.Parallel()
	h, ctx, c1 := newHarness(t), t.Context(), ri.CredentialRecord{CredentialID: "c1", TenantID: "tenant-syn-01", OperatorID: "actor-human-syn-01", DeviceID: "device-syn-01", RuntimeID: "runtime-syn-01", CredentialVersion: 1, RuntimeGeneration: 7, Audience: ri.AudienceRuntimeControl, Deployment: ri.DeploymentDedicatedDev, ExpiresAt: baseTime.Add(time.Hour)}
	c2, c3 := c1, c1
	c2.CredentialID, c2.Audience, c3.CredentialID, c3.Audience = "c2", ri.AudienceHumanSession, "c3", ri.AudienceCleanupReport
	secrets, _ := ri.NewStaticSecretStore([]ri.SecretEntry{{BearerToken: rtTok, Record: c1}, {BearerToken: humanRtTok, Record: c2}, {BearerToken: cleanRtTok, Record: c3}})
	riV, _ := ri.NewVerifier(ri.VerifierConfig{Profile: ri.DeploymentProfile{Class: ri.DeploymentDedicatedDev, DevRuntimeEnabled: true}, Secrets: secrets, Facts: h, Enrollments: ri.NewMemoryEnrollmentStore(), Now: func() time.Time { return baseTime }})
	_, _ = riV.EnrollRuntime(ctx, ri.TransportEvidence{TLSVerified: true, GatewayAuthenticated: true, BearerToken: rtTok}, ri.EnrollRequest{DeviceID: "device-syn-01", AgentdVersion: "1"})
	v, _ := lc.NewVerifier(lc.VerifierConfig{h, h, lc.RuntimeIdentityAdapter{Verifier: riV}, h, h, func() (time.Time, bool) { return h.now, true }, nil})
	iss, _ := v.IssueLocalCallerReference(ctx, h.hEv, h.iReq)
	h.cReq.CallerReference, h.iReq.OperationID = iss.CallerReference, "op-race"
	var wg sync.WaitGroup
	refs, chkErrs := make([]string, 8), make([]error, 8)
	for i := range refs {
		wg.Go(func() {
			r, _ := v.IssueLocalCallerReference(ctx, h.hEv, h.iReq)
			_, chkErrs[i] = v.CheckLocalCallerReference(ctx, h.rEv, h.cReq)
			refs[i] = r.CallerReference
		})
	}
	wg.Wait()
	_ = secrets.Revoke("tenant-syn-01", "c1")
	for _, tok := range []string{rtTok, humanRtTok, cleanRtTok, "unknown-runtime-token-00000001"} {
		_, err := v.CheckLocalCallerReference(ctx, lc.TransportEvidence{TLSVerified: true, GatewayAuthenticated: true, CallerKind: lc.CallerKindAgentd, BearerToken: tok}, h.cReq)
		assertErr(t, err, wUnauth, iss.CallerReference)
	}
	if slices.ContainsFunc(refs, func(r string) bool { return r == "" || r != refs[0] }) || slices.ContainsFunc(chkErrs, func(e error) bool { return e != nil }) {
		t.Fatalf("adapter/race failed: refs=%v chkErrs=%v", refs, chkErrs)
	}
}
