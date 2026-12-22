package runtimeidentity

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"slices"
	"sync"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

type SecretEntry struct {
	BearerToken string
	Record      CredentialRecord
}

func (SecretEntry) String() string   { return "<redacted-secret-entry>" }
func (SecretEntry) GoString() string { return "<redacted-secret-entry>" }

type storedSecret struct {
	digest [32]byte
	record CredentialRecord
}

type StaticSecretStore struct {
	mu      sync.RWMutex
	entries []storedSecret
}

func NewStaticSecretStore(entries []SecretEntry) (*StaticSecretStore, error) {
	if len(entries) == 0 {
		return nil, errInvalidInput
	}
	s := &StaticSecretStore{entries: make([]storedSecret, 0, len(entries))}
	for _, entry := range entries {
		if err := s.putLocked(entry, false); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *StaticSecretStore) LookupCredential(ctx context.Context, bearerToken string) (CredentialRecord, bool, error) {
	if err := ctx.Err(); err != nil {
		return CredentialRecord{}, false, err
	}
	digest, matched, found := sha256.Sum256([]byte(bearerToken)), CredentialRecord{}, false
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, entry := range s.entries {
		if subtle.ConstantTimeCompare(entry.digest[:], digest[:]) == 1 {
			matched, found = entry.record, true
		}
	}
	return matched, found, nil
}

func (s *StaticSecretStore) Rotate(next SecretEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.putLocked(next, true)
}

func (s *StaticSecretStore) Revoke(tenantID, credentialID string) error {
	if !validRequiredIDs(tenantID, credentialID) {
		return errInvalidInput
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.entries {
		if s.entries[i].record.TenantID == tenantID && s.entries[i].record.CredentialID == credentialID {
			s.entries[i].record.Revoked = true
			return nil
		}
	}
	return newErr(StatusNotFound, typev1.ErrorCode_ERROR_CODE_UNSPECIFIED, ReasonInvalidCredential)
}

func (s *StaticSecretStore) putLocked(e SecretEntry, rotate bool) error {
	e.Record.ExpiresAt = e.Record.ExpiresAt.UTC()
	if !validSecretInput(e.BearerToken, e.Record) {
		return errInvalidInput
	}
	item := storedSecret{digest: sha256.Sum256([]byte(e.BearerToken)), record: e.Record}
	if slices.ContainsFunc(s.entries, func(ex storedSecret) bool { return secretConflicts(ex, item, rotate) }) {
		return errInvalidInput
	}
	for i := range s.entries {
		if rotate && s.entries[i].record.TenantID == e.Record.TenantID && s.entries[i].record.DeviceID == e.Record.DeviceID {
			s.entries[i].record.Revoked = true
		}
	}
	s.entries = append(s.entries, item)
	return nil
}

func validSecretInput(token string, rec CredentialRecord) bool {
	return validBearerToken(token) && validCredentialShape(rec) && rec.Audience != "" && rec.Deployment != ""
}

func secretConflicts(ex, next storedSecret, rotate bool) bool {
	sameTenant := ex.record.TenantID == next.record.TenantID
	badStep := next.record.RuntimeGeneration < ex.record.RuntimeGeneration || next.record.CredentialVersion <= ex.record.CredentialVersion
	return subtle.ConstantTimeCompare(ex.digest[:], next.digest[:]) == 1 || (sameTenant && ex.record.CredentialID == next.record.CredentialID) || (rotate && sameTenant && ex.record.DeviceID == next.record.DeviceID && badStep)
}

func validCredentialShape(cred CredentialRecord) bool {
	return validRequiredIDs(cred.CredentialID, cred.TenantID, cred.OperatorID, cred.DeviceID) && validOptionalIDs(cred.RuntimeID) && cred.CredentialVersion > 0 && cred.RuntimeGeneration > 0 && !cred.ExpiresAt.IsZero()
}
