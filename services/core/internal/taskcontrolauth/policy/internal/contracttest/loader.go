// Package contracttest decodes the frozen Task control authorization JSON
// fixtures into typed policy inputs without importing any JS reference oracle.
package contracttest

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"time"
)

const (
	WhenAuthorize    = "AuthorizeTaskControl"
	WhenProtectedUse = "AdmitAction.current-authority"
)

// Expected captures the declarative outcome fields from scenarios.json.
type Expected struct {
	Decision                 string `json:"decision"`
	Reason                   string `json:"reason"`
	Status                   string `json:"status"`
	Code                     string `json:"code"`
	CurrentViewOnly          bool   `json:"currentViewOnly"`
	OrdinaryRunReportAllowed bool   `json:"ordinaryRunReportAllowed"`
	ExecutionAllowed         bool   `json:"executionAllowed"`
	LocalStop                bool   `json:"localStop"`
	CoreConfirmedCancelled   bool   `json:"coreConfirmedCancelled"`
	GrantBytesReturned       int    `json:"grantBytesReturned"`
	NewBusinessWrites        int    `json:"newBusinessWrites"`
	NewGrants                int    `json:"newGrants"`
}

// Scenario holds one fixture row with its Given overlay merged on defaults.
type Scenario struct {
	ID     string         `json:"id"`
	When   string         `json:"when"`
	Action string         `json:"action"`
	Given  map[string]any `json:"given"`
	Then   Expected       `json:"then"`
	Merged map[string]any `json:"-"`
}

// CeilingRow mirrors one row of decisions.json roleCeilings.
type CeilingRow struct {
	ID               string   `json:"id"`
	Route            string   `json:"route"`
	TaskRole         string   `json:"taskRole"`
	Tier             string   `json:"currentOrganizationAndChannelTier"`
	DevSelfException bool     `json:"devSelfException"`
	AllowedActions   []string `json:"allowedActions"`
}

// Suite partitions scenarios.json and decisions.json into auditable sets.
type Suite struct {
	Authorize            []Scenario
	ProtectedUse         []Scenario
	RuntimeOnly          []Scenario
	Actions              []string
	RoleCeilings         []CeilingRow
	ExpectedCeilingCells int
}

type scenariosFile struct {
	Defaults map[string]any `json:"defaults"`
	Cases    []Scenario     `json:"cases"`
}

type decisionsFile struct {
	Actions              []struct{ Action string } `json:"actions"`
	ExpectedCeilingCells int                       `json:"expectedCeilingCells"`
	RoleCeilings         []CeilingRow              `json:"roleCeilings"`
}

// Load reads and partitions scenarios.json and decisions.json from dir.
func Load(dir string) (Suite, error) {
	var sf scenariosFile
	if err := readJSON(filepath.Join(dir, "scenarios.json"), &sf); err != nil {
		return Suite{}, err
	}
	var df decisionsFile
	if err := readJSON(filepath.Join(dir, "decisions.json"), &df); err != nil {
		return Suite{}, err
	}
	out := Suite{ExpectedCeilingCells: df.ExpectedCeilingCells, RoleCeilings: df.RoleCeilings}
	for _, a := range df.Actions {
		out.Actions = append(out.Actions, a.Action)
	}
	for _, sc := range sf.Cases {
		sc.Merged = make(map[string]any, len(sf.Defaults)+len(sc.Given))
		maps.Copy(sc.Merged, sf.Defaults)
		maps.Copy(sc.Merged, sc.Given)
		appendScenario(&out, sc)
	}
	return out, nil
}

func appendScenario(s *Suite, sc Scenario) {
	switch sc.When {
	case WhenAuthorize:
		s.Authorize = append(s.Authorize, sc)
	case WhenProtectedUse:
		s.ProtectedUse = append(s.ProtectedUse, sc)
	default:
		s.RuntimeOnly = append(s.RuntimeOnly, sc)
	}
}

func readJSON(path string, dst any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read %s: %w", path, err)
	}
	if err := json.Unmarshal(data, dst); err != nil {
		return fmt.Errorf("decode %s: %w", path, err)
	}
	return nil
}

func (s Scenario) Str(key string) string {
	v, _ := s.Merged[key].(string)
	return v
}

func (s Scenario) Bool(key string) bool {
	v, _ := s.Merged[key].(bool)
	return v
}

func (s Scenario) Has(key string) bool {
	_, ok := s.Merged[key]
	return ok
}

func (s Scenario) Int(key string) int {
	v, _ := s.Merged[key].(float64)
	return int(v)
}

func (s Scenario) StrSlice(key string) []string {
	raw, ok := s.Merged[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if str, ok := item.(string); ok {
			out = append(out, str)
		}
	}
	return out
}

func (s Scenario) Time(key string, fallback time.Time) time.Time {
	t, err := time.Parse(time.RFC3339, s.Str(key))
	if err != nil {
		return fallback
	}
	return t
}
