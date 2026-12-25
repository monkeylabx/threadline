import { timingSafeEqual } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { MAX_RECON_TTL_NS } from "./constants.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

const isExpired = (nowIso, expIso) => BigInt(Date.parse(nowIso)) >= BigInt(Date.parse(expIso));

export function enforceRules(rules) { for (const [ok, st, code, msg] of rules) if (!ok) fail(st, code, msg); }

export function verifyRuntimePrincipal(p, assertIds, guards) {
  if (!guards.has("principalAndAudienceAuth")) return;
  const authed = Boolean(p) && [p.authenticated === true, p.tlsVerified === true, p.profileEnabled === true, p.runtimeEvidencePresent === true, p.audience === "runtime"].every(Boolean);
  const match = authed && [assertIds.runtimeId === p.runtimeId, assertIds.deviceId === p.deviceId, BigInt(assertIds.runtimeGeneration) === BigInt(p.runtimeGeneration)].every(Boolean);
  enforceRules([
    [authed, "UNAUTHENTICATED", null, "invalid or missing Runtime auth"],
    [p?.deviceRevoked !== true && p?.runtimeRevoked !== true, "PERMISSION_DENIED", "DEVICE_REVOKED", "Device or Runtime revoked"],
    [p?.enrolled === true, "PERMISSION_DENIED", "DEVICE_NOT_ENROLLED", "Runtime not enrolled"],
    [p?.permissionCurrent === true && match, "PERMISSION_DENIED", "PERMISSION_DENIED", "permission withdrawn or recipient mismatch"],
  ]);
}

export function checkRunVisible(run, principal, guards) {
  if (guards.has("principalAndAudienceAuth") && (!run || run.tenantId !== principal?.tenantId)) fail("NOT_FOUND", null, "Run not found");
}

export function checkReceiptSlot(frame, state, guards) {
  if (guards.has("cleanupAndReceiptPolicy") && state.namespaceRetired === true) fail("FAILED_PRECONDITION", "RETENTION_EXPIRED", "receipt namespace retired");
  const prior = state.receipts?.[frame.namespaceHex];
  if (!prior) return null;
  if (guards.has("cleanupAndReceiptPolicy")) enforceRules([[prior.projectionSha256 === frame.projectionSha256, "ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "payload differs"], [state.commitState !== "unconfirmed", "UNAVAILABLE", "NOT_DURABLE", "commit unconfirmed"]]);
  return prior;
}

export function evaluateReadRunAuthority(item, guards) {
  const { parsed: req } = validateWireFrame({ type: "ReadRunAuthorityRequest", transport: item.transport, payload: item.payload, guards });
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: req.runtime_id, deviceId: req.device_id, runtimeGeneration: req.runtime_generation }, guards);
  const run = item.state.run, auth = item.state.authority;
  checkRunVisible(run, item.ctx.principal, guards);
  if (guards.has("admissionAndOncePolicy") && ![auth.available === true, auth.linearizable === true, BigInt(run.controlRevision) >= req.minimum_control_revision].every(Boolean)) fail("UNAVAILABLE", null, "linearizable Core authority unavailable");
  return { status: "OK", discloseRun: true, controlRevision: String(run.controlRevision), explanatoryOnly: true, newEffects: 0 };
}

function checkAdmitRunRules(req, state, guards) {
  const run = state.run, disp = state.dispatch, auth = state.authority;
  if (guards.has("admissionAndOncePolicy")) {
    const pinned = [disp.id === req.dispatch_id, !isExpired(state.now, disp.expiresAt), BigInt(run.ownerGeneration) === req.expected_owner_generation, BigInt(run.fence) === req.expected_run_fence, BigInt(run.controlRevision) === req.expected_control_revision, run.manifestId === req.expected_context_manifest_id, BigInt(run.manifestVersion) === req.expected_context_manifest_version, auth.routeId === req.expected_route_id, BigInt(auth.routeRevision) === req.expected_route_revision].every(Boolean);
    const admissible = [run.safetyBarrierActive !== true, !run.cancellationIntentId, run.state === "QUEUED", pinned].every(Boolean);
    enforceRules([
      [!(run.everAdmitted === true && run.workerIncarnationId !== req.worker_incarnation_id), "FAILED_PRECONDITION", "RUN_INPUT_OUTCOME_UNCERTAIN", "replacement incarnation cannot reuse admission"],
      [auth.available === true && auth.routeAvailable === true, "UNAVAILABLE", null, "Core facts or route unavailable"],
      [admissible, "FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "Run not admissible or revision/expiry mismatch"],
    ]);
  }
  const ttlSec = state.reconciliationTtlSeconds ?? 1800, ttlOk = [ttlSec > 0, BigInt(ttlSec) * 1_000_000_000n <= MAX_RECON_TTL_NS].every(Boolean);
  enforceRules([[!guards.has("cleanupAndReceiptPolicy") || state.commitState !== "unconfirmed", "UNAVAILABLE", "NOT_DURABLE", "commit unconfirmed"], [!guards.has("snapshotAndAssignmentBounds") || ttlOk, "INVALID_ARGUMENT", null, "TTL > 30m"]]);
  return ttlSec;
}

export function evaluateAdmitRun(item, guards) {
  const frame = validateWireFrame({ type: "AdmitRunRequest", transport: item.transport, payload: item.payload, principal: item.ctx.principal, guards });
  const req = frame.parsed;
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: req.runtime_id, deviceId: req.device_id, runtimeGeneration: req.runtime_generation }, guards);
  checkRunVisible(item.state.run, item.ctx.principal, guards);
  const prior = checkReceiptSlot(frame, item.state, guards);
  if (prior) return { status: "OK", receiptReplayed: true, everAdmitted: true, admissionId: prior.admissionId, newEffects: 0 };
  return { status: "OK", receiptReplayed: false, everAdmitted: true, reconciliationTtlSeconds: checkAdmitRunRules(req, item.state, guards), newEffects: 1 };
}

