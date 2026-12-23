package runtimeidentity_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	ri "github.com/monkeylabx/threadline/services/core/internal/runtimeidentity"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

func seedCleanupBinding(t *testing.T, h *testHarness) ri.CleanupBinding {
	t.Helper()
	rec, err := h.verifier.EnrollRuntime(context.Background(), ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "0.1"})
	if err != nil {
		t.Fatalf("EnrollRuntime: %v", err)
	}
	return ri.CleanupBinding{
		TenantID: "tenant-a", RunID: "run-1", OperatorID: "human-op", DeviceID: "device-1",
		RuntimeID: rec.Principal.RuntimeID, RuntimeGeneration: 1, OwnerGeneration: 3, RunFence: 9,
		WorkerID: "worker-1", IntentID: "intent-cancel-1", BarrierID: "barrier-1",
	}
}

func TestCleanupPrincipalOperationScopes(t *testing.T) {
	t.Parallel()
	cp := ri.CleanupPrincipal{Audience: ri.AudienceCleanupReport}
	for op := ri.OperationEnrollRuntime; op <= ri.OperationCompleteRun; op++ {
		if cp.Permits(op) {
			t.Fatalf("cleanup principal must not permit op %d", op)
		}
	}
	if !cp.Permits(ri.OperationReportCleanup) || cp.Permits(0) || cp.Permits(99) || (ri.CleanupPrincipal{Audience: ri.AudienceRuntimeControl}).Permits(ri.OperationReportCleanup) || (ri.CleanupPrincipal{Audience: ri.AudienceHumanSession}).Permits(ri.OperationReportCleanup) {
		t.Fatal("cleanup audience/operation scope violated")
	}
}

func TestCleanupPostRevokeAndCrossAudience(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), context.Background()
	b := seedCleanupBinding(t, h)
	intentOnly, barrierOnly := b, b
	intentOnly.BarrierID, barrierOnly.IntentID = "", ""
	if _, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-int", CredentialID: "c-int", Binding: intentOnly, TTL: time.Minute}); err != nil {
		t.Fatalf("Issue(intent-only): %v", err)
	}
	if _, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-bar", CredentialID: "c-bar", Binding: barrierOnly, TTL: time.Minute}); err != nil {
		t.Fatalf("Issue(barrier-only): %v", err)
	}
	h.now = baseTime.Add(45 * time.Minute)
	issued, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-cred-1", Binding: b, TTL: ri.MaxCleanupTTL})
	if err != nil || len(issued.BearerToken) != 43 || !issued.Principal.Permits(ri.OperationReportCleanup) {
		t.Fatalf("Issue = %+v, %v", issued, err)
	}
	verifyCrossAudienceAndPostRevoke(t, h, b, issued)
}

func verifyCrossAudienceAndPostRevoke(t *testing.T, h *testHarness, b ri.CleanupBinding, issued ri.IssuedCleanupCredential) {
	t.Helper()
	ctx := context.Background()
	for _, fn := range []func() error{
		func() error {
			_, e := h.verifier.EnrollRuntime(ctx, ev(issued.BearerToken), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "1"})
			return e
		},
		func() error {
			_, e := h.verifier.VerifyRuntime(ctx, ev(issued.BearerToken), ri.RuntimeAssertions{})
			return e
		},
		func() error {
			_, e := h.verifier.OpenControlStream(ctx, ev(issued.BearerToken), ri.RuntimeAssertions{})
			return e
		},
		func() error { _, e := h.cleanupAuth.Verify(ctx, ev(rawSecretV1), b); return e },
		func() error { _, e := h.cleanupAuth.Verify(ctx, ev(rawHumanSecret), b); return e },
	} {
		assertErr(t, fn(), ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAudienceMismatch)
	}
	_, err := h.cleanupAuth.Verify(ctx, ev("unknown-cleanup-bearer-token-00000000999"), b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidCredential)
	_, err = h.cleanupAuth.Verify(ctx, ri.TransportEvidence{TLSVerified: false, GatewayAuthenticated: true, BearerToken: issued.BearerToken}, b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidTransportEvidence)
	h.now = baseTime.Add(65 * time.Minute)
	h.facts.DeviceRevoked, h.facts.RuntimeRevoked, h.facts.OperatorActive = true, true, false
	_ = h.secrets.Revoke("tenant-a", "cred-1")
	_, err = h.verifier.VerifyRuntime(ctx, ev(rawSecretV1), ri.RuntimeAssertions{})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialRevoked)
	if verified, err := h.cleanupAuth.Verify(ctx, ev(issued.BearerToken), b); err != nil || verified.Binding != b || verified.CredentialVersion != 1 {
		t.Fatalf("Verify after execution expiry & Device revoke = %+v, %v", verified, err)
	}
}

