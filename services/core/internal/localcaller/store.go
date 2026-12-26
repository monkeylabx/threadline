package localcaller

import (
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"sync"
)

type issueReceipt struct{ proj, ref [32]byte }

// MemoryReferenceStore is a concurrent-safe ephemeral in-memory ReferenceStore.
// Restarts discard ephemeral records so Checks fail closed without resetting
// durable Run receipts or safety barriers.
type MemoryReferenceStore struct {
	mu          sync.Mutex
	nextVersion uint64
	byRef       map[[32]byte]*StoredReference
	byRetry     map[string]issueReceipt
	launchCount map[LaunchScope]int
}

func NewMemoryReferenceStore() *MemoryReferenceStore {
	return &MemoryReferenceStore{byRef: map[[32]byte]*StoredReference{}, byRetry: map[string]issueReceipt{}, launchCount: map[LaunchScope]int{}}
}

func (s *MemoryReferenceStore) IssueOrReplay(ctx context.Context, in IssueCommitInput, mint func() (string, error)) (StoredReference, bool, error) {
	if ctx.Err() != nil || s == nil || s.byRef == nil || mint == nil {
		return StoredReference{}, false, errUnavailable
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if rec, found, err := s.replayLocked(in); found || err != nil {
		return rec, found, err
	}
	if err := s.checkCapacityLocked(in); err != nil {
		return StoredReference{}, false, err
	}
	ref, err := mint()
	d := sha256.Sum256([]byte(ref))
	if err != nil || s.byRef[d] != nil {
		return StoredReference{}, false, errUnavailable
	}
	s.nextVersion++
	in.Record.ProtocolProfile, in.Record.CallerReference, in.Record.ReferenceVersion = ProtocolProfile, ref, s.nextVersion
	rec := &StoredReference{ReferenceRecord: in.Record}
	s.byRef[d], s.byRetry[string(in.RetryNamespace)], s.launchCount[in.Scope] = rec, issueReceipt{in.ProjectionDigest, d}, s.launchCount[in.Scope]+1
	return *rec, false, nil
}

func (s *MemoryReferenceStore) LookupReference(ctx context.Context, ref string) (StoredReference, bool, error) {
	if ctx.Err() != nil || s == nil {
		return StoredReference{}, false, errUnavailable
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if rec := s.byRef[sha256.Sum256([]byte(ref))]; rec != nil && subtle.ConstantTimeCompare([]byte(rec.CallerReference), []byte(ref)) == 1 {
		return *rec, true, nil
	}
	return StoredReference{}, false, nil
}

func (s *MemoryReferenceStore) RevokeReference(ctx context.Context, tenantID, ref string) error {
	if ctx.Err() != nil || s == nil {
		return errUnavailable
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if rec := s.byRef[sha256.Sum256([]byte(ref))]; rec != nil && rec.Principal.TenantID == tenantID && subtle.ConstantTimeCompare([]byte(rec.CallerReference), []byte(ref)) == 1 {
		rec.Retired = true
	}
	return nil
}

func (s *MemoryReferenceStore) replayLocked(in IssueCommitInput) (StoredReference, bool, error) {
	rcpt, ok := s.byRetry[string(in.RetryNamespace)]
	if !ok {
		return StoredReference{}, false, nil
	}
	rec := s.byRef[rcpt.ref]
	if err := cmp.Or(cond(rcpt.proj != in.ProjectionDigest, errIdempotency), cond(rec == nil || rec.Retired || !in.Record.IssuedAt.Before(rec.ExpiresAt), errRefUnavailable)); err != nil {
		return StoredReference{}, false, err
	}
	return *rec, true, nil
}

func (s *MemoryReferenceStore) checkCapacityLocked(in IssueCommitInput) error {
	active, now, exp, sc := 0, in.Record.IssuedAt, in.Record.ExpiresAt, in.Scope
	hostKey := [3]string{sc.TenantID, sc.DeviceID, sc.HostIncarnationID}
	for _, rec := range s.byRef {
		if !rec.Retired && now.Before(rec.ExpiresAt) && [3]string{rec.Principal.TenantID, rec.Principal.DeviceID, rec.Linkage.HostIncarnationID} == hostKey {
			active++
		}
	}
	return cmp.Or(cond(active >= MaxActiveReferencesPerHost || s.launchCount[sc] >= MaxReceiptsPerLaunchNamespace || s.nextVersion >= MaxSignedBigInt, errCapacity), cond(!exp.After(now) || exp.Sub(now) > MaxTTL, errInvalidInput))
}
