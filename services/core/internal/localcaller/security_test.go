package localcaller_test

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	lc "github.com/monkeylabx/threadline/services/core/internal/localcaller"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type denialCase struct {
	name string
	op   uint8
	mut  func(*harness)
	want lc.Error
}

func (h *harness) issue(op string, exp *time.Time) (lc.IssueResult, error) {
	h.iReq.OperationID, h.iReq.RequestedExpiresAt = op, exp
	return h.v.IssueLocalCallerReference(context.Background(), h.hEv, h.iReq)
}
func (h *harness) IssueOrReplay(ctx context.Context, in lc.IssueCommitInput, m func() (string, error)) (lc.StoredReference, bool, error) {
	if h.storeErr != nil {
		return lc.StoredReference{}, false, h.storeErr
	}
	return h.MemoryReferenceStore.IssueOrReplay(ctx, in, m)
}
func (h *harness) LookupReference(ctx context.Context, ref string) (lc.StoredReference, bool, error) {
	rec, ok, err := h.MemoryReferenceStore.LookupReference(ctx, ref)
	if ok && h.lookupMut != nil {
		h.lookupMut(&rec)
	}
	return rec, ok, cmp.Or(h.storeErr, err)
}

var denials = []denialCase{
	{"issue/dev-disabled", 0, func(h *harness) { h.profile.DevStaticSessionMapEnabled, h.hEv.RequestedDevMode = false, true }, wUnauth},
	{"issue/prod-downgrade", 0, func(h *harness) { h.profile.Class, h.hEv.RequestedDevMode = lc.DeploymentProduction, true }, wUnauth},
	{"issue/prod-protected", 0, func(h *harness) { h.profile.ProductionProtected = true }, wUnauth},
	{"issue/plaintext-loopback", 0, func(h *harness) { h.hEv.PlaintextLoopback = true }, wUnauth},
	{"issue/non-tls", 0, func(h *harness) { h.hEv.TLSVerified = false }, wUnauth},
	{"issue/renderer", 0, func(h *harness) { h.hEv.CallerKind = lc.CallerKindRenderer }, wPerm},
	{"issue/wrong-caller", 0, func(h *harness) { h.hEv.CallerKind = lc.CallerKindAgentd }, wUnauth},
	{"issue/unmapped-bearer", 0, func(h *harness) { h.hEv.BearerToken = foreignHostTok }, wUnauth},
	{"issue/missing-session-id", 0, func(h *harness) {
		h.hostOverride = &lc.VerifiedHostSession{"tenant-syn-01", "actor-human-syn-01", "device-syn-01", "", "v1", typev1.ActorType_ACTOR_TYPE_HUMAN, lc.AuthModeDevStaticSessionMap, lc.DeploymentDedicatedDev, baseTime.Add(time.Hour), false}
	}, wUnauth},
	{"issue/prod-auth-mode", 0, func(h *harness) {
		h.hostOverride = &lc.VerifiedHostSession{AuthMode: lc.AuthModeProductionDeviceProof, Deployment: lc.DeploymentDedicatedDev}
	}, wUnauth},
	{"issue/unknown-auth-mode", 0, func(h *harness) { h.hostOverride = &lc.VerifiedHostSession{AuthMode: 9} }, wVer},
	{"issue/narrow-tenant", 0, func(h *harness) { h.iReq.ExpectedTenantID = "tenant-foreign-99" }, wPerm},
	{"issue/foreign-rt-tenant", 0, func(h *harness) { h.rtFacts.TenantID = "tenant-foreign-99" }, wPerm},
	{"issue/foreign-rt-op", 0, func(h *harness) { h.rtFacts.OperatorID = "actor-foreign" }, wPerm},
	{"issue/foreign-rt-dev", 0, func(h *harness) { h.rtFacts.DeviceID = "device-foreign" }, wPerm},
	{"issue/revoked-rt", 0, func(h *harness) { h.rtFacts.Revoked = true }, wPerm},
	{"issue/defensive-tenant-rt", 0, func(h *harness) { h.rtFacts.StoreTenantInconsistent = true }, wTenant},
	{"issue/req-exp-at-now", 0, func(h *harness) { h.iReq.RequestedExpiresAt = &baseTime }, wInvalid},
	{"issue/unknown-profile", 0, func(h *harness) { h.iReq.ProtocolProfile = "desktop-agentd-binding/99" }, wVer},
	{"issue/bad-op-space", 0, func(h *harness) { h.iReq.OperationID = "bad op" }, wInvalid},
	{"issue/overflow-gen", 0, func(h *harness) { h.iReq.Linkage.SessionEpoch = lc.MaxSignedBigInt + 1 }, wInvalid},
	{"issue/profile-outage", 0, func(h *harness) { h.profileErr = errors.New("down: " + hostTok) }, wUnavail},
	{"issue/store-outage", 0, func(h *harness) { h.storeErr = errors.New("store: " + hostTok) }, wUnavail},
	{"issue/unknown-clock", 0, func(h *harness) { h.now = time.Time{} }, wUnavail},
	{"check/window-key", 1, func(h *harness) { h.rtAuth.CredentialKind = lc.RuntimeCredentialWindowKey }, wUnauth},
	{"check/unknown-ref", 1, func(h *harness) { h.cReq.CallerReference = "unknown-opaque-ref-0001" }, wUnauth},
	{"check/boundary-expiry", 1, func(h *harness) { h.now = baseTime.Add(lc.MaxTTL) }, wUnauth},
	{"check/restart-lost", 1, func(h *harness) { h.MemoryReferenceStore = lc.NewMemoryReferenceStore() }, wUnauth},
	{"check/wrong-rt-id", 1, func(h *harness) { h.rtAuth.RuntimeID = "runtime-foreign-99" }, wPerm},
	{"check/wrong-rt-gen", 1, func(h *harness) { h.rtAuth.RuntimeGeneration = 9 }, wPerm},
	{"check/cross-tenant", 1, func(h *harness) { h.rtAuth.TenantID = "tenant-foreign-99" }, wPerm},
	{"check/wrong-device", 1, func(h *harness) { h.rtAuth.DeviceID = "device-foreign-99" }, wPerm},
	{"check/wrong-window", 1, func(h *harness) { h.cReq.Linkage.WindowInstanceID = "win-foreign" }, wPerm},
	{"check/wrong-doc-gen", 1, func(h *harness) { h.cReq.Linkage.DocumentGeneration = "doc-foreign" }, wPerm},
	{"check/wrong-sess-epoch", 1, func(h *harness) { h.cReq.Linkage.SessionEpoch = 99 }, wPerm},
	{"check/wrong-bind-gen", 1, func(h *harness) { h.cReq.Linkage.BindingGeneration = 99 }, wPerm},
	{"check/stored-purpose", 1, func(h *harness) { h.lookupMut = func(r *lc.StoredReference) { r.Linkage.Purpose = "locald-context/1" } }, wPerm},
	{"check/stored-tenant", 1, func(h *harness) { h.lookupMut = func(r *lc.StoredReference) { r.StoreTenantInconsistent = true } }, wTenant},
	{"check/wire-purpose", 1, func(h *harness) { h.cReq.Linkage.Purpose = "locald-context/1" }, wInvalid},
	{"check/live-org-off", 1, func(h *harness) { h.idFacts.OrganizationActive = false }, wUnauth},
	{"check/live-member-off", 1, func(h *harness) { h.idFacts.MemberActive = false }, wUnauth},
	{"check/live-dev-revoked", 1, func(h *harness) { h.idFacts.DeviceRevoked = true }, wUnauth},
	{"check/live-sess-off", 1, func(h *harness) { h.idFacts.SessionActive = false }, wUnauth},
	{"check/live-sess-exp", 1, func(h *harness) { h.now = baseTime.Add(2 * time.Minute); h.idFacts.SessionExpiresAt = h.now }, wUnauth},
	{"check/facts-unavail", 1, func(h *harness) { h.idFacts.Available = false }, wUnavail},
	{"check/deadline-5s", 1, func(h *harness) { h.clockStep = lc.RPCDeadline }, wUnavail},
	{"reissue/diff-linkage", 2, func(h *harness) { h.iReq.Linkage.WindowInstanceID = "win-inst-syn-02" }, wConflict},
	{"reissue/diff-expiry", 2, func(h *harness) { h.iReq.RequestedExpiresAt = &t3m }, wConflict},
	{"reissue/expired-receipt", 2, func(h *harness) { h.now = baseTime.Add(lc.MaxTTL) }, wUnauth},
}

