// Package localcaller implements dedicated-dev (NOT PRODUCTION) local-caller
// reference issuance and live verification under desktop-agentd-binding/1
// (#349 §§2, 6, 7 and #375). Production OIDC and #192/#200 Device proof remain
// gated and are never bypassed or downgraded by this package.
package localcaller

import (
	"context"
	"time"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type DeploymentClass string
type AuthMode uint8
type CallerKind uint8
type RuntimeCredentialKind uint8
type Status string
type Reason string
type Clock func() (time.Time, bool)

const (
	ProtocolProfile, PurposeAgentdLocal, MaxTTL, RPCDeadline                                                                                              = "desktop-agentd-binding/1", "agentd-local/1", 5 * time.Minute, 5 * time.Second
	MaxActiveReferencesPerHost, MaxReceiptsPerLaunchNamespace, MaxIdentifierBytes, ReferenceEntropyBytes, MinSecretBytes, MaxSecretBytes, MaxSignedBigInt = 8, 64, 128, 32, 16, 256, uint64(1<<63 - 1)

	DeploymentProduction, DeploymentDedicatedDev                                                                 DeploymentClass       = "production", "dedicated-dev"
	AuthModeUnspecified, AuthModeProductionDeviceProof, AuthModeDevStaticSessionMap                              AuthMode              = 0, 1, 2
	CallerKindUnknown, CallerKindNativeHost, CallerKindRenderer, CallerKindAgentd                                CallerKind            = 0, 1, 2, 3
	RuntimeCredentialIdentity, RuntimeCredentialWindowKey, RuntimeCredentialHumanToken, RuntimeCredentialCleanup RuntimeCredentialKind = 1, 2, 3, 4

	StatusUnauthenticated, StatusPermissionDenied, StatusAlreadyExists, StatusResourceExhausted, StatusUnavailable, StatusUnimplemented, StatusInvalidArg Status = "UNAUTHENTICATED", "PERMISSION_DENIED", "ALREADY_EXISTS", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "UNIMPLEMENTED", "INVALID_ARGUMENT"

	ReasonInvalidInput, ReasonUnsupportedVersion, ReasonProfileDisabled, ReasonInvalidTransport, ReasonInvalidSession, ReasonIdentityInactive, ReasonRuntimeUnauth, ReasonRefUnavailable, ReasonPermissionDeny, ReasonTenantMismatch, ReasonIdempotency, ReasonCapacity, ReasonUnav Reason = "invalid_input", "unsupported_version", "profile_disabled", "invalid_transport", "invalid_session", "identity_inactive", "runtime_unauthenticated", "reference_unavailable", "permission_denied", "tenant_mismatch", "idempotency_conflict", "capacity_exhausted", "dependency_unavailable"
)

var errInvalidInput, errUnavailable, errUnsupportedVer, errProfileDisabled error = &Error{StatusInvalidArg, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidInput}, &Error{StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonUnav}, &Error{StatusUnimplemented, typev1.ErrorCode_ERROR_CODE_ENVELOPE_VERSION_UNSUPPORTED, ReasonUnsupportedVersion}, &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonProfileDisabled}
var errInvalidTransport, errInvalidSession, errIdentityInactive, errRuntimeUnauth error = &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidTransport}, &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidSession}, &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonIdentityInactive}, &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonRuntimeUnauth}
var errRefUnavailable, errPermissionDenied, errTenantMismatch, errIdempotency, errCapacity error = &Error{StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonRefUnavailable}, &Error{StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ReasonPermissionDeny}, &Error{StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_TENANT_MISMATCH, ReasonTenantMismatch}, &Error{StatusAlreadyExists, typev1.ErrorCode_ERROR_CODE_IDEMPOTENCY_CONFLICT, ReasonIdempotency}, &Error{StatusResourceExhausted, typev1.ErrorCode_ERROR_CODE_RATE_LIMITED, ReasonCapacity}

type DeploymentProfile struct {
	Class                                           DeploymentClass
	DevStaticSessionMapEnabled, ProductionProtected bool
}

func (p DeploymentProfile) AllowsDevStaticSessionMap() bool {
	return p.Class == DeploymentDedicatedDev && p.DevStaticSessionMapEnabled && !p.ProductionProtected
}

type Error struct {
	Status Status
	Code   typev1.ErrorCode
	Reason Reason
}

