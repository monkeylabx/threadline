package runtimeidentity

import (
	"context"
	"slices"
	"strconv"
	"sync"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type scopedKey struct{ tenantID, id string }

type MemoryEnrollmentStore struct {
	mu        sync.Mutex
	nextSeq   uint64
	byDevice  map[scopedKey]EnrollmentRecord
	byRuntime map[scopedKey]scopedKey
}

func NewMemoryEnrollmentStore() *MemoryEnrollmentStore {
	return &MemoryEnrollmentStore{byDevice: make(map[scopedKey]EnrollmentRecord), byRuntime: make(map[scopedKey]scopedKey)}
}

func (s *MemoryEnrollmentStore) UpsertEnrollment(ctx context.Context, cand EnrollmentRecord) (EnrollmentRecord, error) {
	if err := firstErr(ctx.Err(), cond(!validCandidatePrincipal(cand.Principal), errInvalidInput), cond(cand.Revoked, errDeviceRevoked)); err != nil {
		return EnrollmentRecord{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dk := scopedKey{cand.Principal.TenantID, cand.Principal.DeviceID}
	if existing, ok := s.byDevice[dk]; ok {
		updated, err := applyEnrollmentUpdate(existing, cand)
		if err == nil {
			s.byDevice[dk] = updated
		}
		return cloneEnrollment(updated), err
	}
	rtID, err := s.allocateRuntimeID(dk, cand.Principal.RuntimeID)
	if err != nil {
		return EnrollmentRecord{}, err
	}
	cand.Principal.RuntimeID, cand.Principal.ConnectionEpoch = rtID, 1
	cand.AvailableToolIDs, cand.UnresolvedBarriers = slices.Clone(cand.AvailableToolIDs), slices.Clone(cand.UnresolvedBarriers)
	s.byDevice[dk], s.byRuntime[scopedKey{dk.tenantID, rtID}] = cand, dk
	return cloneEnrollment(cand), nil
}

func (s *MemoryEnrollmentStore) LookupEnrollment(ctx context.Context, tenantID, deviceID string) (EnrollmentRecord, bool, error) {
	if err := ctx.Err(); err != nil {
		return EnrollmentRecord{}, false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, ok := s.byDevice[scopedKey{tenantID, deviceID}]
	return cloneEnrollment(rec), ok, nil
}

func (s *MemoryEnrollmentStore) AdvanceConnectionEpoch(ctx context.Context, tenantID, runtimeID string, generation uint64) (uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dk, ok := s.byRuntime[scopedKey{tenantID, runtimeID}]
	rec := s.byDevice[dk]
	if err := firstErr(ctx.Err(), cond(!ok, errRuntimeUnenrolled), cond(rec.Revoked, errDeviceRevoked), cond(rec.Principal.RuntimeGeneration != generation, errCredSuperseded)); err != nil {
		return 0, err
	}
	rec.Principal.ConnectionEpoch++
	s.byDevice[dk] = rec
	return rec.Principal.ConnectionEpoch, nil
}

func (s *MemoryEnrollmentStore) SetUnresolvedBarriers(tenantID, runtimeID string, barriers []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	dk, ok := s.byRuntime[scopedKey{tenantID, runtimeID}]
	if err := firstErr(cond(!validRequiredIDs(tenantID, runtimeID) || !validRequiredIDs(barriers...), errInvalidInput), cond(!ok, newErr(StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonRuntimeNotEnrolled))); err != nil {
		return err
	}
	rec := s.byDevice[dk]
	rec.UnresolvedBarriers = slices.Clone(barriers)
	s.byDevice[dk] = rec
	return nil
}

func (s *MemoryEnrollmentStore) allocateRuntimeID(dk scopedKey, preferred string) (string, error) {
	if preferred != "" {
		owner, taken := s.byRuntime[scopedKey{dk.tenantID, preferred}]
		return preferred, cond(taken && owner != dk, errAssignmentDenied)
	}
	s.nextSeq++
	for s.byRuntime[scopedKey{dk.tenantID, "rt-" + strconv.FormatUint(s.nextSeq, 10)}] != (scopedKey{}) {
		s.nextSeq++
	}
	return "rt-" + strconv.FormatUint(s.nextSeq, 10), nil
}

func applyEnrollmentUpdate(ex, cand EnrollmentRecord) (EnrollmentRecord, error) {
	ep, cp := ex.Principal, cand.Principal
	sup := cp.RuntimeGeneration < ep.RuntimeGeneration || (cp.RuntimeGeneration == ep.RuntimeGeneration && (cp.CredentialVersion < ep.CredentialVersion || (cp.CredentialVersion == ep.CredentialVersion && cp.CredentialID != ep.CredentialID)))
	if err := firstErr(cond(ex.Revoked, errDeviceRevoked), cond(ep.OperatorID != cp.OperatorID || (cp.RuntimeID != "" && cp.RuntimeID != ep.RuntimeID), errAssignmentDenied), cond(sup, errCredSuperseded)); err != nil {
		return EnrollmentRecord{}, err
	}
	if cp.RuntimeGeneration > ep.RuntimeGeneration || cp.CredentialVersion > ep.CredentialVersion {
		ex.Principal.ConnectionEpoch++
	}
	ex.Principal.RuntimeGeneration, ex.Principal.CredentialID, ex.Principal.CredentialVersion = cp.RuntimeGeneration, cp.CredentialID, cp.CredentialVersion
	ex.AgentdVersion, ex.AvailableToolIDs, ex.ConnectorAvailable = cand.AgentdVersion, slices.Clone(cand.AvailableToolIDs), cand.ConnectorAvailable
	return ex, nil
}

func validCandidatePrincipal(p RuntimePrincipal) bool {
	return validRequiredIDs(p.TenantID, p.OperatorID, p.DeviceID, p.CredentialID) && validOptionalIDs(p.RuntimeID) && p.RuntimeGeneration > 0 && p.CredentialVersion > 0
}

func validEnrolledShape(rec EnrollmentRecord, tenantID, deviceID string) bool {
	p := rec.Principal
	return p.TenantID == tenantID && p.DeviceID == deviceID && validCandidatePrincipal(p) && p.RuntimeID != "" && p.ConnectionEpoch > 0
}

func cloneEnrollment(rec EnrollmentRecord) EnrollmentRecord {
	rec.AvailableToolIDs, rec.UnresolvedBarriers = slices.Clone(rec.AvailableToolIDs), slices.Clone(rec.UnresolvedBarriers)
	return rec
}
