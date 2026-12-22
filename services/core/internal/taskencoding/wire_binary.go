package taskencoding

import (
	"bytes"
	"unicode/utf8"

	"google.golang.org/protobuf/encoding/protowire"
)

type parsedDev struct {
	profileID     string
	version, kind uint32
	payload       []byte
	seen          [5]bool
}

func (p parsedDev) complete() bool {
	return p.seen[1] && p.seen[2] && p.seen[3] && p.seen[4]
}

func parseBinaryWrapper(raw []byte) (parsedDev, Refusal) {
	if r := checkWrapperBound(TransportBinary, len(raw)); r.Refused() {
		return parsedDev{}, r
	}
	var w parsedDev
	for rest := raw; len(rest) > 0; {
		n, ok := readBinaryField(rest, &w)
		if !ok {
			return parsedDev{}, errInvalidInput
		}
		rest = rest[n:]
	}
	if !w.complete() {
		return parsedDev{}, errInvalidInput
	}
	return w, Refusal{}
}

func readBinaryField(b []byte, w *parsedDev) (int, bool) {
	num, wt, tagLen := protowire.ConsumeTag(b)
	if tagLen < 0 || num < 1 || num > 4 {
		return 0, false
	}
	wantWT := [5]protowire.Type{0, protowire.BytesType, protowire.VarintType, protowire.VarintType, protowire.BytesType}[num]
	if wt != wantWT || w.seen[num] {
		return 0, false
	}
	w.seen[num] = true
	valLen, ok := assignBinaryValue(b[tagLen:], num, wt, w)
	return tagLen + valLen, ok
}

func assignBinaryValue(b []byte, num protowire.Number, wt protowire.Type, w *parsedDev) (int, bool) {
	if wt == protowire.VarintType {
		v, n := protowire.ConsumeVarint(b)
		if num == 2 {
			w.version = uint32(v)
		} else {
			w.kind = uint32(v)
		}
		return n, n > 0 && v <= 1<<32-1
	}
	raw, n := protowire.ConsumeBytes(b)
	if num == 1 {
		w.profileID = string(raw)
	} else if n > 0 {
		w.payload = bytes.Clone(raw)
	}
	return n, n > 0 && (num != 1 || utf8.Valid(raw))
}
