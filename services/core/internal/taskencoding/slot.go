package taskencoding

import "bytes"

var slotSpecs = [5]struct {
	min, max        int
	optional, valid bool
}{
	SlotTaskTitle:             {1, 256, false, true},
	SlotTaskGoal:              {1, 61440, false, true},
	SlotApprovalJustification: {1, 8192, false, true},
	SlotApprovalDecisionNote:  {0, 8192, true, true},
}

func checkWrapperBound(transport Transport, encodedBytes int) Refusal {
	if encodedBytes < 0 || transport > TransportProtoJSON {
		return errInvalidInput
	}
	if (transport == TransportBinary && encodedBytes > MaxBinaryWrapperBytes) || encodedBytes > MaxProtoJSONWrapperBytes {
		return errPayloadTooLarge
	}
	return Refusal{}
}

func classifySlot(s SlotInput) (ProfileMode, bool) {
	if int(s.Slot) >= len(slotSpecs) || !slotSpecs[s.Slot].valid || (s.DevPresent && s.LegacyPresent) {
		return 0, false
	}
	if !s.DevPresent && !s.LegacyPresent {
		return 0, slotSpecs[s.Slot].optional
	}
	if s.DevPresent {
		return ModeDevAuthored, true
	}
	return ModeEncryptedOnly, true
}

func validateSlotModes(slots []SlotInput) Refusal {
	var seen ProfileMode
	var seenSlot [5]bool
	for _, s := range slots {
		mode, ok := classifySlot(s)
		if !ok || seenSlot[s.Slot] || (mode != 0 && seen != 0 && seen != mode) {
			return errInvalidInput
		}
		seenSlot[s.Slot] = true
		if mode != 0 {
			seen = mode
		}
	}
	return Refusal{}
}

func admitSlots(bound TaskProfile, slots []SlotInput) ([]AdmittedSlot, Refusal) {
	out := make([]AdmittedSlot, len(slots))
	for i, in := range slots {
		out[i] = AdmittedSlot{Slot: in.Slot}
		var r Refusal
		if in.DevPresent {
			out[i], r = admitDevSlot(bound, in)
		} else if in.LegacyPresent {
			out[i], r = admitEncryptedSlot(bound, in)
		}
		if r.Refused() {
			return nil, r
		}
	}
	return out, Refusal{}
}

func admitEncryptedSlot(bound TaskProfile, in SlotInput) (AdmittedSlot, Refusal) {
	e := in.Encrypted
	if bound.Mode != ModeEncryptedOnly || e.CryptoProfile != bound.ProfileID {
		return AdmittedSlot{}, errProfileUnsupported
	}
	if e.EnvelopeVersion == 0 || e.EnvelopeVersion != bound.FormatVersion {
		return AdmittedSlot{}, errVersionUnsupported
	}
	if e.E2EEGroupID == "" || len(e.Ciphertext) == 0 {
		return AdmittedSlot{}, errInvalidInput
	}
	return AdmittedSlot{Slot: in.Slot, Present: true, Profile: bound, OpaquePayload: bytes.Clone(e.Ciphertext)}, Refusal{}
}

func admitDevSlot(bound TaskProfile, in SlotInput) (AdmittedSlot, Refusal) {
	w, r := parseDevWrapper(in)
	if r.Refused() {
		return AdmittedSlot{}, r
	}
	if bound.Mode != ModeDevAuthored || w.profileID != DevAuthoredProfileID || w.profileID != bound.ProfileID {
		return AdmittedSlot{}, errProfileUnsupported
	}
	if w.version != DevAuthoredFormatVersion || w.version != bound.FormatVersion {
		return AdmittedSlot{}, errVersionUnsupported
	}
	sp := slotSpecs[in.Slot]
	if w.kind != uint32(in.Slot) || len(w.payload) < sp.min {
		return AdmittedSlot{}, errInvalidInput
	}
	if len(w.payload) > sp.max {
		return AdmittedSlot{}, errPayloadTooLarge
	}
	return AdmittedSlot{Slot: in.Slot, Present: true, Profile: bound, OpaquePayload: bytes.Clone(w.payload)}, Refusal{}
}

func parseDevWrapper(in SlotInput) (parsedDev, Refusal) {
	if in.RawDev != nil && in.Transport == TransportBinary {
		return parseBinaryWrapper(in.RawDev)
	}
	if in.RawDev != nil && in.Transport == TransportProtoJSON {
		return parseProtoJSONWrapper(in.RawDev)
	}
	return parsedDev{}, errInvalidInput
}