func TestCleanupRenewRevokeAndIssueDenials(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), context.Background()
	_, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a0", CredentialID: "c0", Binding: ri.CleanupBinding{TenantID: "tenant-a", RunID: "r1", OperatorID: "human-op", DeviceID: "device-1", RuntimeID: "rt-1", RuntimeGeneration: 1, OwnerGeneration: 1, RunFence: 1, WorkerID: "w1", IntentID: "i1"}, TTL: time.Minute})
	assertErr(t, err, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ri.ReasonRuntimeNotEnrolled)
	b := seedCleanupBinding(t, h)
	_, err = h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-ttl", CredentialID: "c-ttl", Binding: b, TTL: ri.MaxCleanupTTL + time.Second})
	assertErr(t, err, ri.StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidInput)
	badGen := b
	badGen.RuntimeGeneration = 2
	_, err = h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-gen", CredentialID: "c-gen", Binding: badGen, TTL: time.Minute})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialSuperseded)
	c1, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-1", Binding: b, TTL: 10 * time.Minute})
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}
	_, err = h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-dup", Binding: b, TTL: time.Minute})
	assertErr(t, err, ri.StatusAlreadyExists, typev1.ErrorCode_ERROR_CODE_IDEMPOTENCY_CONFLICT, ri.ReasonAssignmentConflict)
	h.now = baseTime.Add(time.Hour)
	_, err = h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-exp", CredentialID: "c-exp", Binding: b, TTL: time.Minute})
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialExpired)
	_, err = h.cleanupAuth.Verify(ctx, ev(c1.BearerToken), b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialExpired)
	verifyRenewAndRevokeLifecycle(t, h, b, c1.BearerToken)
}

