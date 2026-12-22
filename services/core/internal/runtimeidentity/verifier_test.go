package runtimeidentity_test

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	ri "github.com/monkeylabx/threadline/services/core/internal/runtimeidentity"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

const (
	rawSecretV1, rawSecretV2       = "dev-runtime-secret-v1-high-entropy-0001", "dev-runtime-secret-v2-high-entropy-0002"
	rawSecretDev2, rawSecretRace2  = "dev-runtime-secret-d2-high-entropy-0005", "dev-runtime-secret-r2-high-entropy-0006"
	rawHumanSecret, rawCleanSecret = "dev-human-session-secret-wrong-aud-0003", "dev-cleanup-report-secret-wrong-aud-004"
	rawProdSecret                  = "prod-runtime-secret-wrong-deploy-000007"
)

var baseTime = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)

type testHarness struct {
	now               time.Time
	profile           ri.DeploymentProfile
	profileErr, dbErr error
	secrets           *ri.StaticSecretStore
	facts             ri.CurrentFacts
	enrollments       *ri.MemoryEnrollmentStore
	cleanups          *ri.MemoryCleanupStore
	verifier          *ri.Verifier
	cleanupAuth       *ri.CleanupAuthority
}

func (h *testHarness) CurrentProfile(ctx context.Context) (ri.DeploymentProfile, error) {
	return h.profile, cmp.Or(h.profileErr, ctx.Err())
}

func (h *testHarness) ResolveRuntimeFacts(_ context.Context, q ri.FactQuery) (ri.CurrentFacts, error) {
	f := h.facts
	f.TenantID, f.OperatorID, f.DeviceID = cmp.Or(f.TenantID, q.TenantID), cmp.Or(f.OperatorID, q.OperatorID), cmp.Or(f.DeviceID, q.DeviceID)
	return f, h.dbErr
}

func ev(t string) ri.TransportEvidence {
	return ri.TransportEvidence{TLSVerified: true, GatewayAuthenticated: true, BearerToken: t}
}

func makeSecret(tok, cid, dev string, aud ri.Audience, gen uint64) ri.SecretEntry {
	return ri.SecretEntry{BearerToken: tok, Record: ri.CredentialRecord{CredentialID: cid, CredentialVersion: gen, Audience: aud, Deployment: ri.DeploymentDedicatedDev, TenantID: "tenant-a", OperatorID: "human-op", DeviceID: dev, RuntimeGeneration: gen, ExpiresAt: baseTime.Add(time.Hour)}}
}

func newHarness(t *testing.T) *testHarness {
	t.Helper()
	prodEntry := makeSecret(rawProdSecret, "cred-prod", "device-1", ri.AudienceRuntimeControl, 1)
	prodEntry.Record.Deployment = ri.DeploymentProduction
	secrets, err := ri.NewStaticSecretStore([]ri.SecretEntry{
		makeSecret(rawSecretV1, "cred-1", "device-1", ri.AudienceRuntimeControl, 1),
		makeSecret(rawSecretDev2, "cred-d2", "device-2", ri.AudienceRuntimeControl, 1),
		makeSecret(rawSecretRace2, "cred-r2", "device-2", ri.AudienceRuntimeControl, 2),
		makeSecret(rawHumanSecret, "cred-human", "device-1", ri.AudienceHumanSession, 1),
		makeSecret(rawCleanSecret, "cred-clean", "device-1", ri.AudienceCleanupReport, 1),
		prodEntry,
	})
	if err != nil {
		t.Fatalf("NewStaticSecretStore: %v", err)
	}
	h := &testHarness{now: baseTime, profile: ri.DeploymentProfile{Class: ri.DeploymentDedicatedDev, DevRuntimeEnabled: true}, secrets: secrets, enrollments: ri.NewMemoryEnrollmentStore(), cleanups: ri.NewMemoryCleanupStore(), facts: ri.CurrentFacts{Available: true, OrganizationActive: true, OperatorActive: true, DeviceOwnerID: "human-op", DeviceExists: true, DeviceAuthorized: true, RuntimeAllowed: true}}
	if h.verifier, err = ri.NewVerifier(ri.VerifierConfig{Profile: h, Secrets: h.secrets, Facts: h, Enrollments: h.enrollments, Cleanups: h.cleanups, Now: func() time.Time { return h.now }}); err != nil {
		t.Fatalf("NewVerifier: %v", err)
	}
	if h.cleanupAuth, err = ri.NewCleanupAuthority(ri.CleanupAuthorityConfig{Profile: h, Enrollments: h.enrollments, Facts: h, Cleanups: h.cleanups, Secrets: h.secrets, Now: func() time.Time { return h.now }}); err != nil {
		t.Fatalf("NewCleanupAuthority: %v", err)
	}
	return h
}

func assertErr(t *testing.T, err error, status ri.Status, code typev1.ErrorCode, reason ri.Reason) {
	t.Helper()
	var got *ri.Error
	if !errors.As(err, &got) || got.Status != status || got.Code != code || got.Reason != reason || got.ErrorDetail().GetCode() != code || got.ErrorDetail().GetSubjectId() != "" {
		t.Fatalf("err = %v (%+v), want (%s, %v, %s)", err, got, status, code, reason)
	}
	for _, s := range []string{rawSecretV1, rawSecretV2, rawSecretDev2, rawSecretRace2, rawHumanSecret, rawCleanSecret, rawProdSecret, "high-entropy"} {
		if strings.Contains(err.Error(), s) {
			t.Fatalf("secret leaked in %q", err.Error())
		}
	}
}

