package localcaller

import (
	"cmp"
	"encoding/binary"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const retryNamespaceDomain, issuanceProjectionDomain = "threadline.local-caller-ref-ns/1\x00", "threadline.local-caller-ref-issue/1\x00"
const minTimestampSeconds, maxTimestampSeconds = int64(-62135596800), int64(253402300799)

func appendLenStr(buf []byte, ss ...string) []byte {
	for _, s := range ss {
		buf = append(binary.BigEndian.AppendUint32(buf, uint32(len(s))), s...)
	}
	return buf
}

// CanonicalRetryNamespace encodes the exact #375 retry namespace tuple.
func CanonicalRetryNamespace(scope LaunchScope, operationID string) []byte {
	return appendLenStr(append([]byte(nil), retryNamespaceDomain...), scope.TenantID, scope.ActorID, scope.DeviceID, scope.SessionID, scope.HostIncarnationID, operationID)
}

// CanonicalIssuanceProjection encodes the exact #375 canonical issuance projection.
func CanonicalIssuanceProjection(req IssueRequest) []byte {
	l := req.Linkage
	buf := appendLenStr(binary.BigEndian.AppendUint64(appendLenStr(append([]byte(nil), issuanceProjectionDomain...), req.ProtocolProfile, req.OperationID, l.TargetRuntimeID), l.TargetRuntimeGeneration), l.HostIncarnationID, l.AgentdIncarnationID, l.WindowInstanceID, l.DocumentGeneration)
	buf = appendLenStr(binary.BigEndian.AppendUint64(binary.BigEndian.AppendUint64(buf, l.SessionEpoch), l.BindingGeneration), l.Purpose)
	if req.RequestedExpiresAt == nil {
		return append(buf, 0)
	}
	ts := req.RequestedExpiresAt.UTC()
	return binary.BigEndian.AppendUint32(binary.BigEndian.AppendUint64(append(buf, 1), uint64(ts.Unix())), uint32(ts.Nanosecond()))
}

func validateIssueRequest(req IssueRequest) error {
	badOpt := slices.ContainsFunc([]string{req.ExpectedTenantID, req.ExpectedActorID, req.ExpectedDeviceID, req.ExpectedSessionID}, func(s string) bool { return s != "" && !validIdentifier(s) })
	badTS := req.RequestedExpiresAt != nil && (req.RequestedExpiresAt.IsZero() || req.RequestedExpiresAt.UTC().Unix() < minTimestampSeconds || req.RequestedExpiresAt.UTC().Unix() > maxTimestampSeconds)
	return cmp.Or(cond(!validIdentifier(req.ProtocolProfile), errInvalidInput), cond(req.ProtocolProfile != ProtocolProfile, errUnsupportedVer), cond(!validASCIIOpaque(req.OperationID) || !validLinkage(req.Linkage) || badOpt || badTS, errInvalidInput))
}

func validateCheckRequest(req CheckRequest) error {
	bad := !validASCIIOpaque(req.CallerReference) || !validIdentifiers(req.RuntimeID, req.DeviceID) || req.RuntimeGeneration < 1 || req.RuntimeGeneration > MaxSignedBigInt || !validLinkage(req.Linkage) || req.RuntimeID != req.Linkage.TargetRuntimeID || req.RuntimeGeneration != req.Linkage.TargetRuntimeGeneration
	return cmp.Or(cond(!validIdentifier(req.ProtocolProfile), errInvalidInput), cond(req.ProtocolProfile != ProtocolProfile, errUnsupportedVer), cond(bad, errInvalidInput))
}

func clampExpiry(now, sessExp, factExp time.Time, requested *time.Time) (time.Time, error) {
	bounds := []time.Time{now.Add(MaxTTL), sessExp.UTC(), factExp.UTC()}
	if requested != nil {
		bounds = append(bounds, requested.UTC())
	}
	exp := slices.MinFunc(bounds, time.Time.Compare)
	return exp, cmp.Or(cond(requested != nil && !requested.UTC().After(now), errInvalidInput), cond(!exp.After(now), errInvalidSession))
}

func validLinkage(l Linkage) bool {
	return validIdentifiers(l.TargetRuntimeID, l.HostIncarnationID, l.AgentdIncarnationID, l.WindowInstanceID, l.DocumentGeneration) && l.TargetRuntimeGeneration >= 1 && l.TargetRuntimeGeneration <= MaxSignedBigInt && l.SessionEpoch >= 1 && l.SessionEpoch <= MaxSignedBigInt && l.BindingGeneration >= 1 && l.BindingGeneration <= MaxSignedBigInt && l.Purpose == PurposeAgentdLocal
}
func validIdentifier(v string) bool {
	return v != "" && len(v) <= MaxIdentifierBytes && utf8.ValidString(v) && strings.TrimSpace(v) == v && !strings.ContainsFunc(v, unicode.IsControl)
}
func validASCIIOpaque(v string) bool {
	return v != "" && len(v) <= MaxIdentifierBytes && !strings.ContainsFunc(v, func(r rune) bool { return r < 0x21 || r > 0x7e })
}
func validIdentifiers(ids ...string) bool {
	return !slices.ContainsFunc(ids, func(id string) bool { return !validIdentifier(id) })
}
