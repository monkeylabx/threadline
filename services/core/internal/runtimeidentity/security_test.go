package runtimeidentity_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	ri "github.com/monkeylabx/threadline/services/core/internal/runtimeidentity"
	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

var denialCases = []struct {
	name         string
	ev           ri.TransportEvidence
	a            ri.RuntimeAssertions
	seed, verify bool
	mut          func(*testHarness)
	status       ri.Status
	code         typev1.ErrorCode
	reason       ri.Reason
}{
	{"disabled-profile", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.profile.DevRuntimeEnabled = false }, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonProfileDisabled},
	{"production-class", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.profile.Class = ri.DeploymentProduction }, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonProfileDisabled},
	{"production-conflict", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.profile.ProductionProtected = true }, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonProfileDisabled},
	{"production-credential", ev(rawProdSecret), ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonProfileDisabled},
	{"tls-unverified", ri.TransportEvidence{TLSVerified: false, GatewayAuthenticated: true, BearerToken: rawSecretV1}, ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidTransportEvidence},
	{"unauthenticated-gateway", ri.TransportEvidence{TLSVerified: true, GatewayAuthenticated: false, BearerToken: rawSecretV1}, ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidTransportEvidence},
	{"gateway-only", ri.TransportEvidence{TLSVerified: true, GatewayAuthenticated: true}, ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidTransportEvidence},
	{"malformed-bearer", ev("bad=mid=pad-123456"), ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidTransportEvidence},
	{"unknown-bearer", ev("unknown-dev-runtime-secret-token-999"), ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidCredential},
	{"human-audience", ev(rawHumanSecret), ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAudienceMismatch},
	{"cleanup-audience", ev(rawCleanSecret), ri.RuntimeAssertions{}, false, false, nil, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonAudienceMismatch},
	{"expired-boundary", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.now = baseTime.Add(time.Hour) }, ri.StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonCredentialExpired},
	{"not-enrolled", ev(rawSecretV1), ri.RuntimeAssertions{}, false, true, nil, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ri.ReasonRuntimeNotEnrolled},
	{"unknown-device", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.DeviceExists = false }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ri.ReasonDeviceNotEnrolled},
	{"unauthorized-device", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.DeviceAuthorized = false }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ri.ReasonDeviceNotEnrolled},
	{"revoked-device", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.DeviceRevoked = true }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_REVOKED, ri.ReasonDeviceRevoked},
	{"revoked-runtime", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.RuntimeRevoked = true }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_REVOKED, ri.ReasonDeviceRevoked},
	{"inactive-org", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.OrganizationActive = false }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonAssignmentDenied},
	{"inactive-operator", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.OperatorActive = false }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonAssignmentDenied},
	{"runtime-disallowed", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.RuntimeAllowed = false }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonAssignmentDenied},
	{"wrong-device-owner", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.DeviceOwnerID = "other" }, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonAssignmentDenied},
	{"forged-device", ev(rawSecretV1), ri.RuntimeAssertions{ExpectedDeviceID: "forged-dev"}, true, true, nil, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonRecipientMismatch},
	{"forged-runtime", ev(rawSecretV1), ri.RuntimeAssertions{ExpectedRuntimeID: "forged-rt"}, true, true, nil, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonRecipientMismatch},
	{"forged-generation", ev(rawSecretV1), ri.RuntimeAssertions{ExpectedGeneration: 9}, true, true, nil, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonRecipientMismatch},
	{"bad-assertion-id", ev(rawSecretV1), ri.RuntimeAssertions{ExpectedRuntimeID: " bad*id "}, true, true, nil, ri.StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidInput},
	{"profile-port-down", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.profileErr = errors.New("down: " + rawSecretV1) }, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable},
	{"facts-port-down", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.dbErr = errors.New("down: " + rawSecretV1) }, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable},
	{"facts-unavailable", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.Available = false }, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable},
	{"facts-wrong-tenant", ev(rawSecretV1), ri.RuntimeAssertions{}, false, false, func(h *testHarness) { h.facts.TenantID = "wrong-tenant" }, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable},
}

func TestAuthenticationProfileAndFactDenials(t *testing.T) {
	t.Parallel()
	for _, tc := range denialCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			h, ctx := newHarness(t), context.Background()
			if tc.seed {
				_, _ = h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "v1"})
			}
			if tc.mut != nil {
				tc.mut(h)
			}
			var err error
			if tc.verify {
				_, err = h.verifier.VerifyRuntime(ctx, tc.ev, tc.a)
			} else {
				_, err = h.verifier.EnrollRuntime(ctx, tc.ev, ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "v1"})
			}
			assertErr(t, err, tc.status, tc.code, tc.reason)
		})
	}
}

func TestBoundariesUnavailableAndZeroSecretLeakage(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	if _, err := ri.NewVerifier(ri.VerifierConfig{}); err == nil {
		t.Fatal("NewVerifier(empty) must fail")
	}
	var nilV *ri.Verifier
	_, err := nilV.VerifyRuntime(ctx, ev(rawSecretV1), ri.RuntimeAssertions{})
	assertErr(t, err, ri.StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonDependencyUnavailable)
	h := newHarness(t)
	_, err = h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "other-device", AgentdVersion: "v1"})
	assertErr(t, err, ri.StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ri.ReasonRecipientMismatch)
	_, err = h.verifier.EnrollRuntime(ctx, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "v1", AvailableToolIDs: []string{"t1", "t1"}})
	assertErr(t, err, ri.StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidInput)
	_, err = h.verifier.OpenControlStream(ctx, ev(rawSecretV1), ri.RuntimeAssertions{ExpectedConnectionEpoch: 1})
	assertErr(t, err, ri.StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ri.ReasonInvalidInput)
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := h.verifier.EnrollRuntime(canceled, ev(rawSecretV1), ri.EnrollRequest{DeviceID: "device-1", AgentdVersion: "v1"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled err = %v", err)
	}
	entry, ev1 := ri.SecretEntry{BearerToken: rawSecretV1}, ev(rawSecretV1)
	if s := fmt.Sprintf("%s|%v|%+v|%#v|%s|%v|%+v|%#v", ev1, ev1, ev1, ev1, entry, entry, entry, entry); strings.Contains(s, "high-entropy") {
		t.Fatalf("secret leaked in formatted output %q", s)
	}
	if p, err := (ri.DeploymentProfile{Class: ri.DeploymentDedicatedDev, DevRuntimeEnabled: true}).CurrentProfile(ctx); err != nil || !p.AllowsDevRuntime() {
		t.Fatalf("CurrentProfile = %+v, %v", p, err)
	}
	if _, err := ri.NewStaticSecretStore(nil); err == nil || h.secrets.Rotate(makeSecret(rawSecretV1, "dup", "device-1", ri.AudienceRuntimeControl, 2)) == nil || h.secrets.Revoke("tenant-a", "missing") == nil {
		t.Fatal("secret store boundary validation failed")
	}
}
