package taskencoding_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	standing "github.com/monkeylabx/threadline/services/core/internal/authorization"
	"github.com/monkeylabx/threadline/services/core/internal/taskencoding"
	"github.com/monkeylabx/threadline/services/internal/rpcmiddleware"
	"google.golang.org/protobuf/encoding/protowire"
)

type (
	memTasks      map[string]taskencoding.TaskProfile
	scenarioSuite struct {
		Defaults map[string]any
		Cases    []scenarioCase
	}
	scenarioCase struct {
		ID, When string
		Given    map[string]any
		Then     wireExpect
	}
)

var errDB = errors.New("db")

func (m memTasks) LookupTaskProfile(_ context.Context, _, id string) (taskencoding.TaskProfile, bool, error) {
	tp, ok := m[id]
	return tp, ok, map[bool]error{true: errDB}[id == "err"]
}

func (m memTasks) PinTaskProfile(_ context.Context, _, id string, tp taskencoding.TaskProfile) error {
	m[id] = tp
	return map[bool]error{true: errDB}[id == "err"]
}

func loadJSON[T any](t *testing.T, name string) T {
	raw, err := os.ReadFile(filepath.Join(fixtureDir, name))
	var out T
	if err != nil || json.Unmarshal(raw, &out) != nil {
		t.Fatalf("load %s failed", name)
	}
	return out
}

func encodeDevBinary(profile string, ver, kind uint32, payload []byte) []byte {
	b := protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), profile)
	b = protowire.AppendVarint(protowire.AppendTag(b, 2, protowire.VarintType), uint64(ver))
	b = protowire.AppendVarint(protowire.AppendTag(b, 3, protowire.VarintType), uint64(kind))
	return protowire.AppendBytes(protowire.AppendTag(b, 4, protowire.BytesType), payload)
}

var (
	nonCoreWhen      = map[string]bool{"RetryCommand": true, "ResolveInitialGoal": true}
	metadataOpByName = map[string]taskencoding.MetadataOp{
		"CancelRun": taskencoding.MetadataOpCancelRun, "LocalStop": taskencoding.MetadataOpLocalStop,
		"ReportCleanup": taskencoding.MetadataOpReportCleanup, "ReceiveControl.revoke": taskencoding.MetadataOpRevocationDelivery,
	}
)

func TestScenariosConformance(t *testing.T) {
	suite := loadJSON[scenarioSuite](t, "scenarios.json")
	if len(suite.Cases) != 125 {
		t.Fatalf("expected 125 scenarios, got %d", len(suite.Cases))
	}
	nonCore := 0
	for _, sc := range suite.Cases {
		ov := maps.Clone(suite.Defaults)
		maps.Copy(ov, sc.Given)
		if strings.HasPrefix(sc.When, "Client.") || nonCoreWhen[sc.When] || ov["server.negotiationImplemented"] == false {
			nonCore++
			if strings.HasPrefix(sc.ID, "retry-no-") || strings.HasSuffix(sc.ID, "-rebind") {
				dispatchCoreScenario(t, sc, ov)
			}
			continue
		}
		dispatchCoreScenario(t, sc, ov)
	}
	if nonCore != 32 {
		t.Fatalf("expected 32 non-Core scenarios, got %d", nonCore)
	}
}

func dispatchCoreScenario(t *testing.T, sc scenarioCase, ov map[string]any) {
	g, p, _, _ := buildScenarioEnv(ov)
	switch sc.When {
	case "NegotiateAuthoredProfile":
		runNegotiateScenario(t, sc, ov)
	case "CheckReceivedWrapperBound":
		tr := map[bool]taskencoding.Transport{true: taskencoding.TransportProtoJSON}[ov["field.transport"] == "protojson"]
		r := g.CheckReceivedWrapperBound(tr, int(ov["field.encodedBytes"].(float64)))
		assertWireExpect(t, sc.ID, !r.Refused(), r, sc.Then)
	case "UpdateTask":
		d, _ := g.RejectUnsupportedEdit(context.Background(), p)
		assertWireExpect(t, sc.ID, d.Allowed, d.Refusal, sc.Then)
	default:
		if op, ok := metadataOpByName[sc.When]; ok {
			d, _ := g.AdmitMetadataControl(context.Background(), p, op)
			assertRefusal(t, sc.ID, d.Allowed, d.Refusal, taskencoding.Refusal{})
			return
		}
		slots, _ := buildScenarioSlots(sc.When, ov)
		d, _ := g.AdmitAuthored(context.Background(), p, taskencoding.AdmitRequest{BindingHandle: map[bool]string{true: ov["binding.handle"].(string)}[ov["binding.present"] == true], TaskID: "task-1", Slots: slots})
		assertWireExpect(t, sc.ID, d.Allowed, d.Refusal, sc.Then)
		if !d.Allowed && d.Audit().SelectedProfileID != "" {
			t.Fatalf("%s: leaked profile in audit", sc.ID)
		}
	}
}

