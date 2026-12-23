package runtimeidentity

import (
	"context"
	"crypto/subtle"
	"slices"
	"sync"
	"time"
)

type MemoryCleanupStore struct {
	mu           sync.RWMutex
	byAssignment map[scopedKey]int
	entries      []StoredCleanupAssignment
}

func NewMemoryCleanupStore() *MemoryCleanupStore {
	return &MemoryCleanupStore{byAssignment: make(map[scopedKey]int)}
}

func (s *MemoryCleanupStore) CreateCleanup(ctx context.Context, rec StoredCleanupAssignment) error {
	if err := firstErr(ctx.Err(), cond(rec.TokenDigest == ([32]byte{}) || !validStoredCleanup(rec), errInvalidInput)); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	key := scopedKey{rec.Principal.Binding.TenantID, rec.Principal.AssignmentID}
	if _, exists := s.byAssignment[key]; exists || s.hasConflictLocked(rec) {
		return errAssignmentTaken
	}
	s.byAssignment[key] = len(s.entries)
	s.entries = append(s.entries, rec)
	return nil
}

func (s *MemoryCleanupStore) RotateCleanup(ctx context.Context, rec StoredCleanupAssignment) error {
	if err := firstErr(ctx.Err(), cond(rec.TokenDigest == ([32]byte{}) || !validStoredCleanup(rec), errInvalidInput)); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	key := scopedKey{rec.Principal.Binding.TenantID, rec.Principal.AssignmentID}
	idx, ok := s.byAssignment[key]
	if !ok {
		return errAssignmentNotFound
	}
	cur := s.entries[idx]
	if err := firstErr(
		cond(cur.Principal.Binding != rec.Principal.Binding, errNotExecutionOwner),
		cond(rec.Principal.CredentialVersion != cur.Principal.CredentialVersion+1 || s.hasConflictLocked(rec), errAssignmentTaken),
	); err != nil {
		return err
	}
	s.entries[idx].Revoked = true
	s.byAssignment[key] = len(s.entries)
	s.entries = append(s.entries, rec)
	return nil
}

func (s *MemoryCleanupStore) RevokeCleanup(ctx context.Context, tenantID, assignmentID string) error {
	if err := firstErr(ctx.Err(), cond(!validRequiredIDs(tenantID, assignmentID), errInvalidInput)); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	idx, ok := s.byAssignment[scopedKey{tenantID, assignmentID}]
	if !ok {
		return errAssignmentNotFound
	}
	s.entries[idx].Revoked = true
	return nil
}

func (s *MemoryCleanupStore) LookupCleanup(ctx context.Context, tenantID, assignmentID string) (StoredCleanupAssignment, bool, error) {
	if err := ctx.Err(); err != nil {
		return StoredCleanupAssignment{}, false, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	idx, ok := s.byAssignment[scopedKey{tenantID, assignmentID}]
	if !ok {
		return StoredCleanupAssignment{}, false, nil
	}
	return s.entries[idx], true, nil
}

func (s *MemoryCleanupStore) LookupCleanupByDigest(ctx context.Context, digest [32]byte) (StoredCleanupAssignment, bool, error) {
	if err := ctx.Err(); err != nil {
		return StoredCleanupAssignment{}, false, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	var matched StoredCleanupAssignment
	found := false
	for _, entry := range s.entries {
		if subtle.ConstantTimeCompare(entry.TokenDigest[:], digest[:]) == 1 {
			matched, found = entry, true
		}
	}
	return matched, found, nil
}

func (s *MemoryCleanupStore) hasConflictLocked(next StoredCleanupAssignment) bool {
	return slices.ContainsFunc(s.entries, func(ex StoredCleanupAssignment) bool {
		sameCred := ex.Principal.Binding.TenantID == next.Principal.Binding.TenantID && ex.Principal.CredentialID == next.Principal.CredentialID
		return subtle.ConstantTimeCompare(ex.TokenDigest[:], next.TokenDigest[:]) == 1 || sameCred
	})
}

func validCleanupBinding(b CleanupBinding) bool {
	return validRequiredIDs(b.TenantID, b.RunID, b.OperatorID, b.DeviceID, b.RuntimeID, b.WorkerID) && b.RuntimeGeneration > 0 && b.OwnerGeneration > 0 && b.RunFence > 0 && (b.IntentID != "" || b.BarrierID != "") && validOptionalIDs(b.IntentID, b.BarrierID)
}

func validCleanupIssue(assignmentID, credID string, b CleanupBinding, ttl time.Duration) bool {
	return validRequiredIDs(assignmentID, credID) && validCleanupBinding(b) && ttl > 0 && ttl <= MaxCleanupTTL
}

func validStoredCleanup(rec StoredCleanupAssignment) bool {
	p := rec.Principal
	return p.CredentialVersion > 0 && !p.IssuedAt.IsZero() && !p.ExpiresAt.IsZero() && validCleanupIssue(p.AssignmentID, p.CredentialID, p.Binding, p.ExpiresAt.Sub(p.IssuedAt))
}
