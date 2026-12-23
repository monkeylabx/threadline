// Package runtimeidentity implements dedicated-dev (NOT PRODUCTION) Runtime
// credential verification, concurrent-safe enrollment identity binding,
// control-stream epoch fencing, and restricted cleanup-reconciliation identity
// issuance and validation under runtime-control-delivery.md §2 and §7.
// Production mTLS and Device proof remain gated.
package runtimeidentity

import (
	"context"
	"time"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

const (
	MaxCleanupTTL                          = 30 * time.Minute
	MinSecretBytes, MaxSecretBytes         = 16, 256
	MaxIdentifierBytes, MaxAdvertisedTools = 128, 64
)

type DeploymentClass string
type Audience string
type Operation uint8
type Status string
type Reason string

const (
	DeploymentDedicatedDev, DeploymentProduction DeploymentClass = "dedicated-dev", "production"
	AudienceHumanSession, AudienceRuntimeControl Audience        = "threadline.human-session", "threadline.runtime-control"
	AudienceCleanupReport                        Audience        = "threadline.runtime-cleanup-report"

	OperationEnrollRuntime Operation = iota + 1
	OperationControlStream
	OperationReadAuthority
	OperationAdmitRun
	OperationRequestApproval
	OperationAdmitAction
	OperationSubmitEvents
	OperationCompleteRun
	OperationReportCleanup

	StatusUnauthenticated, StatusPermissionDenied   Status = "UNAUTHENTICATED", "PERMISSION_DENIED"
	StatusFailedPrecondition, StatusInvalidArgument Status = "FAILED_PRECONDITION", "INVALID_ARGUMENT"
	StatusNotFound, StatusAlreadyExists             Status = "NOT_FOUND", "ALREADY_EXISTS"
	StatusUnavailable                               Status = "UNAVAILABLE"

	ReasonProfileDisabled, ReasonInvalidTransportEvidence Reason = "profile_disabled", "invalid_transport_evidence"
	ReasonInvalidCredential, ReasonAudienceMismatch       Reason = "invalid_credential", "audience_mismatch"
	ReasonCredentialExpired, ReasonCredentialRevoked      Reason = "credential_expired", "credential_revoked"
	ReasonCredentialSuperseded, ReasonDeviceNotEnrolled   Reason = "credential_superseded", "device_not_enrolled"
	ReasonRuntimeNotEnrolled, ReasonDeviceRevoked         Reason = "runtime_not_enrolled", "device_revoked"
	ReasonAssignmentDenied, ReasonRecipientMismatch       Reason = "assignment_denied", "recipient_mismatch"
	ReasonConnectionEpochFenced, ReasonNotExecutionOwner  Reason = "connection_epoch_fenced", "not_execution_owner"
	ReasonAssignmentNotFound, ReasonAssignmentConflict    Reason = "assignment_not_found", "assignment_conflict"
	ReasonInvalidInput, ReasonDependencyUnavailable       Reason = "invalid_input", "dependency_unavailable"
)

var (
	errInvalidInput, errUnavailable           = newErr(StatusInvalidArgument, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidInput), newErr(StatusUnavailable, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonDependencyUnavailable)
	errProfileDisabled, errInvalidTransport   = newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonProfileDisabled), newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidTransportEvidence)
	errInvalidCredential, errCredSuperseded   = newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidCredential), newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonCredentialSuperseded)
	errAudienceMismatch, errCredRevoked       = newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonAudienceMismatch), newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonCredentialRevoked)
	errCredExpired, errNotExecutionOwner      = newErr(StatusUnauthenticated, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonCredentialExpired), newErr(StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_NOT_EXECUTION_OWNER, ReasonNotExecutionOwner)
	errAssignmentNotFound, errAssignmentTaken = newErr(StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonAssignmentNotFound), newErr(StatusAlreadyExists, typev1.ErrorCode_ERROR_CODE_IDEMPOTENCY_CONFLICT, ReasonAssignmentConflict)
	errDeviceRevoked, errDeviceNotEnrolled    = newErr(StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_REVOKED, ReasonDeviceRevoked), newErr(StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ReasonDeviceNotEnrolled)
	errRuntimeUnenrolled, errEpochFenced      = newErr(StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_DEVICE_NOT_ENROLLED, ReasonRuntimeNotEnrolled), newErr(StatusFailedPrecondition, typev1.ErrorCode_ERROR_CODE_CURSOR_INVALID, ReasonConnectionEpochFenced)
	errAssignmentDenied, errRecipientMismatch = newErr(StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ReasonAssignmentDenied), newErr(StatusPermissionDenied, typev1.ErrorCode_ERROR_CODE_PERMISSION_DENIED, ReasonRecipientMismatch)
)

type DeploymentProfile struct {
	Class                                  DeploymentClass
	DevRuntimeEnabled, ProductionProtected bool
}