func TestPrincipalOperationScopes(t *testing.T) {
	t.Parallel()
	p := ri.RuntimePrincipal{Audience: ri.AudienceRuntimeControl}
	for op := ri.OperationEnrollRuntime; op <= ri.OperationCompleteRun; op++ {
		if !p.Permits(op) {
			t.Fatalf("must permit runtime op %d", op)
		}
	}
	if p.Permits(ri.OperationReportCleanup) || p.Permits(0) || p.Permits(99) || (ri.RuntimePrincipal{Audience: ri.AudienceHumanSession}).Permits(ri.OperationAdmitRun) || (ri.RuntimePrincipal{Audience: ri.AudienceCleanupReport}).Permits(ri.OperationAdmitRun) {
		t.Fatal("audience/cleanup scope separation violated")
	}
}

func TestEnrollVerifyStreamAndRotation(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), context.Background()
	tools := []string{"noop/1"}
	enrolled, err := h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "0.1", AvailableToolIDs: tools, ConnectorAvailable: true})
	if err != nil || enrolled.Principal.RuntimeID == "" || enrolled.Principal.ConnectionEpoch != 1 {
		t.Fatalf("EnrollRuntime = %+v, %v", enrolled, err)
	}
	tools[0], enrolled.AvailableToolIDs[0] = "mutated", "mutated"
	again, err := h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "0.1", AvailableToolIDs: []string{"noop/1"}})
	if err != nil || again.Principal.RuntimeID != enrolled.Principal.RuntimeID || again.Principal.ConnectionEpoch != 1 {
		t.Fatalf("re-enroll = %+v, %v", again, err)
	}
	streamP, err := h.verifier.OpenControlStream(ctx, ev(rawSecretV1), ri.RuntimeAssertions{ExpectedRuntimeID: again.Principal.RuntimeID})
	if err != nil || streamP.ConnectionEpoch != 2 {
		t.Fatalf("OpenControlStream = %+v, %v", streamP, err)
	}
	_, err = h.verifier.VerifyRuntime(ctx, ev(rawSecretV1), ri.RuntimeAssertions{ExpectedConnectionEpoch: 1})
	assertErr(t, err, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_CURSOR_INVALID, ri.ReasonConnectionEpochFenced)
	if _, err := h.verifier.VerifyRuntime(ctx, ev(rawSecretV1), ri.RuntimeAssertions{ExpectedDeviceID: "device-1", ExpectedRuntimeID: streamP.RuntimeID, ExpectedGeneration: 1, ExpectedConnectionEpoch: 2}); err != nil {
		t.Fatalf("VerifyRuntime(epoch 2): %v", err)
	}
	verifyRotationAndBarriers(t, h, streamP.RuntimeID)
}

func verifyRotationAndBarriers(t *testing.T, h *testHarness, rtID string) {
	t.Helper()
	ctx := context.Background()
	h.facts.AssignedRuntimeID = rtID
	_, err := h.verifier.EnrollRuntime(ctx, ev(rawSecretDev2), ri.EnrollRequest{DeviceID: "device-2", AgentdVersion: "0.1"})
	assertErr(t, err, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonAssignmentDenied)
	h.facts.AssignedRuntimeID = ""
	if err := h.enrollments.SetUnresolvedBarriers("tenant-a", rtID, []string{"barrier-1"}); err != nil {
		t.Fatalf("SetUnresolvedBarriers: %v", err)
	}
	if err := h.secrets.Rotate(makeSecret(rawSecretV2, "cred-2", "device-1", ri.AudienceRuntimeControl, 2)); err != nil {
		t.Fatalf("Rotate: %v", err)
	}
	_, err = h.verifier.VerifyRuntime(ctx, ev(rawSecretV1), ri.RuntimeAssertions{})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialRevoked)
	rot, err := h.verifier.EnrollRuntime(ctx, ev(rawSecretV2), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "0.2"})
	if err != nil || rot.Principal.RuntimeID != rtID || rot.Principal.RuntimeGeneration != 2 || rot.Principal.ConnectionEpoch != 3 || len(rot.UnresolvedBarriers) != 1 {
		t.Fatalf("rotated = %+v, %v", rot, err)
	}
	if err := h.secrets.Revoke("tenant-a", "cred-2"); err != nil {
		t.Fatalf("Revoke: %v", err)
	}
	_, err = h.verifier.VerifyRuntime(ctx, ev(rawSecretV2), ri.RuntimeAssertions{})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialRevoked)
}

func TestConcurrentEnrollmentAndMonotonicity(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), context.Background()
	ids := make([]string, 16)
	var wg sync.WaitGroup
	for i := range ids {
		wg.Go(func() {
			if rec, err := h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "1"}); err == nil {
				ids[i] = rec.Principal.RuntimeID
			}
		})
	}
	for _, tok := range []string{rawSecretRace2, rawSecretDev2} {
		wg.Go(func() {
			_, _ = h.verifier.EnrollRuntime(ctx, ev(tok), ri.EnrollRequest{DeviceID: "device-2", AgentdVersion: "1"})
		})
	}
	wg.Wait()
	if slices.ContainsFunc(ids, func(id string) bool { return id == "" || id != ids[0] }) {
		t.Fatalf("inconsistent runtime IDs: %v", ids)
	}
	if p, err := h.verifier.VerifyRuntime(ctx, ev(rawSecretRace2), ri.RuntimeAssertions{}); err != nil || p.RuntimeGeneration != 2 {
		t.Fatalf("monotonic gen = %+v, %v", p, err)
	}
	_, err := h.verifier.VerifyRuntime(ctx, ev(rawSecretDev2), ri.RuntimeAssertions{})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialSuperseded)
}
