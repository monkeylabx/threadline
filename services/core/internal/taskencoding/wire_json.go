package taskencoding

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"
)

var (
	nullLit           = []byte("null")
	canonicalFieldIdx = map[string]int{"profile_id": 1, "profileId": 1, "format_version": 2, "formatVersion": 2, "kind": 3, "opaque_payload": 4, "opaquePayload": 4}
	outerAuthoredKeys = map[string]string{
		"title": "title", "dev_title": "dev_title", "devTitle": "dev_title", "goal": "goal", "dev_goal": "dev_goal", "devGoal": "dev_goal",
		"justification": "justification", "dev_justification": "dev_justification", "devJustification": "dev_justification",
		"decision_note": "decision_note", "decisionNote": "decision_note", "dev_decision_note": "dev_decision_note", "devDecisionNote": "dev_decision_note",
	}
	kindByName = map[string]uint32{
		"DEV_AUTHORED_FIELD_KIND_UNSPECIFIED": 0, "DEV_AUTHORED_FIELD_KIND_TASK_TITLE": 1, "DEV_AUTHORED_FIELD_KIND_TASK_GOAL": 2,
		"DEV_AUTHORED_FIELD_KIND_APPROVAL_JUSTIFICATION": 3, "DEV_AUTHORED_FIELD_KIND_APPROVAL_DECISION_NOTE": 4,
	}
)

func parseProtoJSONWrapper(raw []byte) (parsedDev, Refusal) {
	if r := checkWrapperBound(TransportProtoJSON, len(raw)); r.Refused() {
		return parsedDev{}, r
	}
	var w parsedDev
	ok := utf8.Valid(raw) && scanJSONObject(raw, func(key string, val []byte) bool {
		return applyJSONMember(&w, key, val)
	})
	if !ok || !w.complete() {
		return parsedDev{}, errInvalidInput
	}
	return w, Refusal{}
}

func validateOuterAuthoredJSON(raw []byte) Refusal {
	seen := map[string]bool{}
	if !utf8.Valid(raw) || !scanJSONObject(raw, func(k string, v []byte) bool {
		if canon, ok := outerAuthoredKeys[k]; ok {
			if bytes.Equal(v, nullLit) {
				return false
			}
			k = canon
		}
		ok := !seen[k]
		seen[k] = true
		return ok
	}) {
		return errInvalidInput
	}
	return Refusal{}
}

func scanJSONObject(raw []byte, visit func(string, []byte) bool) bool {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if tok, _ := dec.Token(); tok != json.Delim('{') {
		return false
	}
	for dec.More() {
		keyTok, err := dec.Token()
		key, ok := keyTok.(string)
		var val json.RawMessage
		if err != nil || !ok || dec.Decode(&val) != nil || !visit(key, bytes.TrimSpace(val)) {
			return false
		}
	}
	endTok, _ := dec.Token()
	_, err := dec.Token()
	return endTok == json.Delim('}') && err == io.EOF
}

func applyJSONMember(w *parsedDev, key string, val []byte) bool {
	idx := canonicalFieldIdx[key]
	if idx == 0 || len(val) == 0 || bytes.Equal(val, nullLit) || w.seen[idx] {
		return false
	}
	w.seen[idx] = true
	return decodeJSONValue(w, idx, val)
}

func decodeJSONValue(w *parsedDev, idx int, val []byte) bool {
	var s string
	isStr := val[0] == '"' && json.Unmarshal(val, &s) == nil
	switch idx {
	case 1:
		w.profileID = s
		return isStr
	case 2:
		v, err := strconv.ParseUint(string(val), 10, 32)
		w.version = uint32(v)
		return err == nil
	case 3:
		if isStr {
			v, ok := kindByName[s]
			w.kind = v
			return ok
		}
		v, err := strconv.ParseUint(string(val), 10, 32)
		w.kind = uint32(v)
		return err == nil
	default:
		out, ok := decodeStrictBase64(s)
		w.payload = out
		return isStr && ok
	}
}

func decodeStrictBase64(s string) ([]byte, bool) {
	u := strings.TrimRight(s, "=")
	pad := len(s) - len(u)
	if pad > 2 || (pad > 0 && len(s)%4 != 0) || len(u)%4 == 1 || strings.ContainsAny(u, "\r\n") {
		return nil, false
	}
	enc := base64.RawStdEncoding.Strict()
	if strings.ContainsAny(u, "-_") {
		enc = base64.RawURLEncoding.Strict()
	}
	out, err := enc.DecodeString(u)
	return out, err == nil
}
