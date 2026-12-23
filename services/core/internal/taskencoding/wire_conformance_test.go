package taskencoding_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/monkeylabx/threadline/services/core/internal/taskencoding"
	"google.golang.org/protobuf/encoding/protowire"
)

type (
	wireExpect struct {
		Status, Code, PayloadHex, CanonicalBase64 string
		SameBinding                               bool
		EvictedBindings                           *int
	}
	wrapperSpec struct {
		ProfileID                  string
		FormatVersion, Kind, Count int
	}
	wireCase struct {
		ID, Hex, JSON, TitleRep, GoalRep            string
		Slot, RawBytes, TotalBytes                  int
		BoundOnly, Outer, LegacyPresent, DevPresent bool
		Ctx                                         map[string]any
		Peer                                        map[string]bool
		BuildWrapper                                *wrapperSpec
		Expect                                      wireExpect
	}
	wireSuite     struct{ BinaryCases, JSONCases, PairingCases, RollingCases []wireCase }
	encodingSuite struct {
		ProfileID             string
		AuthoredFormatVersion uint32
		Vectors               []struct {
			ID, PayloadHex, PayloadBase64 string
			Slot                          int
			Present                       bool
		}
	}
)

func buildBinaryScenarioSlot(slot taskencoding.Slot, payload []byte, ov map[string]any) taskencoding.SlotInput {
	var raw []byte
	for i := range 2 {
		if (i == 0 && ov["field.memberPresence.profile_id"] == true) || (i == 1 && ov["field.duplicateMember"] != nil) {
			raw = protowire.AppendString(protowire.AppendTag(raw, 1, protowire.BytesType), ov["field.profile"].(string))
		}
	}
	if ov["field.memberPresence.format_version"] == true {
		raw = protowire.AppendVarint(protowire.AppendTag(raw, 2, protowire.VarintType), uint64(ov["field.version"].(float64)))
	}
	if ov["field.memberPresence.kind"] == true {
		raw = protowire.AppendVarint(protowire.AppendTag(raw, 3, protowire.VarintType), uint64(ov["field.kind"].(float64)))
	}
	if ov["field.memberPresence.opaque_payload"] == true {
		raw = protowire.AppendBytes(protowire.AppendTag(raw, 4, protowire.BytesType), payload)
	}
	return taskencoding.SlotInput{Slot: slot, DevPresent: ov["field.present"] == true, LegacyPresent: ov["field.legacyPresent"] == true, RawDev: raw}
}

func slotForRep(slot taskencoding.Slot, rep string) taskencoding.SlotInput {
	if rep == "encrypted" {
		return taskencoding.SlotInput{Slot: slot, LegacyPresent: true, Encrypted: taskencoding.EncryptedWrapper{Ciphertext: []byte{1}, E2EEGroupID: "g1", CryptoProfile: "synthetic-real-encrypted", EnvelopeVersion: 1}}
	}
	return taskencoding.SlotInput{Slot: slot, DevPresent: true, RawDev: encodeDevBinary(taskencoding.DevAuthoredProfileID, 1, uint32(slot), []byte("ok"))}
}

func assertWireExpect(t *testing.T, id string, allowed bool, r taskencoding.Refusal, exp wireExpect) {
	want := taskencoding.Refusal{Status: taskencoding.Status(exp.Status), Code: taskencoding.Code(exp.Code)}
	if exp.Status == "OK" || exp.Status == "" {
		want = taskencoding.Refusal{}
	}
	assertRefusal(t, id, allowed, r, want)
}

func TestWireAndEncodingVectorsConformance(t *testing.T) {
	wire, enc := loadJSON[wireSuite](t, "wire-vectors.json"), loadJSON[encodingSuite](t, "encoding-vectors.json")
	if len(wire.BinaryCases) != 41 || len(wire.JSONCases) != 25 || len(wire.PairingCases) != 4 || len(wire.RollingCases) != 3 || len(enc.Vectors) != 10 {
		t.Fatalf("unexpected fixture vector counts")
	}
	for _, tc := range wire.BinaryCases {
		runOneWireCase(t, tc, false)
	}
	for _, tc := range wire.JSONCases {
		runOneWireCase(t, tc, true)
	}
	runPairingAndRollingCases(t, wire)
	runEncodingVectors(t, enc)
}

func runPairingAndRollingCases(t *testing.T, wire wireSuite) {
	for _, pc := range wire.PairingCases {
		g, p, h := newWireGate(nil)
		slots := []taskencoding.SlotInput{{Slot: taskencoding.SlotTaskGoal, DevPresent: pc.DevPresent, LegacyPresent: pc.LegacyPresent, RawDev: encodeDevBinary(taskencoding.DevAuthoredProfileID, 1, 2, []byte("go"))}}
		if pc.TitleRep != "" {
			slots = []taskencoding.SlotInput{slotForRep(taskencoding.SlotTaskTitle, pc.TitleRep), slotForRep(taskencoding.SlotTaskGoal, pc.GoalRep)}
		}
		d, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: h, Slots: slots})
		assertWireExpect(t, pc.ID, d.Allowed, d.Refusal, pc.Expect)
	}
	for _, rc := range wire.RollingCases {
		if !rc.Peer["negotiationImplemented"] {
			continue
		}
		g, p, h := newWireGate(nil)
		d, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: map[bool]string{true: h}[rc.Peer["bindingPresent"]]})
		assertWireExpect(t, rc.ID, d.Allowed, d.Refusal, rc.Expect)
	}
}

