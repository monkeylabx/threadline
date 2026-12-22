import { fail } from "../authored-field-wire/errors.mjs";
import { RPCS } from "./constants.mjs";
import { projectCommand } from "./project.mjs";
import { encodeParticipant } from "./project-fields.mjs";
import { checkPurposeDisclosure, okOutcome, resolveCommandGate } from "./receipt-gate.mjs";
import { checkRuntimeAuthority, evaluateCompleteRun, evaluateSubmitRunEvents } from "./reconcile-runtime.mjs";

function serializeParticipantSet(items, guards) {
  const hexes = [];
  for (const item of items) hexes.push(encodeParticipant(item, guards).toString("hex"));
  return hexes.sort().join(",");
}

function evaluateCreateTask(parsed, _principal, state, guards) {
  if (parsed.participants.length > 0 && state.derivedParticipants) {
    const derived = [];
    for (const p of state.derivedParticipants) derived.push({ actor: { actor_type: p.actorType, actor_id: p.actorId }, role: p.role, added_at: null });
    if (serializeParticipantSet(parsed.participants, guards) !== serializeParticipantSet(derived, guards)) {
      fail("PERMISSION_DENIED", "PERMISSION_DENIED", "explicit participants mismatch derived set");
    }
  }
  return okOutcome(1, { taskState: "TASK_STATE_OPEN", participantsDelegated: parsed.participants.length === 0 });
}

function evaluateStartRun(_parsed, _principal, state, guards) {
  if (state.task?.hasLiveRun === true) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "Task already has a live Run");
  const barrier = state.safetyBarrier;
  if (guards.has("ownerFenceAndSafetyBarrier") && barrier) {
    const cleared = barrier.state === "SAFETY_BARRIER_STATE_CLEARED" && Boolean(barrier.clearanceReconciliationId);
    if (!cleared) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "unreconciled RunSafetyBarrier blocks StartRun");
  }
  return okOutcome(1, { runState: "RUN_STATE_QUEUED", attempt: (state.task?.lastAttempt ?? 0) + 1 });
}

function evaluateCancelRun(_parsed, _principal, state, guards) {
  const run = state.run;
  if (run.terminal === true) return okOutcome(0, { newIntents: 0, runState: run.state, confirmedCancelled: run.state === "RUN_STATE_CANCELLED" });
  if (run.cancellationIntent) return okOutcome(0, { newIntents: 0, runState: run.state, cancellationIntentId: run.cancellationIntent.id, disposition: "CANCELLATION_DISPOSITION_PENDING_OWNER_CONFIRMATION", confirmedCancelled: false });
  const immediate = guards.has("cancellationAndNeverAdmitted")
    ? (run.state === "RUN_STATE_QUEUED" && run.everAdmitted === false && run.atomicNeverAdmittedProof === true && run.dispatchAuthorityInvalidated === true)
    : run.state === "RUN_STATE_QUEUED";
  return immediate
    ? okOutcome(1, { newIntents: 1, runState: "RUN_STATE_CANCELLED", disposition: "CANCELLATION_DISPOSITION_CONFIRMED_NEVER_ADMITTED", confirmedCancelled: true })
    : okOutcome(1, { newIntents: 1, runState: run.state, disposition: "CANCELLATION_DISPOSITION_PENDING_OWNER_CONFIRMATION", confirmedCancelled: false });
}

function evaluateDecideApproval(parsed, _principal, state, guards) {
  const appr = state.approval;
  if (guards.has("cancellationAndNeverAdmitted") && state.run?.cancellationIntent) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "pending cancellation blocks approval");
  const actualTuple = JSON.stringify([appr?.state, appr?.unexpired, appr?.actionId, String(appr?.actionVersion)]);
  const expectedTuple = JSON.stringify(["APPROVAL_STATE_PENDING", true, parsed.expected_action_id, String(parsed.expected_action_version)]);
  if (actualTuple !== expectedTuple) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "approval state or exact action mismatch");
  const rev = String(appr.nextDecisionRevision ?? "1");
  return !parsed.approved
    ? okOutcome(1, { approvalState: "APPROVAL_STATE_DENIED", capabilityGrant: null, issuedCapabilityGrantId: "", decisionRevision: rev, intentCause: "CANCELLATION_INTENT_CAUSE_APPROVAL_DENIED", disposition: "CANCELLATION_DISPOSITION_PENDING_OWNER_CONFIRMATION", confirmedCancelled: false })
    : okOutcome(1, { approvalState: "APPROVAL_STATE_APPROVED", capabilityGrant: appr.freshGrantBytes ?? "v1-signed-grant", issuedCapabilityGrantId: appr.issuedGrantId ?? "grant-1", decisionRevision: rev });
}

function evaluateRevokeApproval(parsed, _principal, state) {
  const appr = state.approval;
  const revMatches = parsed.expected_decision_revision === null || String(parsed.expected_decision_revision) === String(appr?.decisionRevision);
  if (appr?.state !== "APPROVAL_STATE_APPROVED" || !revMatches) fail("FAILED_PRECONDITION", "INVALID_STATE_TRANSITION", "RevokeApproval requires APPROVED state and matching decision_revision");
  return okOutcome(1, { approvalState: "APPROVAL_STATE_REVOKED" });
}

function evaluateRequestApproval(parsed, principal, state, guards) {
  checkRuntimeAuthority(parsed.run_id, parsed.owner_proof, principal, state.run, guards);
  return okOutcome(1, { approvalState: "APPROVAL_STATE_PENDING" });
}

const NEW_EVALUATORS = {
  [RPCS.CreateTask]: evaluateCreateTask, [RPCS.StartRun]: evaluateStartRun,
  [RPCS.CancelRun]: evaluateCancelRun, [RPCS.DecideApproval]: evaluateDecideApproval,
  [RPCS.RevokeApproval]: evaluateRevokeApproval, [RPCS.RequestApproval]: evaluateRequestApproval,
  [RPCS.SubmitRunEvents]: evaluateSubmitRunEvents, [RPCS.CompleteRun]: evaluateCompleteRun,
};

export function evaluateScenario(scenario, guards) {
  if (scenario.authoredReadOnly) {
    if (scenario.ctx?.principal?.authenticated !== true) fail("UNAUTHENTICATED", null, "unauthenticated read");
    checkPurposeDisclosure(scenario.rpc, "read", scenario.ctx.disclosure, guards);
    return { status: "OK", fullAuthoredObject: true };
  }
  const fullRpc = RPCS[scenario.rpc] ?? scenario.rpc, cmd = projectCommand({ ...scenario, guards }), state = scenario.state ?? {};
  return resolveCommandGate(fullRpc, cmd, scenario.ctx, state, guards) ?? NEW_EVALUATORS[fullRpc](cmd.parsed, scenario.ctx?.principal, state, guards);
}
