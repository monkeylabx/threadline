// Package taskencoding implements Slice A Core authored-profile negotiation,
// volatile binding lifecycle validation, and content-free control gates.
//
// It admits a profile binding only under current, independently authenticated
// deployment, principal, and operator-policy facts. A binding is volatile
// server-owned session state, never a credential, Grant, or cached allow.
package taskencoding

import (
	"context"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
)

type (
	Status          string
	Code            string
	Reason          string
	DeploymentClass uint8
	ProfileMode     uint8
	PrincipalKind   uint8
	Transport       uint8
	Slot            uint8
	MetadataOp      uint8
)

const (
	DevAuthoredProfileID      = "tl-slice-a-dev-authored"
	DevAuthoredFormatVersion  = uint32(1)
	MessagePlaintextProfileID = "tl-plaintext-slice-a"
	BindingHeader             = "x-threadline-authored-profile-binding"
	MaxBindingTTL             = 600 * time.Second
	MaxOffers                 = 8
	MaxProfileIDBytes         = 64
	MaxBindingHandleBytes     = 128

	StatusUnauthenticated    Status = "UNAUTHENTICATED"
	StatusPermissionDenied   Status = "PERMISSION_DENIED"
	StatusInvalidArgument    Status = "INVALID_ARGUMENT"
	StatusFailedPrecondition Status = "FAILED_PRECONDITION"
	StatusResourceExhausted  Status = "RESOURCE_EXHAUSTED"
	StatusUnavailable        Status = "UNAVAILABLE"
	StatusUnimplemented      Status = "UNIMPLEMENTED"

	CodePermissionDenied         Code = "PERMISSION_DENIED"
	CodeCryptoProfileUnsupported Code = "CRYPTO_PROFILE_UNSUPPORTED"
	CodePayloadTooLarge          Code = "PAYLOAD_TOO_LARGE"
	CodeRateLimited              Code = "RATE_LIMITED"

	ClassProduction, ClassDedicatedDev DeploymentClass = 1, 2
	ModeEncryptedOnly, ModeDevAuthored ProfileMode     = 1, 2
	PrincipalHuman, PrincipalRuntime   PrincipalKind   = 1, 2

	MetadataOpCancelRun          MetadataOp = 1
	MetadataOpRunRead            MetadataOp = 2
	MetadataOpLocalStop          MetadataOp = 3
	MetadataOpReportCleanup      MetadataOp = 4
	MetadataOpRevocationDelivery MetadataOp = 5

	MaxBinaryWrapperBytes, MaxProtoJSONWrapperBytes               = 65536, 131072
	CodeEnvelopeVersionUnsupported                      Code      = "ENVELOPE_VERSION_UNSUPPORTED"
	TransportBinary, TransportProtoJSON                 Transport = 0, 1
	SlotTaskTitle, SlotTaskGoal                         Slot      = 1, 2
	SlotApprovalJustification, SlotApprovalDecisionNote Slot      = 3, 4
)

// Refusal contains only static C2 status, code, and reason tokens.
type Refusal struct {
	Reason Reason
	Status Status
	Code   Code
}

func (r Refusal) Refused() bool { return r != (Refusal{}) }

func (r Refusal) Error() string {
	if r.Code != "" {
		return string(r.Status) + "/" + string(r.Code) + ": " + string(r.Reason)
	}
	return string(r.Status) + ": " + string(r.Reason)
}