func (e *Error) Error() string    { return "localcaller: " + string(e.Status) + ": " + string(e.Reason) }
func (e *Error) String() string   { return e.Error() }
func (e *Error) GoString() string { return e.Error() }
func (e *Error) ErrorDetail() *typev1.ErrorDetail {
	return &typev1.ErrorDetail{Code: e.Code, Reason: string(e.Reason)}
}

type TransportEvidence struct {
	TLSVerified, PlaintextLoopback, GatewayAuthenticated, RequestedDevMode bool
	CallerKind                                                             CallerKind
	BearerToken                                                            string
}

func (TransportEvidence) String() string   { return "<redacted-transport>" }
func (TransportEvidence) GoString() string { return "<redacted-transport>" }

type LaunchScope struct{ TenantID, ActorID, DeviceID, SessionID, HostIncarnationID string }
type FactQuery struct {
	TenantID, ActorID, DeviceID, SessionID, TargetRuntimeID string
	TargetRuntimeGeneration                                 uint64
}
type Linkage struct {
	TargetRuntimeID, HostIncarnationID, AgentdIncarnationID, WindowInstanceID, DocumentGeneration, Purpose string
	TargetRuntimeGeneration, SessionEpoch, BindingGeneration                                               uint64
}
type PrincipalFacts struct {
	TenantID, ActorID, DeviceID, SessionID, TargetRuntimeID, PolicyVersion string
	ActorType                                                              typev1.ActorType
	TargetRuntimeGeneration                                                uint64
	AuthMode                                                               AuthMode
}
type ReferenceRecord struct {
	ProtocolProfile, CallerReference string
	ReferenceVersion                 uint64
	Principal                        PrincipalFacts
	Linkage                          Linkage
	IssuedAt, ExpiresAt              time.Time
}
type IssueRequest struct {
	ProtocolProfile, OperationID, ExpectedTenantID, ExpectedActorID, ExpectedDeviceID, ExpectedSessionID string
	Linkage                                                                                              Linkage
	RequestedExpiresAt                                                                                   *time.Time
}
type IssueResult struct {
	ReferenceRecord
	ReceiptReplayed bool
}
type CheckRequest struct {
	ProtocolProfile, CallerReference, RuntimeID, DeviceID string
	RuntimeGeneration                                     uint64
	Linkage                                               Linkage
}
type CheckResult struct {
	ReferenceRecord
	CheckedAt time.Time
}
type VerifiedHostSession struct {
	TenantID, ActorID, DeviceID, SessionID, PolicyVersion string
	ActorType                                             typev1.ActorType
	AuthMode                                              AuthMode
	Deployment                                            DeploymentClass
	ExpiresAt                                             time.Time
	Revoked                                               bool
}
type RuntimeFacts struct {
	TenantID, OperatorID, DeviceID, RuntimeID    string
	RuntimeGeneration                            uint64
	Authorized, Revoked, StoreTenantInconsistent bool
}
type AuthenticatedRuntime struct {
	RuntimeFacts
	CredentialKind RuntimeCredentialKind
	ExpiresAt      time.Time
}
type IdentityFacts struct {
	TenantID, ActorID, DeviceID, SessionID                                                                               string
	ActorType                                                                                                            typev1.ActorType
	Available, OrganizationActive, MemberActive, SessionActive, DeviceAuthorized, DeviceRevoked, StoreTenantInconsistent bool
	SessionExpiresAt                                                                                                     time.Time
}
type StoredReference struct {
	ReferenceRecord
	Retired, StoreTenantInconsistent bool
}
type IssueCommitInput struct {
	Scope            LaunchScope
	RetryNamespace   []byte
	ProjectionDigest [32]byte
	Record           ReferenceRecord
}
type ProfileSource interface {
	CurrentProfile(context.Context) (DeploymentProfile, error)
}
type HostSessionVerifier interface {
	VerifyHostSession(context.Context, TransportEvidence) (VerifiedHostSession, error)
}
type RuntimeVerifier interface {
	VerifyRuntime(context.Context, TransportEvidence) (AuthenticatedRuntime, error)
}
type CurrentFactResolver interface {
	ResolveFacts(context.Context, FactQuery) (IdentityFacts, RuntimeFacts, error)
}
type RandSource interface{ Read([]byte) (int, error) }
type ReferenceStore interface {
	IssueOrReplay(context.Context, IssueCommitInput, func() (string, error)) (StoredReference, bool, error)
	LookupReference(context.Context, string) (StoredReference, bool, error)
	RevokeReference(context.Context, string, string) error
}