func newWireGate(ctxMap map[string]any) (*taskencoding.Gate, taskencoding.Principal, string) {
	pol := devPolicy()
	pol.DevEnabled = ctxMap["devEnabled"] != false
	if ctxMap["policyMode"] == "encrypted-only" {
		pol.Mode = taskencoding.ModeEncryptedOnly
	}
	if ctxMap["deploymentClass"] == "production" {
		pol.DeploymentClass = taskencoding.ClassProduction
	}
	p, store := humanPrincipal("t1", "u1", "d1", "s1", "7"), taskencoding.NewMemoryBindingStore(4, nil)
	b, _, _, _ := store.Acquire(context.Background(), tNow.Add(-time.Second), taskencoding.Binding{DeploymentID: "dev-1", DeploymentClass: taskencoding.ClassDedicatedDev, TenantID: "t1", Actor: p.Actor, DeviceID: "d1", PrincipalKind: taskencoding.PrincipalHuman, HumanSession: p.HumanSession, PolicyGeneration: "7", Profile: taskencoding.TaskProfile{Mode: taskencoding.ModeDevAuthored, ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}, ExpiresAt: tNow.Add(time.Minute)})
	return newTestGate(tNow, pol, store), p, b.Handle
}

func buildWireRaw(tc wireCase, isJSON bool) (taskencoding.Transport, []byte) {
	if isJSON {
		if tc.JSON != "" {
			return taskencoding.TransportProtoJSON, []byte(tc.JSON)
		}
		pre := `{"profile_id":"tl-slice-a-dev-authored","format_version":1,"kind":2,"opaque_payload":"Z28="`
		return taskencoding.TransportProtoJSON, []byte(pre + strings.Repeat(" ", tc.TotalBytes-len(pre)-1) + "}")
	}
	if tc.Hex != "" {
		raw, _ := hex.DecodeString(tc.Hex)
		return taskencoding.TransportBinary, raw
	}
	if w := tc.BuildWrapper; w != nil {
		return taskencoding.TransportBinary, encodeDevBinary(w.ProfileID, uint32(w.FormatVersion), uint32(w.Kind), bytes.Repeat([]byte{'a'}, w.Count))
	}
	return taskencoding.TransportBinary, make([]byte, tc.RawBytes)
}

func runOneWireCase(t *testing.T, tc wireCase, isJSON bool) {
	g, p, h := newWireGate(tc.Ctx)
	tr, raw := buildWireRaw(tc, isJSON)
	if tc.BoundOnly || tc.Outer {
		r := g.ValidateOuterAuthoredJSON(raw)
		if tc.BoundOnly {
			r = g.CheckReceivedWrapperBound(tr, len(raw))
		}
		assertWireExpect(t, tc.ID, !r.Refused(), r, tc.Expect)
		return
	}
	d, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: h, Slots: []taskencoding.SlotInput{{Slot: taskencoding.Slot(tc.Slot), DevPresent: true, Transport: tr, RawDev: raw}}})
	assertWireExpect(t, tc.ID, d.Allowed, d.Refusal, tc.Expect)
	if d.Allowed && ((tc.Expect.PayloadHex != "" && hex.EncodeToString(d.Slots[0].OpaquePayload) != tc.Expect.PayloadHex) || (tc.Expect.CanonicalBase64 != "" && base64.StdEncoding.EncodeToString(d.Slots[0].OpaquePayload) != tc.Expect.CanonicalBase64)) {
		t.Fatalf("%s: payload/base64 mismatch", tc.ID)
	}
}

func runEncodingVectors(t *testing.T, enc encodingSuite) {
	g, p, h := newWireGate(nil)
	for _, v := range enc.Vectors {
		want, _ := hex.DecodeString(v.PayloadHex)
		for _, in := range []taskencoding.SlotInput{
			{Slot: taskencoding.Slot(v.Slot), DevPresent: v.Present, RawDev: encodeDevBinary(enc.ProfileID, enc.AuthoredFormatVersion, uint32(v.Slot), want)},
			{Slot: taskencoding.Slot(v.Slot), DevPresent: v.Present, Transport: taskencoding.TransportProtoJSON, RawDev: []byte(fmt.Sprintf(`{"profile_id":%q,"format_version":%d,"kind":%d,"opaque_payload":%q}`, enc.ProfileID, enc.AuthoredFormatVersion, v.Slot, v.PayloadBase64))},
		} {
			d, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: h, Slots: []taskencoding.SlotInput{in}})
			if !d.Allowed || d.Slots[0].Present != v.Present || (v.Present && !bytes.Equal(d.Slots[0].OpaquePayload, want)) {
				t.Fatalf("%s: opaque vector mismatch", v.ID)
			}
		}
	}
}