function checkActionRules(req, state) {
  const run = state.run, auth = state.authority, act = state.action, now = state.now, stored = Buffer.from(act.storedCommitmentHex, "hex");
  const commitOk = stored.length === req.action_binding.commitment.length && timingSafeEqual(stored, req.action_binding.commitment);
  const appOk = [act.approvalState === 2, act.consumed !== true, BigInt(act.decisionRevision) === req.decision_revision, !isExpired(now, act.expiresAt)].every(Boolean);
  const liveRun = [run.state === "RUNNING", !run.cancellationIntentId, run.safetyBarrierActive !== true].every(Boolean);
  enforceRules([
    [auth.available === true && auth.linearizable === true, "UNAVAILABLE", null, "Core unavailable"],
    [BigInt(run.ownerGeneration) === req.owner_proof.owner_generation, "FAILED_PRECONDITION", "NOT_EXECUTION_OWNER", "owner mismatch"],
    [run.leaseCurrent === true && run.executionLeaseId === req.owner_proof.execution_lease_id, "FAILED_PRECONDITION", "LEASE_LOST", "lease lost"],
    [BigInt(run.fence) === req.owner_proof.run_fence, "FAILED_PRECONDITION", "FENCING_TOKEN_STALE", "stale fence"],
    [auth.permission === true && auth.approverCurrent === true, "PERMISSION_DENIED", "PERMISSION_DENIED", "permission withdrawn"],
    [auth.grantState !== "REVOKED", "PERMISSION_DENIED", "GRANT_REVOKED", "Grant revoked"],
    [auth.grantState !== "EXPIRED" && !isExpired(now, auth.grantExpiresAt), "PERMISSION_DENIED", "GRANT_EXPIRED", "Grant expired"],
    [auth.scopeFits === true, "PERMISSION_DENIED", "GRANT_OUT_OF_SCOPE", "scope exceeds Grant"],
    [act.keyPresent === true && act.localClaim !== "uncertain", "FAILED_PRECONDITION", "RUN_INPUT_OUTCOME_UNCERTAIN", "uncertain action"],
    [liveRun, "FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "Run not live"],
    [act.approvalState !== 1, "FAILED_PRECONDITION", "APPROVAL_REQUIRED", "Approval pending"],
    [act.approvalState !== 3, "FAILED_PRECONDITION", "APPROVAL_DENIED", "Approval denied"],
    [appOk, "FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "Approval expired/consumed/changed"],
    [commitOk, "ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "commitment mismatch"],
    [auth.budgetAvailable === true, "RESOURCE_EXHAUSTED", null, "budget exhausted"],
  ]);
}

export function evaluateAdmitAction(item, guards) {
  const frame = validateWireFrame({ type: "AdmitActionRequest", transport: item.transport, payload: item.payload, principal: item.ctx.principal, guards });
  const req = frame.parsed, p = req.owner_proof;
  verifyRuntimePrincipal(item.ctx.principal, { runtimeId: p.runtime_id, deviceId: p.device_id, runtimeGeneration: p.runtime_generation }, guards);
  checkRunVisible(item.state.run, item.ctx.principal, guards);
  const prior = checkReceiptSlot(frame, item.state, guards);
  if (prior) return { status: "OK", disposition: "ACTION_ADMISSION_DISPOSITION_ALREADY_CONSUMED", receiptReplayed: true, newConsumptions: 0, newEffects: 0 };
  if (guards.has("admissionAndOncePolicy")) checkActionRules(req, item.state);
  if (guards.has("cleanupAndReceiptPolicy") && item.state.commitState === "unconfirmed") fail("UNAVAILABLE", "NOT_DURABLE", "commit unconfirmed");
  return { status: "OK", disposition: "ACTION_ADMISSION_DISPOSITION_ADMITTED_ONCE", receiptReplayed: false, newConsumptions: 1, newEffects: 1 };
}
