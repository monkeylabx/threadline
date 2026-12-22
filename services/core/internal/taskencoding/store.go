package taskencoding

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
)

type tupleKey struct {
	deploymentID, tenantID, deviceID, principalID, generation string
	actor                                                     standing.ActorRef
	kind                                                      PrincipalKind
}

// MemoryBindingStore is the volatile, bounded in-memory AuthoredProfileBinding
// store. Restarting Core drops all bindings and forces renegotiation.
type MemoryBindingStore struct {
	mu        sync.Mutex
	capacity  int
	handleGen func() (string, error)
	byHandle  map[string]Binding
	byTuple   map[tupleKey]string
}

// NewMemoryBindingStore constructs an isolated volatile binding store.
func NewMemoryBindingStore(capacity int, handleGen func() (string, error)) *MemoryBindingStore {
	if handleGen == nil {
		handleGen = defaultHandle
	}
	return &MemoryBindingStore{capacity: max(capacity, 0), handleGen: handleGen, byHandle: make(map[string]Binding), byTuple: make(map[tupleKey]string)}
}

func (s *MemoryBindingStore) Lookup(ctx context.Context, handle string) (Binding, bool, error) {
	if err := ctx.Err(); err != nil {
		return Binding{}, false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.byHandle[handle]
	return b, ok, nil
}

func (s *MemoryBindingStore) Acquire(ctx context.Context, now time.Time, candidate Binding) (Binding, bool, Refusal, error) {
	if err := ctx.Err(); err != nil {
		return Binding{}, false, Refusal{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	key := keyFor(candidate)
	if h, ok := s.byTuple[key]; ok {
		if existing := s.byHandle[h]; canReuse(existing, candidate, now) {
			return existing, true, Refusal{}, nil
		}
		delete(s.byHandle, h)
		delete(s.byTuple, key)
	}
	s.purgeExpiredLocked(now)
	if len(s.byTuple) >= s.capacity {
		return Binding{}, false, Refusal{Reason: "rate-limited", Status: StatusResourceExhausted, Code: CodeRateLimited}, nil
	}
	handle, err := s.mintHandleLocked()
	if err != nil {
		return Binding{}, false, Refusal{}, err
	}
	candidate.Handle = handle
	s.byHandle[handle], s.byTuple[key] = candidate, handle
	return candidate, false, Refusal{}, nil
}

// LiveCount reports currently unexpired bindings at now without mutating state.
func (s *MemoryBindingStore) LiveCount(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, h := range s.byTuple {
		if now.Before(s.byHandle[h].ExpiresAt) {
			n++
		}
	}
	return n
}

func (s *MemoryBindingStore) purgeExpiredLocked(now time.Time) {
	for k, h := range s.byTuple {
		if !now.Before(s.byHandle[h].ExpiresAt) {
			delete(s.byHandle, h)
			delete(s.byTuple, k)
		}
	}
}

func (s *MemoryBindingStore) mintHandleLocked() (string, error) {
	for range 4 {
		h, err := s.handleGen()
		if err != nil || !isPrintableASCII(h, MaxBindingHandleBytes) {
			return "", errors.New("invalid generated binding handle")
		}
		if _, exists := s.byHandle[h]; !exists {
			return h, nil
		}
	}
	return "", errors.New("binding handle collision")
}

func keyFor(b Binding) tupleKey {
	pid, gen := b.HumanSession.SessionID, b.HumanSession.SessionGeneration
	if b.PrincipalKind == PrincipalRuntime {
		pid, gen = b.Runtime.RuntimeID, b.Runtime.RuntimeGeneration
	}
	return tupleKey{deploymentID: b.DeploymentID, tenantID: b.TenantID, actor: b.Actor, deviceID: b.DeviceID, kind: b.PrincipalKind, principalID: pid, generation: gen}
}

func canReuse(existing, candidate Binding, now time.Time) bool {
	return now.Before(existing.ExpiresAt) && existing.DeploymentClass == candidate.DeploymentClass &&
		existing.PolicyGeneration == candidate.PolicyGeneration && existing.Profile == candidate.Profile
}

func defaultHandle() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return "apb_" + hex.EncodeToString(buf[:]), nil
}

func buildCandidateBinding(p Principal, pol OperatorPolicy, sel TaskProfile, now time.Time) Binding {
	exp := now.Add(MaxBindingTTL)
	if !p.ExpiresAt.IsZero() && p.ExpiresAt.Before(exp) {
		exp = p.ExpiresAt
	}
	return Binding{DeploymentID: pol.DeploymentID, DeploymentClass: pol.DeploymentClass, TenantID: p.TenantID, Actor: p.Actor, DeviceID: p.DeviceID, PrincipalKind: p.Kind, HumanSession: p.HumanSession, Runtime: p.Runtime, PolicyGeneration: pol.PolicyGeneration, Profile: sel, ExpiresAt: exp}
}