func runNegotiateScenario(t *testing.T, sc scenarioCase, ov map[string]any) {
	g, p, store, now := buildScenarioEnv(ov)
	var offers []taskencoding.Offer
	if n, ok := ov["offerProfileBytes"].(float64); ok {
		offers = []taskencoding.Offer{{ProfileID: strings.Repeat("a", int(n)), FormatVersion: 1}}
	} else if n, ok := ov["offerCount"].(float64); ok {
		for i := range int(n) {
			offers = append(offers, taskencoding.Offer{ProfileID: fmt.Sprintf("p-%d", i), FormatVersion: 1})
		}
	} else {
		for _, raw := range ov["offer"].([]any) {
			tp := taskProfileFromSpec(raw.(string), 1, taskencoding.ModeDevAuthored)
			offers = append(offers, taskencoding.Offer{ProfileID: tp.ProfileID, FormatVersion: tp.FormatVersion})
		}
	}
	var first taskencoding.Binding
	if ov["binding.alreadyLive"] == true {
		d0, _ := g.NegotiateAuthoredProfile(context.Background(), p, offers)
		first = d0.Binding
	}
	before := store.LiveCount(now)
	d, _ := g.NegotiateAuthoredProfile(context.Background(), p, offers)
	assertWireExpect(t, sc.ID, d.Allowed, d.Refusal, sc.Then)
	if (sc.Then.SameBinding && d.Binding != first) || (sc.Then.EvictedBindings != nil && store.LiveCount(now) != before) {
		t.Fatalf("%s: unexpected binding reuse/eviction state", sc.ID)
	}
}

func buildScenarioEnv(ov map[string]any) (*taskencoding.Gate, taskencoding.Principal, *taskencoding.MemoryBindingStore, time.Time) {
	now, _ := time.Parse(time.RFC3339, ov["clock.now"].(string))
	p := humanPrincipal(ov["principal.tenant"].(string), ov["principal.actor"].(string), ov["principal.device"].(string), ov["principal.session"].(string), ov["principal.sessionGeneration"].(string))
	if ov["principal.kind"] == "runtime" {
		p = runtimePrincipal(ov["principal.tenant"].(string), ov["principal.actor"].(string), ov["principal.device"].(string), "rt-1", "7")
	}
	p.Authenticated, p.Current, p.CurrentPermission = ov["principal.authenticated"] == true, ov["principal.current"] == true, ov["principal.currentPermission"] == true
	mode := modeByName[ov["policy.mode"]]
	if ov["policy.mode"] == taskencoding.DevAuthoredProfileID {
		mode = taskencoding.ModeDevAuthored
	}
	var allowed []taskencoding.TaskProfile
	for _, item := range ov["policy.encryptedProfiles"].([]any) {
		allowed = append(allowed, taskProfileFromSpec(item.(string), 1, taskencoding.ModeEncryptedOnly))
	}
	pol := taskencoding.OperatorPolicy{Available: ov["policy.available"] == true, Configured: ov["policy.configured"] == true, DevEnabled: ov["policy.devEnabled"] == true, DeploymentID: ov["policy.deployment"].(string), DeploymentClass: classByName[ov["policy.deploymentClass"]], PolicyGeneration: ov["policy.generation"].(string), Mode: mode, AllowedEncrypted: allowed}
	hName, seq := ov["binding.handle"].(string), 0
	store := taskencoding.NewMemoryBindingStore(map[bool]int{true: 8, false: 1}[ov["binding.storeCapacityAvailable"] != false], func() (string, error) {
		seq++
		return strings.TrimSuffix(fmt.Sprintf("%s-%d", hName, seq), "-1"), nil
	})
	if ov["binding.storeCapacityAvailable"] == false {
		_, _, _, _ = store.Acquire(context.Background(), now.Add(-time.Second), taskencoding.Binding{DeploymentID: pol.DeploymentID, DeploymentClass: pol.DeploymentClass, TenantID: "other", Actor: standing.ActorRef{Type: rpcmiddleware.ActorTypeHuman, ID: "u2"}, DeviceID: "d2", PrincipalKind: taskencoding.PrincipalHuman, HumanSession: taskencoding.HumanSessionRef{SessionID: "s2", SessionGeneration: "1"}, PolicyGeneration: pol.PolicyGeneration, ExpiresAt: now.Add(time.Minute)})
	} else if ov["binding.present"] == true && ov["binding.alreadyLive"] != true {
		exp, _ := time.Parse(time.RFC3339, ov["binding.expiresAt"].(string))
		prof := map[bool]taskencoding.TaskProfile{true: allowed[0], false: {Mode: taskencoding.ModeDevAuthored, ProfileID: taskencoding.DevAuthoredProfileID, FormatVersion: 1}}[pol.Mode == taskencoding.ModeEncryptedOnly]
		b := taskencoding.Binding{DeploymentID: ov["binding.deployment"].(string), DeploymentClass: pol.DeploymentClass, TenantID: ov["binding.tenant"].(string), Actor: standing.ActorRef{Type: rpcmiddleware.ActorTypeHuman, ID: ov["binding.actor"].(string)}, DeviceID: ov["binding.device"].(string), PrincipalKind: taskencoding.PrincipalHuman, HumanSession: taskencoding.HumanSessionRef{SessionID: ov["binding.session"].(string), SessionGeneration: ov["binding.sessionGeneration"].(string)}, PolicyGeneration: ov["binding.policyGeneration"].(string), Profile: prof, ExpiresAt: exp}
		if ov["binding.kind"] == "runtime" {
			b.Actor.Type, b.PrincipalKind, b.HumanSession, b.Runtime = rpcmiddleware.ActorTypeAgent, taskencoding.PrincipalRuntime, taskencoding.HumanSessionRef{}, taskencoding.RuntimeRef{RuntimeID: "rt-1", RuntimeGeneration: ov["binding.runtimeGeneration"].(string)}
		}
		_, _, _, _ = store.Acquire(context.Background(), now.Add(-time.Minute), b)
	}
	tasks := memTasks{"task-1": taskProfileFromSpec(ov["task.profile"].(string), uint32(ov["task.version"].(float64)), pol.Mode)}
	return taskencoding.NewGate(taskencoding.Dependencies{Clock: fixedClock{t: now}, Policy: fixedPol{pol: pol}, Bindings: store, Tasks: tasks}), p, store, now
}

