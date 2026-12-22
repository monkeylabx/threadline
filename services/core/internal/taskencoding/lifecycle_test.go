package taskencoding_test

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/taskencoding"
	"github.com/monkeylabx/threadline/services/internal/rpcmiddleware"
)

func runtimePrincipal(tenant, agentID, device, rtID, gen string) taskencoding.Principal {
	return taskencoding.Principal{Authenticated: true, Current: true, CurrentPermission: true, Kind: taskencoding.PrincipalRuntime, TenantID: tenant, Actor: standing.ActorRef{Type: rpcmiddleware.ActorTypeAgent, ID: agentID}, DeviceID: device, Runtime: taskencoding.RuntimeRef{RuntimeID: rtID, RuntimeGeneration: gen}}
}

func verifyRuntimeAndControlCases(t *testing.T, store *taskencoding.MemoryBindingStore, pol taskencoding.OperatorPolicy, rtBind taskencoding.Binding) {
	t.Helper()
	disabledPol := pol
	disabledPol.DevEnabled = false
	g, gDisabled := newTestGate(tNow, pol, store), newTestGate(tNow, disabledPol, store)
	d, _ := g.AdmitBinding(context.Background(), runtimePrincipal("t1", "a1", "d1", "rt-1", "8"), rtBind.Handle)
	assertRefusal(t, "stale-runtime-gen", d.Allowed, d.Refusal, taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported})

	caller := humanPrincipal("t1", "u1", "d1", "s1", "7")
	for _, op := range []taskencoding.MetadataOp{taskencoding.MetadataOpCancelRun, taskencoding.MetadataOpRunRead, taskencoding.MetadataOpLocalStop, taskencoding.MetadataOpReportCleanup, taskencoding.MetadataOpRevocationDelivery} {
		if md, err := gDisabled.AdmitMetadataControl(context.Background(), caller, op); err != nil || !md.Allowed {
			t.Fatalf("metadata op %d must remain usable when dev policy is disabled: %+v %v", op, md, err)
		}
	}
	ed, _ := g.RejectUnsupportedEdit(context.Background(), caller)
	assertRefusal(t, "editing-unsupported", ed.Allowed, ed.Refusal, taskencoding.Refusal{Status: taskencoding.StatusUnimplemented})
}

func TestBindingReuseClampingRestartAndPurge(t *testing.T) {
	pol := devPolicy()
	store := taskencoding.NewMemoryBindingStore(1, nil)
	g := newTestGate(tNow, pol, store)
	p := humanPrincipal("t1", "u1", "d1", "s1", "7")
	p.ExpiresAt = tNow.Add(2 * time.Minute)
	offers := []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}}

	first, _ := g.NegotiateAuthoredProfile(context.Background(), p, offers)
	reused, _ := newTestGate(tNow.Add(30*time.Second), pol, store).NegotiateAuthoredProfile(context.Background(), p, offers)
	if !reused.Allowed || !reused.Reused || reused.Binding.Handle != first.Binding.Handle || !reused.Binding.ExpiresAt.Equal(p.ExpiresAt) {
		t.Fatalf("expected compatible renegotiation reuse without expiry extension, got %+v", reused)
	}
	bad, _ := g.NegotiateAuthoredProfile(context.Background(), p, []taskencoding.Offer{{ProfileID: "unknown", FormatVersion: 1}})
	assertRefusal(t, "incompatible-reoffer", bad.Allowed, bad.Refusal, taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported})
	adm, _ := g.AdmitBinding(context.Background(), p, first.Binding.Handle)
	assertRefusal(t, "intact-after-bad-offer", adm.Allowed, adm.Refusal, taskencoding.Refusal{})
	verifyRestartAndExpiryPurge(t, pol, store, p, first.Binding.Handle)
}

