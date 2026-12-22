package taskencoding_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/taskencoding"
	"github.com/monkeylabx/threadline/services/internal/rpcmiddleware"
)

const fixtureDir = "../../../../test/fixtures/proto/slice-a-authored-fields"

type (
	fixedClock struct{ t time.Time }
	fixedPol   struct {
		pol taskencoding.OperatorPolicy
		err error
	}
	wireOfferSuite struct {
		OfferCases []struct {
			ID     string
			Policy map[string]any
			Offers []taskencoding.Offer
			Expect struct{ Status, Code string }
		} `json:"offerCases"`
	}
)

func (c fixedClock) Now() time.Time { return c.t }
func (p fixedPol) ResolvePolicy(context.Context) (taskencoding.OperatorPolicy, error) {
	return p.pol, p.err
}

var (
	tNow        = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	classByName = map[any]taskencoding.DeploymentClass{"dedicated-dev": taskencoding.ClassDedicatedDev, "production": taskencoding.ClassProduction}
	modeByName  = map[any]taskencoding.ProfileMode{"dev-authored": taskencoding.ModeDevAuthored, "encrypted-only": taskencoding.ModeEncryptedOnly}
)

func devPolicy() taskencoding.OperatorPolicy {
	return taskencoding.OperatorPolicy{Available: true, Configured: true, DevEnabled: true, DeploymentID: "dev-1", DeploymentClass: taskencoding.ClassDedicatedDev, PolicyGeneration: "7", Mode: taskencoding.ModeDevAuthored}
}

func newTestGate(now time.Time, pol taskencoding.OperatorPolicy, store taskencoding.BindingStore) *taskencoding.Gate {
	return taskencoding.NewGate(taskencoding.Dependencies{Clock: fixedClock{t: now}, Policy: fixedPol{pol: pol}, Bindings: store})
}

func humanPrincipal(tenant, actorID, device, sess, gen string) taskencoding.Principal {
	return taskencoding.Principal{Authenticated: true, Current: true, CurrentPermission: true, Kind: taskencoding.PrincipalHuman, TenantID: tenant, Actor: standing.ActorRef{Type: rpcmiddleware.ActorTypeHuman, ID: actorID}, DeviceID: device, HumanSession: taskencoding.HumanSessionRef{SessionID: sess, SessionGeneration: gen}}
}

func assertRefusal(t *testing.T, id string, allowed bool, r, want taskencoding.Refusal) {
	t.Helper()
	if want == (taskencoding.Refusal{}) {
		if !allowed || r.Refused() {
			t.Fatalf("%s: expected OK, got %+v", id, r)
		}
		return
	}
	if allowed || r.Status != want.Status || r.Code != want.Code {
		t.Fatalf("%s: got (%v, %s/%s), want (%s/%s)", id, allowed, r.Status, r.Code, want.Status, want.Code)
	}
}

func TestWireOfferVectorsConformance(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(fixtureDir, "wire-vectors.json"))
	var wire wireOfferSuite
	if err != nil || json.Unmarshal(raw, &wire) != nil || len(wire.OfferCases) != 13 {
		t.Fatalf("load wire-vectors.json offerCases failed")
	}
	p := humanPrincipal("t1", "u1", "d1", "s1", "7")
	for _, oc := range wire.OfferCases {
		pol := taskencoding.OperatorPolicy{Available: true, Configured: len(oc.Policy) > 0, DeploymentID: "dev-1", PolicyGeneration: "7", DevEnabled: oc.Policy["devEnabled"] == true, DeploymentClass: classByName[oc.Policy["deploymentClass"]], Mode: modeByName[oc.Policy["mode"]]}
		d, _ := newTestGate(tNow, pol, taskencoding.NewMemoryBindingStore(4, nil)).NegotiateAuthoredProfile(context.Background(), p, oc.Offers)
		want := taskencoding.Refusal{Status: taskencoding.Status(oc.Expect.Status), Code: taskencoding.Code(oc.Expect.Code)}
		if oc.Expect.Status == "OK" {
			want = taskencoding.Refusal{}
		}
		assertRefusal(t, oc.ID, d.Allowed, d.Refusal, want)
	}
}