func verifyRenewAndRevokeLifecycle(t *testing.T, h *testHarness, b ri.CleanupBinding, firstToken string) {
	t.Helper()
	ctx := context.Background()
	h.facts.DeviceRevoked = true
	wrongOwner, foreignOwner := b, b
	wrongOwner.WorkerID, foreignOwner.TenantID = "other-worker", "tenant-b"
	_, err := h.cleanupAuth.Renew(ctx, ri.RenewCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-2", ExpectedOwner: wrongOwner, TTL: 15 * time.Minute})
	assertErr(t, err, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner)
	_, err = h.cleanupAuth.Renew(ctx, ri.RenewCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-2", ExpectedOwner: foreignOwner, TTL: 15 * time.Minute})
	assertErr(t, err, ri.StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAssignmentNotFound)
	_, err = h.cleanupAuth.Renew(ctx, ri.RenewCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-1", ExpectedOwner: b, TTL: 15 * time.Minute})
	assertErr(t, err, ri.StatusAlreadyExists, typev1.ErrorCode_ERROR_CODE_IDEMPOTENCY_CONFLICT, ri.ReasonAssignmentConflict)
	c2, err := h.cleanupAuth.Renew(ctx, ri.RenewCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-2", ExpectedOwner: b, TTL: ri.MaxCleanupTTL})
	if err != nil || c2.BearerToken == firstToken || c2.Principal.CredentialVersion != 2 || c2.Principal.Audience != ri.AudienceCleanupReport {
		t.Fatalf("Renew = %+v, %v", c2, err)
	}
	_, err = h.cleanupAuth.Verify(ctx, ev(firstToken), b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialRevoked)
	if err := h.cleanupAuth.Revoke(ctx, b.TenantID, "assign-1"); err != nil {
		t.Fatalf("Revoke: %v", err)
	}
	_, err = h.cleanupAuth.Verify(ctx, ev(c2.BearerToken), b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialRevoked)
	if c3, err := h.cleanupAuth.Renew(ctx, ri.RenewCleanupRequest{AssignmentID: "assign-1", CredentialID: "clean-3", ExpectedOwner: b, TTL: 5 * time.Minute}); err != nil || c3.Principal.CredentialVersion != 3 {
		t.Fatalf("Renew after compromise/revocation = %+v, %v", c3, err)
	}
	assertErr(t, h.cleanupAuth.Revoke(ctx, b.TenantID, "missing"), ri.StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAssignmentNotFound)
}

var cleanupTargetMismatches = []struct {
	name   string
	edit   func(*ri.CleanupBinding)
	status ri.Status
	code   typev1.ErrorCode
	reason ri.Reason
}{
	{"foreign-tenant", func(b *ri.CleanupBinding) { b.TenantID = "tenant-b" }, ri.StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAssignmentNotFound},
	{"wrong-run", func(b *ri.CleanupBinding) { b.RunID = "run-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-operator", func(b *ri.CleanupBinding) { b.OperatorID = "human-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-device", func(b *ri.CleanupBinding) { b.DeviceID = "device-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-runtime", func(b *ri.CleanupBinding) { b.RuntimeID = "rt-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-runtime-gen", func(b *ri.CleanupBinding) { b.RuntimeGeneration = 2 }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-owner-gen", func(b *ri.CleanupBinding) { b.OwnerGeneration = 4 }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-run-fence", func(b *ri.CleanupBinding) { b.RunFence = 8 }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-worker", func(b *ri.CleanupBinding) { b.WorkerID = "worker-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-intent", func(b *ri.CleanupBinding) { b.IntentID = "intent-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"wrong-barrier", func(b *ri.CleanupBinding) { b.BarrierID = "barrier-other" }, ri.StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ri.ReasonNotExecutionOwner},
	{"missing-intent-and-barrier", func(b *ri.CleanupBinding) { b.IntentID, b.BarrierID = "", "" }, ri.StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidInput},
}

func TestCleanupOwnershipMismatches(t *testing.T) {
	t.Parallel()
	h, ctx := newHarness(t), context.Background()
	b := seedCleanupBinding(t, h)
	issued, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "assign-own", CredentialID: "cred-own", Binding: b, TTL: 15 * time.Minute})
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}
	for _, tc := range cleanupTargetMismatches {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			target := b
			tc.edit(&target)
			_, err := h.cleanupAuth.Verify(ctx, ev(issued.BearerToken), target)
			assertErr(t, err, tc.status, tc.code, tc.reason)
		})
	}
}

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) { return 0, errors.New("csprng unavailable") }

func TestCleanupConcurrencyFailuresAndRedaction(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	if _, err := ri.NewCleanupAuthority(ri.CleanupAuthorityConfig{}); err == nil {
		t.Fatal("NewCleanupAuthority(empty) must fail")
	}
	var nilAuth *ri.CleanupAuthority
	_, err := nilAuth.Issue(ctx, ri.IssueCleanupRequest{})
	assertErr(t, err, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	_, err = nilAuth.Renew(ctx, ri.RenewCleanupRequest{})
	assertErr(t, err, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	assertErr(t, nilAuth.Revoke(ctx, "t", "a"), ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	_, err = nilAuth.Verify(ctx, ev(rawSecretV1), ri.CleanupBinding{})
	assertErr(t, err, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	h := newHarness(t)
	b := seedCleanupBinding(t, h)
	badEntropy, _ := ri.NewCleanupAuthority(ri.CleanupAuthorityConfig{Profile: h, Enrollments: h.enrollments, Facts: h, Cleanups: h.cleanups, Entropy: failingReader{}})
	_, err = badEntropy.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-ent", CredentialID: "c-ent", Binding: b, TTL: time.Minute})
	assertErr(t, err, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	issued, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: "a-race", CredentialID: "c-race", Binding: b, TTL: 20 * time.Minute})
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}
	if s := fmt.Sprintf("%s|%v|%+v|%#v", issued, issued, issued, issued); strings.Contains(s, issued.BearerToken) {
		t.Fatalf("cleanup token leaked in %q", s)
	}
	h.profile.ProductionProtected = true
	_, err = h.cleanupAuth.Verify(ctx, ev(issued.BearerToken), b)
	assertErr(t, err, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonProfileDisabled)
	h.profile.ProductionProtected = false
	var wg sync.WaitGroup
	for i := range 12 {
		wg.Go(func() {
			id := fmt.Sprintf("conc-%d", i)
			if c, err := h.cleanupAuth.Issue(ctx, ri.IssueCleanupRequest{AssignmentID: id, CredentialID: id, Binding: b, TTL: 5 * time.Minute}); err == nil {
				_, _ = h.cleanupAuth.Verify(ctx, ev(c.BearerToken), b)
			}
		})
	}
	wg.Wait()
}