func TestTaskPinningEncryptedSlotsAndZeroContent(t *testing.T) {
	tasks, p := memTasks{}, humanPrincipal("t1", "u1", "d1", "s1", "7")
	g := taskencoding.NewGate(taskencoding.Dependencies{Clock: fixedClock{t: tNow}, Policy: fixedPol{pol: devPolicy()}, Bindings: taskencoding.NewMemoryBindingStore(4, nil), Tasks: tasks})
	neg, _ := g.NegotiateAuthoredProfile(context.Background(), p, []taskencoding.Offer{{ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}})
	title := taskencoding.SlotInput{Slot: taskencoding.SlotTaskTitle, DevPresent: true, RawDev: encodeDevBinary(taskencoding.DevAuthoredProfileID, 1, 1, []byte("T"))}
	slots := []taskencoding.SlotInput{title, {Slot: taskencoding.SlotTaskGoal, DevPresent: true, RawDev: encodeDevBinary(taskencoding.DevAuthoredProfileID, 1, 2, []byte("G"))}}
	adm, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: neg.Binding.Handle, PinTaskID: "t-pin", Slots: slots})
	if !adm.Allowed || tasks["t-pin"] != adm.Profile || adm.Audit().SelectedProfileID != taskencoding.DevAuthoredProfileID {
		t.Fatalf("expected pinned task profile, got %+v", adm)
	}
	dup, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: neg.Binding.Handle, Slots: []taskencoding.SlotInput{title, title}})
	assertRefusal(t, "dup-slot", dup.Allowed, dup.Refusal, taskencoding.Refusal{Status: taskencoding.StatusInvalidArgument})
	rOut := g.ValidateOuterAuthoredJSON([]byte(`{"dev_decision_note":{},"devDecisionNote":{}}`))
	assertRefusal(t, "outer-alias", !rOut.Refused(), rOut, taskencoding.Refusal{Status: taskencoding.StatusInvalidArgument})
	failPin, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: neg.Binding.Handle, PinTaskID: "err", Slots: slots})
	assertRefusal(t, "pin-err", failPin.Allowed, failPin.Refusal, taskencoding.Refusal{Status: taskencoding.StatusUnavailable})
	failLook, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: neg.Binding.Handle, TaskID: "err", Slots: slots})
	assertRefusal(t, "look-err", failLook.Allowed, failLook.Refusal, taskencoding.Refusal{Status: taskencoding.StatusUnavailable})

	encProf := taskencoding.TaskProfile{Mode: taskencoding.ModeEncryptedOnly, ProfileID: "tl-mls-1", FormatVersion: 1}
	eg := newTestGate(tNow, taskencoding.OperatorPolicy{Available: true, Configured: true, DeploymentID: "prod-1", DeploymentClass: taskencoding.ClassProduction, PolicyGeneration: "p1", Mode: taskencoding.ModeEncryptedOnly, AllowedEncrypted: []taskencoding.TaskProfile{encProf}}, taskencoding.NewMemoryBindingStore(4, nil))
	eneg, _ := eg.NegotiateAuthoredProfile(context.Background(), p, []taskencoding.Offer{{ProfileID: "tl-mls-1", FormatVersion: 1}})
	for _, tc := range []struct {
		ver uint32
		grp string
		ref taskencoding.Refusal
	}{{1, "g1", taskencoding.Refusal{}}, {2, "g1", taskencoding.Refusal{Status: taskencoding.StatusFailedPrecondition, Code: taskencoding.CodeEnvelopeVersionUnsupported}}, {1, "", taskencoding.Refusal{Status: taskencoding.StatusInvalidArgument}}} {
		d, _ := eg.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: eneg.Binding.Handle, Slots: []taskencoding.SlotInput{{Slot: taskencoding.SlotApprovalJustification, LegacyPresent: true, Encrypted: taskencoding.EncryptedWrapper{Ciphertext: []byte{9}, E2EEGroupID: tc.grp, CryptoProfile: "tl-mls-1", EnvelopeVersion: tc.ver}}}})
		assertRefusal(t, "enc", d.Allowed, d.Refusal, tc.ref)
	}
	secret := "SECRET-C3-PAYLOAD-8842"
	b64, sum := base64.StdEncoding.EncodeToString([]byte(secret)), sha256.Sum256([]byte(secret))
	d4, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: secret, Slots: []taskencoding.SlotInput{{Slot: taskencoding.SlotTaskTitle, DevPresent: true, Transport: taskencoding.TransportProtoJSON, RawDev: []byte(fmt.Sprintf(`{"profile_id":%q,"format_version":2,"kind":1,"opaque_payload":%q,%q:"1"}`, secret, b64, secret))}}})
	rendered := fmt.Sprintf("%s | %+v | %+v", d4.Refusal.Error(), d4.Refusal, d4.Audit())
	for _, tok := range []string{secret, b64, hex.EncodeToString([]byte(secret)), hex.EncodeToString(sum[:8])} {
		if strings.Contains(rendered, tok) {
			t.Fatalf("leaked authored payload token %q in %q", tok, rendered)
		}
	}
}
