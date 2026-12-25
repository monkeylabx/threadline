import { fail } from "../authored-field-wire/errors.mjs";
import { MAX_RECON_TTL_NS } from "./constants.mjs";
import { checkReceiptSlot, checkRunVisible, enforceRules, evaluateAdmitAction, evaluateAdmitRun, evaluateReadRunAuthority } from "./policy-admission.mjs";
import { validateWireFrame } from "./validate-messages.mjs";

const parseIsoNs = (iso) => BigInt(Date.parse(iso)) * 1_000_000n;

export function verifyCleanupPrincipal(p, req, nowIso, guards) {
  if (!guards.has("principalAndAudienceAuth")) return;
  const authed = Boolean(p) && [p.authenticated === true, p.tlsVerified === true, p.profileEnabled === true, p.audience === "cleanup", p.credentialCurrent === true].every(Boolean);
  if (!authed) fail("UNAUTHENTICATED", null, "restricted cleanup credential required");
  const ttlNs = parseIsoNs(p.assignmentExpiresAt) - parseIsoNs(p.assignmentIssuedAt);
  const validAssign = [ttlNs > 0n, ttlNs <= MAX_RECON_TTL_NS, parseIsoNs(nowIso) < parseIsoNs(p.assignmentExpiresAt), BigInt(p.assignmentRevision) === req.reconciliation_assignment_revision, p.reconciliationAssignmentId === req.reconciliation_assignment_id].every(Boolean);
  if (!validAssign) fail("UNAUTHENTICATED", null, "reconciliation assignment expired or mismatched");
}

function checkCleanupBinding(req, p, state, projSha, guards) {
  if (!guards.has("cleanupAndReceiptPolicy")) return;
  const ownerOk = [p.boundRunId === req.run_id, p.runtimeId === req.runtime_id, BigInt(p.runtimeGeneration) === req.runtime_generation, p.deviceId === req.device_id, BigInt(p.boundOwnerGeneration) === req.owner_generation, BigInt(p.runFence) === req.run_fence, p.workerIncarnationId === req.worker_incarnation_id].every(Boolean);
  const cleanup = state.cleanup, run = state.run;
  enforceRules([
    [ownerOk, "FAILED_PRECONDITION", "NOT_EXECUTION_OWNER", "cleanup report owner or worker mismatch"],
    [!(run.terminalState && run.terminalProjectionSha256 !== projSha), "ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "conflicting cleanup report"],
    [cleanup.evidenceVerified === true, "FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "unverified supervisor evidence"],
    [!(req.cleanup_evidence.verdict === 2 && cleanup.workerProfile === "native"), "FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "synthetic evidence cannot certify native worker"],
    [state.commitState !== "unconfirmed", "UNAVAILABLE", "NOT_DURABLE", "cleanup commit unconfirmed"],
  ]);
}

export function evaluateReportCleanup(item, guards) {
  const frame = validateWireFrame({ type: "ReportCleanupRequest", transport: item.transport, payload: item.payload, principal: item.ctx.principal, guards });
  const req = frame.parsed, p = item.ctx.principal;
  verifyCleanupPrincipal(p, req, item.state.now, guards);
  checkRunVisible(item.state.run, p, guards);
  if (guards.has("cleanupAndReceiptPolicy") && item.state.authority.available !== true) fail("UNAVAILABLE", null, "Core unavailable");
  const prior = checkReceiptSlot(frame, item.state, guards);
  if (prior) return { status: "OK", receiptReplayed: true, committedTerminalState: prior.terminalState, safetyBarrierState: prior.barrierState ?? null, confirmedCancelled: prior.terminalState === "RUN_STATE_CANCELLED", generalReadAllowed: false, newWrites: 0, newEffects: 0 };
  checkCleanupBinding(req, p, item.state, frame.projectionSha256, guards);
  const failed = req.cleanup_evidence.verdict === 3;
  return failed
    ? { status: "OK", receiptReplayed: false, committedTerminalState: "RUN_STATE_FAILED", safetyBarrierState: "SAFETY_BARRIER_STATE_ACTIVE", confirmedCancelled: false, barrierRetained: true, generalReadAllowed: false, newWrites: 1, newEffects: 0 }
    : { status: "OK", receiptReplayed: false, committedTerminalState: "RUN_STATE_CANCELLED", cancellationDisposition: "CANCELLATION_DISPOSITION_CONFIRMED_OWNER_CLEANUP", confirmedCancelled: true, barrierRetained: false, generalReadAllowed: false, newWrites: 1, newEffects: 0 };
}

const EVALUATORS = { ReadRunAuthority: evaluateReadRunAuthority, AdmitRun: evaluateAdmitRun, AdmitAction: evaluateAdmitAction, ReportCleanup: evaluateReportCleanup };

export function evaluateAuthorityScenario(item, guards) {
  const fn = EVALUATORS[item.when];
  if (!fn) fail("UNIMPLEMENTED", null, `unknown scenario operation ${item.when}`);
  return fn({ ...item, payload: typeof item.payload === "string" ? item.payload : JSON.stringify(item.payload) }, guards);
}
