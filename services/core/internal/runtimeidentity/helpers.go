package runtimeidentity

import (
	"context"
	"errors"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	typev1 "github.com/monkeylabx/threadline/services/gen/threadline/type/v1"
)

func newErr(s Status, c typev1.ErrorCode, r Reason) *Error {
	return &Error{Status: s, Code: c, Reason: r}
}

func cond(fail bool, err error) error {
	if fail {
		return err
	}
	return nil
}

func firstErr(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func mapPortError(ctx context.Context, err error) error {
	if err == nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		return ctxErr
	}
	if typed, ok := errors.AsType[*Error](err); ok {
		return typed
	}
	return errUnavailable
}

func ValidIdentifier(v string) bool {
	return v != "" && len(v) <= MaxIdentifierBytes && utf8.ValidString(v) && strings.TrimSpace(v) == v && !strings.ContainsAny(v, "*?") && !strings.ContainsFunc(v, unicode.IsControl)
}

func validRequiredIDs(ids ...string) bool {
	return !slices.ContainsFunc(ids, func(id string) bool { return !ValidIdentifier(id) })
}

func validOptionalIDs(ids ...string) bool {
	return !slices.ContainsFunc(ids, func(id string) bool { return id != "" && !ValidIdentifier(id) })
}

func validBearerToken(v string) bool {
	base := strings.TrimRight(v, "=")
	return len(v) >= MinSecretBytes && len(v) <= MaxSecretBytes && base != "" &&
		!strings.ContainsFunc(base, func(r rune) bool {
			return !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || strings.ContainsRune("-._~+/", r))
		})
}

func checkDevProfile(ctx context.Context, src ProfileSource) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	profile, err := src.CurrentProfile(ctx)
	return firstErr(mapPortError(ctx, err), cond(!profile.AllowsDevRuntime(), errProfileDisabled))
}

func checkDevTransport(ctx context.Context, src ProfileSource, ev TransportEvidence) error {
	return firstErr(checkDevProfile(ctx, src), cond(!ev.TLSVerified || !ev.GatewayAuthenticated || !validBearerToken(ev.BearerToken), errInvalidTransport))
}