func TestIssueAndCheckDenialMatrices(t *testing.T) {
	t.Parallel()
	for _, tc := range denials {
		t.Run(tc.name, func(t *testing.T) {
			h, ref := newHarness(t), ""
			if tc.op != 0 {
				iss, _ := h.issue("op-issue-syn-01", nil)
				ref, h.cReq.CallerReference = iss.CallerReference, iss.CallerReference
			}
			tc.mut(h)
			err, bad := error(nil), false
			if tc.op == 1 {
				got, e := h.v.CheckLocalCallerReference(t.Context(), h.rEv, h.cReq)
				err, bad = e, got != (lc.CheckResult{})
			} else {
				got, e := h.v.IssueLocalCallerReference(t.Context(), h.hEv, h.iReq)
				err, bad = e, got != (lc.IssueResult{})
			}
			assertErr(t, err, tc.want, ref)
			if bad {
				t.Fatalf("non-zero result on error")
			}
		})
	}
}

func TestRNGCancelConstructorsAndRedaction(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), t.Context()
	badRNG, _ := lc.NewVerifier(lc.VerifierConfig{h, h, h, h, h, func() (time.Time, bool) { return baseTime, true }, iotest.ErrReader(errors.New("rng: " + hostTok))})
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	_, e1 := badRNG.IssueLocalCallerReference(ctx, h.hEv, h.iReq)
	_, e2 := h.v.IssueLocalCallerReference(canceled, h.hEv, h.iReq)
	_, e3 := (lc.RuntimeIdentityAdapter{}).VerifyRuntime(ctx, h.rEv)
	for _, err := range []error{e1, e2, e3, (*lc.Verifier)(nil).RevokeReference(ctx, "tenant-syn-01", "ref-1")} {
		assertErr(t, err, wUnavail)
	}
	_, c1 := lc.NewVerifier(lc.VerifierConfig{})
	_, c2 := lc.NewDevStaticSessionMap([]lc.DevSessionEntry{{hostTok, lc.VerifiedHostSession{TenantID: "t", ActorID: "a", DeviceID: "d", PolicyVersion: "v1", ActorType: typev1.ActorType_ACTOR_TYPE_HUMAN, Deployment: lc.DeploymentDedicatedDev, ExpiresAt: baseTime}}})
	if c1 == nil || c2 == nil || strings.Contains(fmt.Sprintf("%s|%v|%+v|%#v|%s|%v|%+v|%#v", h.hEv, h.hEv, h.hEv, h.hEv, lc.DevSessionEntry{BearerToken: hostTok}, lc.DevSessionEntry{BearerToken: hostTok}, lc.DevSessionEntry{BearerToken: hostTok}, lc.DevSessionEntry{BearerToken: hostTok}), hostTok) {
		t.Fatalf("constructors/redaction failed: %v %v", c1, c2)
	}
}

