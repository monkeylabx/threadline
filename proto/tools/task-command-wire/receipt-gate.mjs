import { fail } from "../authored-field-wire/errors.mjs";
import { AUTHORED_CONTENT_VIEWS, PROFILE_BOUND_RPCS, RPCS } from "./constants.mjs";

export const okOutcome = (newWrites, extra) => ({ status: "OK", receiptReplayed: false, newWrites, ...extra });

function checkViewEntitlements(rpcOrView, disclosure) {
  if (AUTHORED_CONTENT_VIEWS.has(rpcOrView) && disclosure.sourceHistoryEntitled !== true) {
    fail("PERMISSION_DENIED", "HISTORY_SHARING_DENIED", "authored view requires source-history entitlement");
  }
  if (PROFILE_BOUND_RPCS.has(rpcOrView) && disclosure.profileBindingValid !== true) {
    fail("FAILED_PRECONDITION", "CRYPTO_PROFILE_UNSUPPORTED", "missing or invalid authored profile binding");
  }
}

export function checkPurposeDisclosure(rpcOrView, purpose, disclosure, guards) {
  if (!guards.has("disclosureAndGrantReplay")) return;
  if (!disclosure) fail("PERMISSION_DENIED", "PERMISSION_DENIED", "missing disclosure snapshot");
  if (disclosure.member !== true) fail("PERMISSION_DENIED", "NOT_A_MEMBER", "not a current Channel member");
  if (disclosure.canRead !== true) fail("PERMISSION_DENIED", "PERMISSION_DENIED", "current read disclosure denied");
  if (purpose === "operation" && disclosure.canMutate !== true) fail("PERMISSION_DENIED", "PERMISSION_DENIED", "mutation permission denied");
  checkViewEntitlements(rpcOrView, disclosure);
}

function hydrateReplayedReceipt(fullRpc, receipt, state, guards) {
  const base = { status: "OK", receiptReplayed: true, newWrites: 0, ...(receipt.result ?? {}) };
  if (fullRpc === RPCS.DecideApproval) {
    base.approvalState = state.approval?.state ?? base.approvalState;
    base.capabilityGrant = guards.has("disclosureAndGrantReplay") ? null : "replayed-grant-leak";
  }
  if (fullRpc === RPCS.StartRun && state.run?.state) base.runState = state.run.state;
  return base;
}

export function resolveCommandGate(fullRpc, cmd, ctx, state, guards) {
  const receipt = state.receipts?.[cmd.namespaceHex];
  if (!receipt) { checkPurposeDisclosure(fullRpc, "operation", ctx?.disclosure, guards); return null; }
  checkPurposeDisclosure(fullRpc, "own_receipt_read", ctx?.disclosure, guards);
  if (receipt.tombstone === true) return guards.has("idempotencyAndTombstone") ? fail("FAILED_PRECONDITION", "RETENTION_EXPIRED", "command tombstone expired") : null;
  if (receipt.projectionHex !== cmd.projectionHex && guards.has("idempotencyAndTombstone")) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "changed canonical command");
  return hydrateReplayedReceipt(fullRpc, receipt, state, guards);
}