func verifyRestartAndExpiryPurge(t *testing.T, pol taskencoding.OperatorPolicy, store *taskencoding.MemoryBindingStore, p taskencoding.Principal, handle string) {
	t.Helper()
	lost, _ := newTestGate(tNow, pol, taskencoding.NewMemoryBindingStore(1, nil)).AdmitBinding(context.Background(), p, handle)
	assertRefusal(t, "core-restart", lost.Allowed, lost.Refusal, taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported})

	atExpiry := newTestGate(p.ExpiresAt, pol, store)
	exp, _ := atExpiry.AdmitBinding(context.Background(), p, handle)
	assertRefusal(t, "cred-expired", exp.Allowed, exp.Refusal, taskencoding.Refusal{Status: taskencoding.StatusUnauthenticated})

	fresh, _ := atExpiry.NegotiateAuthoredProfile(context.Background(), humanPrincipal("t1", "u2", "d2", "s2", "1"), []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}})
	assertRefusal(t, "purge-expired-slot", fresh.Allowed, fresh.Refusal, taskencoding.Refusal{})
}

func TestEncryptedOnlyRuntimeAndConcurrentCapacity(t *testing.T) {
	allowed := []taskencoding.TaskProfile{{Mode: taskencoding.ModeEncryptedOnly, ProfileID: "bad id", FormatVersion: 1}, {Mode: taskencoding.ModeEncryptedOnly, ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}, {Mode: taskencoding.ModeEncryptedOnly, ProfileID: "tl-mls-2", FormatVersion: 1}, {Mode: taskencoding.ModeEncryptedOnly, ProfileID: "tl-mls-1", FormatVersion: 1}}
	pol := taskencoding.OperatorPolicy{Available: true, Configured: true, DeploymentID: "prod-1", DeploymentClass: taskencoding.ClassProduction, PolicyGeneration: "p1", Mode: taskencoding.ModeEncryptedOnly, AllowedEncrypted: allowed}
	store := taskencoding.NewMemoryBindingStore(4, nil)
	g := newTestGate(tNow, pol, store)
	fake, _ := g.NegotiateAuthoredProfile(context.Background(), runtimePrincipal("t1", "a1", "d1", "rt-1", "1"), []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}})
	assertRefusal(t, "enc-rejects-dev", fake.Allowed, fake.Refusal, taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeCryptoProfileUnsupported})

	var wg sync.WaitGroup
	for i := range 16 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			p := humanPrincipal("t1", fmt.Sprintf("u-%d", idx%6), "d1", "s1", "1")
			neg, _ := g.NegotiateAuthoredProfile(context.Background(), p, []taskencoding.Offer{{ProfileID: "tl-mls-1", FormatVersion: 1}})
			if neg.Allowed {
				_, _ = g.AdmitBinding(context.Background(), p, neg.Binding.Handle)
			} else if neg.Refusal.Code != taskencoding.CodeRateLimited {
				t.Errorf("unexpected refusal under capacity race: %+v", neg.Refusal)
			}
		}(i)
	}
	wg.Wait()
	if store.LiveCount(tNow) != 4 {
		t.Fatalf("expected capacity=4 live bindings without eviction, got %d", store.LiveCount(tNow))
	}
}

func TestPortFailuresCancellationAndZeroCallerLeak(t *testing.T) {
	pol := devPolicy()
	g := newTestGate(tNow, pol, taskencoding.NewMemoryBindingStore(4, nil))
	p := humanPrincipal("t1", "u1", "d1", "s1", "1")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, e1 := g.NegotiateAuthoredProfile(ctx, p, nil)
	_, e2 := g.AdmitBinding(ctx, p, "h")
	_, e3 := g.AdmitMetadataControl(ctx, p, taskencoding.MetadataOpCancelRun)
	_, e4 := g.RejectUnsupportedEdit(ctx, p)
	if !errors.Is(e1, context.Canceled) || !errors.Is(e2, context.Canceled) || !errors.Is(e3, context.Canceled) || !errors.Is(e4, context.Canceled) {
		t.Fatalf("expected context.Canceled across all gates")
	}
	verifyEdgePortRefusals(t, p, pol)
	assertZeroCallerLeak(t, g, p)
}