func taskProfileFromSpec(spec string, defVer uint32, mode taskencoding.ProfileMode) taskencoding.TaskProfile {
	id, verStr, ok := strings.Cut(spec, "/")
	if v, err := strconv.ParseUint(verStr, 10, 32); ok && err == nil {
		defVer = uint32(v)
	}
	if id == taskencoding.DevAuthoredProfileID || mode == 0 {
		mode = map[bool]taskencoding.ProfileMode{true: taskencoding.ModeDevAuthored, false: taskencoding.ModeEncryptedOnly}[id == taskencoding.DevAuthoredProfileID]
	}
	return taskencoding.TaskProfile{Mode: mode, ProfileID: id, FormatVersion: defVer}
}

func buildScenarioSlots(when string, ov map[string]any) ([]taskencoding.SlotInput, []byte) {
	if when == "ReadTask" || when == "AdmitRun" {
		return nil, nil
	}
	if when == "DecideApproval" && ov["note.present"] == false {
		return []taskencoding.SlotInput{{Slot: taskencoding.SlotApprovalDecisionNote}}, nil
	}
	if ov["request.titleRepresentation"] != nil {
		return []taskencoding.SlotInput{slotForRep(taskencoding.SlotTaskTitle, ov["request.titleRepresentation"].(string)), slotForRep(taskencoding.SlotTaskGoal, ov["request.goalRepresentation"].(string))}, nil
	}
	payload, _ := hex.DecodeString(ov["field.payloadHex"].(string))
	if spec, ok := ov["field.payload"].(map[string]any); ok {
		u, _ := hex.DecodeString(spec["repeatHex"].(string))
		payload = bytes.Repeat(u, int(spec["count"].(float64)))
	}
	slot := taskencoding.Slot(uint8(ov["field.slot"].(float64)))
	if ov["field.representation"] == "encrypted" {
		cp, _ := ov["field.cryptoProfile"].(string)
		if cp == "" {
			cp = "synthetic-real-encrypted"
		}
		return []taskencoding.SlotInput{{Slot: slot, LegacyPresent: true, Encrypted: taskencoding.EncryptedWrapper{Ciphertext: []byte{1}, E2EEGroupID: "g1", CryptoProfile: cp, EnvelopeVersion: 1}}}, payload
	}
	if extra, ok := ov["field.extraMember"].(string); ok {
		raw := fmt.Sprintf(`{"profile_id":%q,"format_version":%d,"kind":%d,"opaque_payload":%q,%q:"1"}`, ov["field.profile"].(string), int(ov["field.version"].(float64)), int(ov["field.kind"].(float64)), base64.StdEncoding.EncodeToString(payload), extra)
		return []taskencoding.SlotInput{{Slot: slot, DevPresent: true, Transport: taskencoding.TransportProtoJSON, RawDev: []byte(raw)}}, payload
	}
	return []taskencoding.SlotInput{buildBinaryScenarioSlot(slot, payload, ov)}, payload
}