func TestCapacityLimitsNoEviction(t *testing.T) {
	t.Parallel()
	h, ctx, active := newHarness(t), t.Context(), make([]string, lc.MaxActiveReferencesPerHost)
	for i := range active {
		r, _ := h.issue(fmt.Sprintf("op-a-%d", i), nil)
		active[i] = r.CallerReference
	}
	_, e1 := h.issue("op-a-over", nil)
	h.cReq.CallerReference = active[0]
	if _, err := h.v.CheckLocalCallerReference(ctx, h.rEv, h.cReq); err != nil {
		t.Fatalf("active ref evicted: %v", err)
	}
	for _, ref := range active {
		_ = h.v.RevokeReference(ctx, "tenant-syn-01", ref)
	}
	for i := lc.MaxActiveReferencesPerHost; i < lc.MaxReceiptsPerLaunchNamespace; i++ {
		r, _ := h.issue(fmt.Sprintf("op-r-%d", i), nil)
		_ = h.v.RevokeReference(ctx, "tenant-syn-01", r.CallerReference)
	}
	_, e2 := h.issue("op-r-over", nil)
	_, e3 := h.issue("op-a-0", nil)
	assertErr(t, e1, wRate)
	assertErr(t, e2, wRate)
	assertErr(t, e3, wUnauth)
}