func verifyEdgePortRefusals(t *testing.T, p taskencoding.Principal, pol taskencoding.OperatorPolicy) {
	t.Helper()
	unavail := taskencoding.Refusal{Status: taskencoding.StatusUnavailable}
	offer := []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}}
	empty := taskencoding.NewGate(taskencoding.Dependencies{})
	badGate := newTestGate(tNow, pol, taskencoding.NewMemoryBindingStore(2, func() (string, error) { return "bad handle", nil }))
	errPol := taskencoding.NewGate(taskencoding.Dependencies{Clock: fixedClock{t: tNow}, Policy: fixedPol{err: errors.New("down")}, Bindings: taskencoding.NewMemoryBindingStore(2, nil)})
	pBad := p
	pBad.TenantID = ""
	pMixed := p
	pMixed.Runtime = taskencoding.RuntimeRef{RuntimeID: "rt-1", RuntimeGeneration: "1"}
	for _, tc := range []struct {
		id        string
		got, want taskencoding.Refusal
	}{
		{"nil-clock-meta", mustBind(empty.AdmitMetadataControl(context.Background(), p, taskencoding.MetadataOpCancelRun)), unavail},
		{"nil-ports-neg", mustNeg(empty.NegotiateAuthoredProfile(context.Background(), p, nil)), unavail},
		{"neg-cap-rate", mustNeg(newTestGate(tNow, pol, taskencoding.NewMemoryBindingStore(-1, nil)).NegotiateAuthoredProfile(context.Background(), p, offer)), taskencoding.Refusal{Status: taskencoding.StatusResourceExhausted, Code: taskencoding.CodeRateLimited}},
		{"bad-handle-gen", mustNeg(badGate.NegotiateAuthoredProfile(context.Background(), p, offer)), unavail},
		{"bad-meta-op", mustBind(badGate.AdmitMetadataControl(context.Background(), p, 99)), taskencoding.Refusal{Status: taskencoding.StatusInvalidArgument}},
		{"bad-principal", mustBind(badGate.RejectUnsupportedEdit(context.Background(), pBad)), taskencoding.Refusal{Status: taskencoding.StatusUnauthenticated}},
		{"mixed-session-rt", mustNeg(badGate.NegotiateAuthoredProfile(context.Background(), pMixed, offer)), taskencoding.Refusal{Status: taskencoding.StatusUnauthenticated}},
		{"err-policy", mustNeg(errPol.NegotiateAuthoredProfile(context.Background(), p, offer)), unavail},
	} {
		assertRefusal(t, tc.id, false, tc.got, tc.want)
	}
}

func mustNeg(d taskencoding.NegotiateDecision, _ error) taskencoding.Refusal { return d.Refusal }
func mustBind(d taskencoding.BindingDecision, _ error) taskencoding.Refusal  { return d.Refusal }

func assertZeroCallerLeak(t *testing.T, g *taskencoding.Gate, p taskencoding.Principal) {
	t.Helper()
	secret := "SECRET-C3-TOKEN-7731"
	sum := sha256.Sum256([]byte(secret))
	banned := []string{secret, base64.StdEncoding.EncodeToString([]byte(secret)), hex.EncodeToString([]byte(secret)), hex.EncodeToString(sum[:8])}
	d1, _ := g.NegotiateAuthoredProfile(context.Background(), p, []taskencoding.Offer{{ProfileID: secret, FormatVersion: 1}})
	d2, _ := g.AdmitBinding(context.Background(), p, secret)
	rendered := fmt.Sprintf("%s | %s | %+v | %+v", d1.Refusal.Error(), d2.Refusal.Error(), d1.Audit(), d2.Audit())
	for _, tok := range banned {
		if strings.Contains(rendered, tok) {
			t.Fatalf("leaked caller token %q in %q", tok, rendered)
		}
	}
}
