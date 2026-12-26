import { fail } from "../authored-field-wire/errors.mjs";
import { CALLER_PURPOSE } from "./constants.mjs";
import { checkCurrentIdentity, checkTransportAndCore, deny, evalIssue, parseIsoNs } from "./policy-issue.mjs";
import { validateWireMessage } from "./validate.mjs";

function matchLinkage(reqLink, recLink) {
  const keys = ["target_runtime_id", "host_incarnation_id", "agentd_incarnation_id", "window_instance_id", "document_generation", "purpose"];
  for (const k of keys) if (reqLink[k] !== recLink[k]) return false;
  return [
    reqLink.target_runtime_generation === BigInt(recLink.target_runtime_generation),
    reqLink.session_epoch === BigInt(recLink.session_epoch),
    reqLink.binding_generation === BigInt(recLink.binding_generation),
  ].every(Boolean);
}

function checkRuntimeAuth(rt, guards) {
  if (!guards.has("transportAndCallerAuth")) return null;
  const ok = [rt.authenticated, rt.credentialKind === "runtime_identity", !rt.revoked].every(Boolean);
  return ok ? null : deny("UNAUTHENTICATED", null);
}

function checkRecordBinding(req, rec, rt, nowNs, guards) {
  if (!guards.has("principalAndLinkageScope")) return null;
  const lost = !rec || rec.lostOnRestart || rec.retired || parseIsoNs(rec.expiresAt) <= nowNs;
  if (lost) return deny("UNAUTHENTICATED", null, { foreignDisclosed: false, oldBindingMustFence: true, coreRunBarrierRetained: true });
  if (rec.storeTenantInconsistent) return deny("PERMISSION_DENIED", "TENANT_MISMATCH", { foreignDisclosed: false });
  const bound = [
    rt.tenant_id === rec.tenant_id, rt.runtime_id === req.runtime_id,
    BigInt(rt.runtime_generation) === req.runtime_generation, rt.device_id === req.device_id,
    rt.device_id === rec.device_id, rec.linkage.purpose === CALLER_PURPOSE, matchLinkage(req.linkage, rec.linkage),
  ].every(Boolean);
  return bound ? null : deny("PERMISSION_DENIED", "PERMISSION_DENIED", { foreignDisclosed: false });
}

function evalCheck(item, guards) {
  const state = item.state, nowNs = parseIsoNs(state.core.now);
  const wire = validateWireMessage({ type: "CheckLocalCallerReferenceRequest", transport: "protojson", payload: JSON.stringify(item.request), guards });
  const earlyFail = checkTransportAndCore(state, guards) ?? checkRuntimeAuth(state.runtimeAuth, guards) ?? checkRecordBinding(wire.parsed, state.storedRecord, state.runtimeAuth, nowNs, guards);
  if (earlyFail) return earlyFail;
  if (!checkCurrentIdentity(state.identity, nowNs, guards)) return deny("UNAUTHENTICATED", null, { oldBindingMustFence: true });
  const rec = state.storedRecord;
  return {
    status: "OK", code: null, authMode: rec?.authMode ?? 1, referenceVersion: String(rec?.referenceVersion ?? "1"),
    containsCredentials: false, containsRunMetadata: false, containsRoleBooleans: false, runLookups: 0, emissions: 0,
  };
}

export function evaluateScenario(item, guards) {
  if (item.rpc === "IssueLocalCallerReference") return evalIssue(item, guards);
  if (item.rpc === "CheckLocalCallerReference") return evalCheck(item, guards);
  fail("UNIMPLEMENTED", null, `unknown RPC ${item.rpc}`);
}