func TestNegotiationPolicyGuards(t *testing.T) {
	devOffer := []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}}
	encProf := taskencoding.TaskProfile{Mode: taskencoding.ModeEncryptedOnly, ProfileID: "tl-mls-1", FormatVersion: 1}
	unsupported := taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported}
	pEnc, pUnavail, pDis, pBadDep, pNoGen := devPolicy(), devPolicy(), devPolicy(), devPolicy(), devPolicy()
	pEnc.Mode, pEnc.DevEnabled, pEnc.AllowedEncrypted = taskencoding.ModeEncryptedOnly, false, []taskencoding.TaskProfile{encProf}
	pUnavail.Available, pDis.DevEnabled, pBadDep.DeploymentID, pNoGen.PolicyGeneration = false, false, "bad id", ""
	for _, tc := range []struct {
		id     string
		pol    taskencoding.OperatorPolicy
		offers []taskencoding.Offer
		want   taskencoding.Refusal
	}{
		{"encrypted-only-ok", pEnc, []taskencoding.Offer{{ProfileID: "tl-mls-1", FormatVersion: 1}}, taskencoding.Refusal{}},
		{"omit-format-version", devPolicy(), []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, OmitFormatVersion: true}}, taskencoding.Refusal{Status: taskencoding.StatusInvalidArgument}},
		{"policy-unavailable", pUnavail, devOffer, taskencoding.Refusal{Status: taskencoding.StatusUnavailable}},
		{"dev-disabled", pDis, devOffer, unsupported},
		{"bad-deployment-id", pBadDep, devOffer, unsupported},
		{"empty-policy-gen", pNoGen, devOffer, unsupported},
	} {
		d, _ := newTestGate(tNow, tc.pol, taskencoding.NewMemoryBindingStore(4, nil)).NegotiateAuthoredProfile(context.Background(), humanPrincipal("t1", "u1", "d1", "s1", "7"), tc.offers)
		assertRefusal(t, tc.id, d.Allowed, d.Refusal, tc.want)
	}
}

func TestBindingOwnershipFreshnessAndControlMatrix(t *testing.T) {
	pol, store := devPolicy(), taskencoding.NewMemoryBindingStore(8, nil)
	g, base := newTestGate(tNow, pol, store), humanPrincipal("t1", "u1", "d1", "s1", "7")
	offer := []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}}
	neg, _ := g.NegotiateAuthoredProfile(context.Background(), base, offer)
	rtNeg, _ := g.NegotiateAuthoredProfile(context.Background(), runtimePrincipal("t1", "a1", "d1", "rt-1", "7"), offer)
	verifyBindingMatrixCases(t, store, pol, base, neg.Binding)
	verifyRuntimeAndControlCases(t, store, pol, rtNeg.Binding)
}

func verifyBindingMatrixCases(t *testing.T, store *taskencoding.MemoryBindingStore, pol taskencoding.OperatorPolicy, base taskencoding.Principal, b taskencoding.Binding) {
	t.Helper()
	permDenied := taskencoding.Refusal{Status: taskencoding.StatusPermissionDenied, Code: taskencoding.CodePermissionDenied}
	unsupported := taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported}
	unauth, revoked, noPerm := base, base, base
	unauth.Authenticated, revoked.Current, noPerm.CurrentPermission = false, false, false
	polGen8, polDep2 := pol, pol
	polGen8.PolicyGeneration, polDep2.DeploymentID = "8", "dev-2"
	for _, tc := range []struct {
		id, handle string
		now        time.Time
		pol        taskencoding.OperatorPolicy
		caller     taskencoding.Principal
		want       taskencoding.Refusal
	}{
		{"valid-binding", b.Handle, tNow, pol, base, taskencoding.Refusal{}},
		{"missing-auth", b.Handle, tNow, pol, unauth, taskencoding.Refusal{Status: taskencoding.StatusUnauthenticated}},
		{"revoked-principal", b.Handle, tNow, pol, revoked, permDenied},
		{"permission-denied", b.Handle, tNow, pol, noPerm, permDenied},
		{"foreign-tenant", b.Handle, tNow, pol, humanPrincipal("t-other", "u1", "d1", "s1", "7"), permDenied},
		{"other-actor", b.Handle, tNow, pol, humanPrincipal("t1", "u-other", "d1", "s1", "7"), permDenied},
		{"other-device", b.Handle, tNow, pol, humanPrincipal("t1", "u1", "d-other", "s1", "7"), permDenied},
		{"human-handle-on-runtime", b.Handle, tNow, pol, runtimePrincipal("t1", "u1", "d1", "rt-1", "7"), permDenied},
		{"missing-handle", "", tNow, pol, base, unsupported},
		{"exact-expiry", b.Handle, b.ExpiresAt, pol, base, unsupported},
		{"stale-session-gen", b.Handle, tNow, pol, humanPrincipal("t1", "u1", "d1", "s1", "8"), unsupported},
		{"other-session-id", b.Handle, tNow, pol, humanPrincipal("t1", "u1", "d1", "s2", "7"), unsupported},
		{"stale-policy-gen", b.Handle, tNow, polGen8, base, unsupported},
		{"wrong-deployment", b.Handle, tNow, polDep2, base, unsupported},
	} {
		d, _ := newTestGate(tc.now, tc.pol, store).AdmitBinding(context.Background(), tc.caller, tc.handle)
		assertRefusal(t, tc.id, d.Allowed, d.Refusal, tc.want)
		if !d.Allowed && (d.Audit().SelectedProfileID != "" || d.Audit().DeploymentID != "") {
			t.Fatalf("%s: leaked profile/deployment in denial audit: %+v", tc.id, d.Audit())
		}
	}
}