func (p DeploymentProfile) AllowsDevRuntime() bool {
	return p.Class == DeploymentDedicatedDev && p.DevRuntimeEnabled && !p.ProductionProtected
}
func (p DeploymentProfile) CurrentProfile(ctx context.Context) (DeploymentProfile, error) {
	return p, ctx.Err()
}

type ProfileSource interface {
	CurrentProfile(ctx context.Context) (DeploymentProfile, error)
}

type Error struct {
	Status Status
	Code   typev1.ErrorCode
	Reason Reason
}

func (e *Error) Error() string {
	return "runtimeidentity: " + string(e.Status) + ": " + string(e.Reason)
}
func (e *Error) ErrorDetail() *typev1.ErrorDetail {
	return &typev1.ErrorDetail{Code: e.Code, Reason: string(e.Reason)}
}

type TransportEvidence struct {
	TLSVerified, GatewayAuthenticated bool
	BearerToken                       string
}

func (TransportEvidence) String() string   { return "<redacted-transport-evidence>" }
func (TransportEvidence) GoString() string { return "<redacted-transport-evidence>" }

type RuntimePrincipal struct {
	TenantID, OperatorID, DeviceID, RuntimeID, CredentialID string
	RuntimeGeneration, ConnectionEpoch, CredentialVersion   uint64
	Audience                                                Audience
	ExpiresAt                                               time.Time
}

func (p RuntimePrincipal) Permits(op Operation) bool {
	return p.Audience == AudienceRuntimeControl && op >= OperationEnrollRuntime && op <= OperationCompleteRun
}

type EnrollRequest struct {
	DeviceID, AgentdVersion string
	AvailableToolIDs        []string
	ConnectorAvailable      bool
}

type RuntimeAssertions struct {
	ExpectedDeviceID, ExpectedRuntimeID         string
	ExpectedGeneration, ExpectedConnectionEpoch uint64
}

type CredentialRecord struct {
	CredentialID, TenantID, OperatorID, DeviceID, RuntimeID string
	CredentialVersion, RuntimeGeneration                    uint64
	Audience                                                Audience
	Deployment                                              DeploymentClass
	ExpiresAt                                               time.Time
	Revoked                                                 bool
}

type SecretStore interface {
	LookupCredential(ctx context.Context, bearerToken string) (CredentialRecord, bool, error)
}

type FactQuery struct{ TenantID, OperatorID, DeviceID, RuntimeID string }

type CurrentFacts struct {
	Available, OrganizationActive, OperatorActive, DeviceExists      bool
	DeviceAuthorized, DeviceRevoked, RuntimeAllowed, RuntimeRevoked  bool
	TenantID, OperatorID, DeviceID, DeviceOwnerID, AssignedRuntimeID string
}

type FactStore interface {
	ResolveRuntimeFacts(ctx context.Context, query FactQuery) (CurrentFacts, error)
}

type EnrollmentRecord struct {
	Principal                            RuntimePrincipal
	AgentdVersion                        string
	AvailableToolIDs, UnresolvedBarriers []string
	ConnectorAvailable, Revoked          bool
	EnrolledAt                           time.Time
}

type EnrollmentStore interface {
	UpsertEnrollment(ctx context.Context, candidate EnrollmentRecord) (EnrollmentRecord, error)
	LookupEnrollment(ctx context.Context, tenantID, deviceID string) (EnrollmentRecord, bool, error)
	AdvanceConnectionEpoch(ctx context.Context, tenantID, runtimeID string, generation uint64) (uint64, error)
}

type CleanupBinding struct {
	TenantID, RunID, OperatorID, DeviceID, RuntimeID string
	RuntimeGeneration, OwnerGeneration, RunFence     uint64
	WorkerID, IntentID, BarrierID                    string
}

type CleanupPrincipal struct {
	AssignmentID, CredentialID string
	CredentialVersion          uint64
	Audience                   Audience
	Binding                    CleanupBinding
	IssuedAt, ExpiresAt        time.Time
}

func (p CleanupPrincipal) Permits(op Operation) bool {
	return p.Audience == AudienceCleanupReport && op == OperationReportCleanup
}

type IssuedCleanupCredential struct {
	BearerToken string
	Principal   CleanupPrincipal
}

func (IssuedCleanupCredential) String() string   { return "<redacted-cleanup-credential>" }
func (IssuedCleanupCredential) GoString() string { return "<redacted-cleanup-credential>" }

type StoredCleanupAssignment struct {
	TokenDigest [32]byte
	Principal   CleanupPrincipal
	Revoked     bool
}

type CleanupStore interface {
	CreateCleanup(ctx context.Context, rec StoredCleanupAssignment) error
	RotateCleanup(ctx context.Context, rec StoredCleanupAssignment) error
	RevokeCleanup(ctx context.Context, tenantID, assignmentID string) error
	LookupCleanup(ctx context.Context, tenantID, assignmentID string) (StoredCleanupAssignment, bool, error)
	LookupCleanupByDigest(ctx context.Context, digest [32]byte) (StoredCleanupAssignment, bool, error)
}
