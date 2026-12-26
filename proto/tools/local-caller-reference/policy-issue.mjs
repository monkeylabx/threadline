import {
  AUTH_MODE_DEV, AUTH_MODE_PROD, MAX_ACTIVE_REFS, MAX_LAUNCH_RECEIPTS, MAX_TTL_NS, RPC_DEADLINE_MS,
} from "./constants.mjs";
import { encodeTimestamp } from "./validate-primitives.mjs";
import { validateWireMessage } from "./validate.mjs";

export const deny = (status, code, extra = {}) => ({ status, code, subjectId: "", referencesAdded: 0, runLookups: 0, emissions: 0, ...extra });

export function parseIsoNs(iso) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u.exec(iso);
  return (BigInt(Date.parse(`${m[1]}.000Z`)) / 1000n) * 1_000_000_000n + BigInt(m[2] ? Number(m[2].padEnd(9, "0")) : 0);
}

export function checkTransportAndCore(state, guards) {
  if (!guards.has("transportAndCallerAuth")) return null;
  const c = state.core;
  if (!c.tlsVerified || c.plaintextLoopback) return deny("UNAUTHENTICATED", null);
  if (state.callerKind === "renderer") return deny("PERMISSION_DENIED", "PERMISSION_DENIED", { foreignDisclosed: false });
  if (!c.storeAvailable || !c.timeBasisKnown || c.elapsedMs >= RPC_DEADLINE_MS) return deny("UNAVAILABLE", null, { cachedAllowUsed: false });
  return null;
}

function checkHostAuth(auth, guards) {
  if (!guards.has("transportAndCallerAuth")) return AUTH_MODE_PROD;
  const prodOk = [auth.sessionCredentialVerified, auth.deviceProofVerified].every(Boolean);
  if (auth.deployment === "production") return prodOk && !auth.devMapRequested ? AUTH_MODE_PROD : null;
  if (auth.mode === "dev_static_map") return [auth.devMapEnabled, auth.devSessionMapped].every(Boolean) ? AUTH_MODE_DEV : null;
  return auth.mode === "production" && prodOk ? AUTH_MODE_PROD : null;
}

export function checkCurrentIdentity(id, nowNs, guards) {
  if (!guards.has("principalAndLinkageScope")) return true;
  if (!id) return false;
  const active = [id.orgActive, id.memberActive, id.actorType === "ACTOR_TYPE_HUMAN", id.sessionActive, id.deviceAuthorized, !id.deviceRevoked].every(Boolean);
  return active && parseIsoNs(id.sessionExpiresAt) > nowNs;
}

function checkIssueScope(req, id, rt, guards) {
  if (!guards.has("principalAndLinkageScope")) return null;
  const pairs = [
    [req.expected_tenant_id, id.tenant_id], [req.expected_actor_id, id.actor_id],
    [req.expected_device_id, id.device_id], [req.expected_session_id, id.session_id],
  ];
  for (const [exp, actual] of pairs) if (exp !== "" && exp !== actual) return deny("PERMISSION_DENIED", "PERMISSION_DENIED", { foreignDisclosed: false });
  if (rt.storeTenantInconsistent) return deny("PERMISSION_DENIED", "TENANT_MISMATCH", { foreignDisclosed: false });
  const rtOk = [
    rt.authorized, !rt.revoked, rt.tenant_id === id.tenant_id, rt.actor_id === id.actor_id,
    rt.device_id === id.device_id, rt.runtime_id === req.linkage.target_runtime_id,
    BigInt(rt.runtime_generation) === req.linkage.target_runtime_generation,
  ].every(Boolean);
  return rtOk ? null : deny("PERMISSION_DENIED", "PERMISSION_DENIED", { foreignDisclosed: false });
}

function resolveIssueReceipt(wire, state, nowNs, guards) {
  const prior = state.receipts?.[wire.namespaceHex];
  if (prior) {
    if (guards.has("idempotencyAndReplay") && prior.projectionSha256 !== wire.projectionSha256) return deny("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT");
    if (guards.has("idempotencyAndReplay") && (prior.retired || parseIsoNs(prior.expiresAt) <= nowNs)) return deny("UNAUTHENTICATED", null, { recreated: false });
    return { status: "OK", code: null, receiptReplayed: true, sameReference: true, callerReference: prior.callerReference, expiresAt: prior.expiresAt, expiryExtended: !guards.has("idempotencyAndReplay"), referencesAdded: 0, runLookups: 0, emissions: 0 };
  }
  if (guards.has("capacityNoEviction") && (state.limits.activeReferences >= MAX_ACTIVE_REFS || state.limits.launchNamespaceReceipts >= MAX_LAUNCH_RECEIPTS)) {
    return deny("RESOURCE_EXHAUSTED", "RATE_LIMITED", { oldReferencesEvicted: false });
  }
  return null;
}

function clampIssueExpiry(req, id, nowNs) {
  let expNs = nowNs + MAX_TTL_NS;
  const sessExp = parseIsoNs(id.sessionExpiresAt);
  if (sessExp < expNs) expNs = sessExp;
  if (!req.requested_expires_at) return expNs;
  const reqExp = encodeTimestamp(req.requested_expires_at, "requested_expires_at").nanos;
  return reqExp <= nowNs ? null : (reqExp < expNs ? reqExp : expNs);
}

export function evalIssue(item, guards) {
  const state = item.state, nowNs = parseIsoNs(state.core.now);
  const wire = validateWireMessage({ type: "IssueLocalCallerReferenceRequest", transport: "protojson", payload: JSON.stringify(item.request), principal: state.identity, guards });
  const envFail = checkTransportAndCore(state, guards);
  if (envFail) return envFail;
  const authMode = checkHostAuth(state.hostAuth, guards);
  if (!authMode || !checkCurrentIdentity(state.identity, nowNs, guards)) return deny("UNAUTHENTICATED", null);
  const failOut = checkIssueScope(wire.parsed, state.identity, state.targetRuntime, guards) ?? resolveIssueReceipt(wire, state, nowNs, guards);
  if (failOut) return failOut;
  const expNs = clampIssueExpiry(wire.parsed, state.identity, nowNs);
  if (expNs === null) return deny("INVALID_ARGUMENT", null);
  return {
    status: "OK", code: null, authMode, receiptReplayed: false, sameReference: false, expiryExtended: false,
    referencesAdded: 1, effectiveTtlSeconds: Number((expNs - nowNs) / 1_000_000_000n),
    containsCredentials: false, containsRunMetadata: false, containsRoleBooleans: false, runLookups: 0, emissions: 0,
  };
}