type (
	HumanSessionRef struct{ SessionID, SessionGeneration string }
	RuntimeRef      struct{ RuntimeID, RuntimeGeneration string }
	Offer           struct {
		ProfileID         string `json:"profileId"`
		FormatVersion     uint32 `json:"formatVersion"`
		OmitFormatVersion bool   `json:"-"`
	}
	TaskProfile struct {
		Mode          ProfileMode
		ProfileID     string
		FormatVersion uint32
	}
	Principal struct {
		Authenticated, Current, CurrentPermission bool
		Kind                                      PrincipalKind
		TenantID, DeviceID                        string
		Actor                                     standing.ActorRef
		HumanSession                              HumanSessionRef
		Runtime                                   RuntimeRef
		ExpiresAt                                 time.Time
	}
	OperatorPolicy struct {
		Available, Configured, DevEnabled bool
		DeploymentID, PolicyGeneration    string
		DeploymentClass                   DeploymentClass
		Mode                              ProfileMode
		AllowedEncrypted                  []TaskProfile
	}
	Binding struct {
		Handle, DeploymentID, TenantID, DeviceID, PolicyGeneration string
		DeploymentClass                                            DeploymentClass
		Actor                                                      standing.ActorRef
		PrincipalKind                                              PrincipalKind
		HumanSession                                               HumanSessionRef
		Runtime                                                    RuntimeRef
		Profile                                                    TaskProfile
		ExpiresAt                                                  time.Time
	}
	AuditSummary struct {
		Allowed                                           bool
		Refusal                                           Refusal
		DeploymentID, PolicyGeneration, SelectedProfileID string
	}
	NegotiateDecision struct {
		Allowed, Reused, NotProductionVisible bool
		Refusal                               Refusal
		Binding                               Binding
	}
	BindingDecision struct {
		Allowed                        bool
		Refusal                        Refusal
		Profile                        TaskProfile
		DeploymentID, PolicyGeneration string
	}
	EncryptedWrapper struct {
		Ciphertext                 []byte
		E2EEGroupID, CryptoProfile string
		Epoch                      uint64
		EnvelopeVersion            uint32
	}
	SlotInput struct {
		Slot                      Slot
		DevPresent, LegacyPresent bool
		Transport                 Transport
		RawDev                    []byte
		Encrypted                 EncryptedWrapper
	}
	AdmittedSlot struct {
		Slot          Slot
		Present       bool
		Profile       TaskProfile
		OpaquePayload []byte
	}
	AdmitDecision struct {
		BindingDecision
		Slots []AdmittedSlot
	}
	AdmitRequest struct {
		BindingHandle, TaskID, PinTaskID string
		Slots                            []SlotInput
	}
	Clock          interface{ Now() time.Time }
	PolicyResolver interface {
		ResolvePolicy(ctx context.Context) (OperatorPolicy, error)
	}
	BindingStore interface {
		Lookup(ctx context.Context, handle string) (Binding, bool, error)
		Acquire(ctx context.Context, now time.Time, candidate Binding) (Binding, bool, Refusal, error)
	}
	TaskProfilePort interface {
		LookupTaskProfile(ctx context.Context, tenantID, taskID string) (TaskProfile, bool, error)
		PinTaskProfile(ctx context.Context, tenantID, taskID string, profile TaskProfile) error
	}
	Dependencies struct {
		Clock    Clock
		Policy   PolicyResolver
		Bindings BindingStore
		Tasks    TaskProfilePort
	}
	Interface interface {
		NegotiateAuthoredProfile(ctx context.Context, p Principal, offers []Offer) (NegotiateDecision, error)
		AdmitBinding(ctx context.Context, p Principal, bindingHandle string) (BindingDecision, error)
		AdmitAuthored(ctx context.Context, p Principal, req AdmitRequest) (AdmitDecision, error)
		AdmitMetadataControl(ctx context.Context, p Principal, op MetadataOp) (BindingDecision, error)
		RejectUnsupportedEdit(ctx context.Context, p Principal) (BindingDecision, error)
		CheckReceivedWrapperBound(transport Transport, encodedBytes int) Refusal
		ValidateOuterAuthoredJSON(raw []byte) Refusal
	}
)

func makeAudit(ok bool, r Refusal, dep, gen, prof string) AuditSummary {
	if !ok {
		return AuditSummary{Refusal: r}
	}
	return AuditSummary{Allowed: true, DeploymentID: dep, PolicyGeneration: gen, SelectedProfileID: prof}
}

func (d NegotiateDecision) Audit() AuditSummary {
	return makeAudit(d.Allowed, d.Refusal, d.Binding.DeploymentID, d.Binding.PolicyGeneration, d.Binding.Profile.ProfileID)
}

func (d BindingDecision) Audit() AuditSummary {
	return makeAudit(d.Allowed, d.Refusal, d.DeploymentID, d.PolicyGeneration, d.Profile.ProfileID)
}

func NewGate(deps Dependencies) *Gate { return &Gate{deps: deps} }
