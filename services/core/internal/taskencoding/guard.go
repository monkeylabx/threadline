package taskencoding

import "time"

func isPrintableASCII(s string, maxBytes int) bool {
	if len(s) < 1 || len(s) > maxBytes {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < 0x21 || s[i] > 0x7e {
			return false
		}
	}
	return true
}

func hasExclusiveSession(p Principal) bool {
	if p.Kind == PrincipalHuman {
		return p.HumanSession.SessionID != "" && p.HumanSession.SessionGeneration != "" && p.Runtime == (RuntimeRef{})
	}
	return p.Kind == PrincipalRuntime && p.Runtime.RuntimeID != "" && p.Runtime.RuntimeGeneration != "" && p.HumanSession == (HumanSessionRef{})
}

func validateAuthOnly(p Principal, now time.Time) Refusal {
	if !p.Authenticated || p.TenantID == "" || p.Actor.ID == "" || p.Actor.Type == 0 || p.DeviceID == "" || !hasExclusiveSession(p) {
		return errUnauthenticated
	}
	if !p.ExpiresAt.IsZero() && !now.Before(p.ExpiresAt) {
		return errUnauthenticated
	}
	return Refusal{}
}

func validatePrincipal(p Principal, now time.Time) Refusal {
	if r := validateAuthOnly(p, now); r.Refused() {
		return r
	}
	if !p.Current || !p.CurrentPermission {
		return errPermissionDenied
	}
	return Refusal{}
}

func ownsBinding(p Principal, b Binding) bool {
	return b.TenantID == p.TenantID && b.Actor == p.Actor && b.DeviceID == p.DeviceID && b.PrincipalKind == p.Kind
}

func validModeForClass(cls DeploymentClass, mode ProfileMode, devEnabled bool) bool {
	if mode == ModeDevAuthored {
		return cls == ClassDedicatedDev && devEnabled
	}
	return mode == ModeEncryptedOnly && (cls == ClassProduction || cls == ClassDedicatedDev) && !devEnabled
}

func validatePolicy(pol OperatorPolicy) Refusal {
	if !pol.Available {
		return errUnavailable
	}
	if !pol.Configured || !isPrintableASCII(pol.DeploymentID, MaxBindingHandleBytes) || pol.PolicyGeneration == "" || !validModeForClass(pol.DeploymentClass, pol.Mode, pol.DevEnabled) {
		return errProfileUnsupported
	}
	return Refusal{}
}

func validateOffers(offers []Offer) Refusal {
	if len(offers) > MaxOffers {
		return errPayloadTooLarge
	}
	seen := make(map[Offer]struct{}, len(offers))
	for _, o := range offers {
		if _, dup := seen[o]; dup || o.OmitFormatVersion || !isPrintableASCII(o.ProfileID, MaxProfileIDBytes) {
			return errInvalidInput
		}
		seen[o] = struct{}{}
	}
	return Refusal{}
}

func isAllowedEncrypted(allowed []TaskProfile, id string, ver uint32) bool {
	if ver == 0 || id == DevAuthoredProfileID || id == MessagePlaintextProfileID || !isPrintableASCII(id, MaxProfileIDBytes) {
		return false
	}
	for _, a := range allowed {
		if a.ProfileID == id && a.FormatVersion == ver {
			return true
		}
	}
	return false
}

func supportsProfile(pol OperatorPolicy, tp TaskProfile) bool {
	if pol.Mode == ModeDevAuthored {
		return tp == TaskProfile{Mode: ModeDevAuthored, ProfileID: DevAuthoredProfileID, FormatVersion: DevAuthoredFormatVersion}
	}
	return pol.Mode == ModeEncryptedOnly && tp.Mode == ModeEncryptedOnly && isAllowedEncrypted(pol.AllowedEncrypted, tp.ProfileID, tp.FormatVersion)
}
