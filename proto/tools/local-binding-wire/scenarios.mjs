import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import {
  DIR_HOST_TO_AGENTD, HEARTBEAT_LOSS_MS, KIND_HEARTBEAT, KIND_HELLO,
  KIND_REGISTER, KIND_REVOKE, MAX_FRAME_BYTES, MAX_LIVE_WINDOWS,
  MAX_TOMBSTONES, MAX_UNACKED_BYTES, MAX_UNACKED_FRAMES, REVOKE_ACK_DEADLINE_MS,
} from "./constants.mjs";
import { validateControlFrame } from "./validate-frame.mjs";

const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

function checkSequenceAndIncarnation(frame, state, guards) {
  if (!guards.has("sequenceAndIncarnationFence")) return null;
  const f = frame.parsed, dirKey = f.direction === DIR_HOST_TO_AGENTD ? "hostToAgentd" : "agentdToHost";
  const hostMismatch = state.hostIncarnationId && f.host_incarnation_id !== "" && f.host_incarnation_id !== state.hostIncarnationId;
  const agentdMismatch = state.agentdIncarnationId && f.agentd_incarnation_id !== state.agentdIncarnationId;
  if (hostMismatch || agentdMismatch) return { status: "UNAUTHENTICATED", code: null, allBindingsFenced: true, controlClosed: true, registrationsAdded: 0, runLookups: 0, newEffects: 0 };
  if (f.sequence !== BigInt(state.expectedSequence[dirKey])) return { status: "FAILED_PRECONDITION", code: "SEQUENCE_GAP", allBindingsFenced: true, controlClosed: true, registrationsAdded: 0, runLookups: 0, newEffects: 0 };
  return null;
}

function evalRegister(frame, state, guards) {
  const prior = state.receipts?.[frame.namespaceHex];
  if (prior) {
    if (prior.projectionSha256 === frame.projectionSha256) return { status: "OK", code: null, disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_DUPLICATE_REPLAYED", sameReceipt: true, receiptAckedSequence: String(prior.ackedSequence), registrationsAdded: 0, bindingActive: true, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
    if (guards.has("idempotencyAndRevocation")) return { status: "ALREADY_EXISTS", code: "IDEMPOTENCY_CONFLICT", disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_REJECTED_CONFLICT", allBindingsFenced: true, controlClosed: true, registrationsAdded: 0, runLookups: 0, newEffects: 0 };
  }
  if (guards.has("capacityAndBackpressure") && (state.liveWindows >= MAX_LIVE_WINDOWS || state.tombstones >= MAX_TOMBSTONES)) return { status: "RESOURCE_EXHAUSTED", code: "RATE_LIMITED", disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_REJECTED_CAPACITY", registrationsAdded: 0, oldBindingsEvicted: false, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
  return { status: "OK", code: null, disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_ACCEPTED", sameReceipt: false, registrationsAdded: 1, bindingActive: true, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
}

function evalRevoke(frame, state, guards) {
  const prior = state.receipts?.[frame.namespaceHex];
  if (prior && guards.has("idempotencyAndRevocation") && prior.projectionSha256 !== frame.projectionSha256) return { status: "ALREADY_EXISTS", code: "IDEMPOTENCY_CONFLICT", disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_REJECTED_CONFLICT", allBindingsFenced: true, controlClosed: true, registrationsAdded: 0, runLookups: 0, newEffects: 0 };
  const alreadyRevoked = Boolean(prior) || (state.revokedBindings ?? []).includes(frame.parsed.revoke_binding.binding_id);
  if (alreadyRevoked && guards.has("idempotencyAndRevocation")) return { status: "OK", code: null, disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_DUPLICATE_REPLAYED", bindingActive: false, registrationsAdded: 0, tombstonesIncremented: 0, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
  return { status: "OK", code: null, disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_ACCEPTED", bindingActive: false, registrationsAdded: 0, tombstonesIncremented: 1, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
}

function evalControlFrame(item, guards) {
  const payload = typeof item.payload === "string" ? item.payload : JSON.stringify(item.payload);
  const frame = validateControlFrame({ transport: item.transport, payload, guards });
  const fenced = checkSequenceAndIncarnation(frame, item.state, guards);
  if (fenced) return fenced;
  const kindCode = frame.parsed.kind.code;
  if (kindCode === KIND_REGISTER) return evalRegister(frame, item.state, guards);
  if (kindCode === KIND_REVOKE) return evalRevoke(frame, item.state, guards);
  if (kindCode === KIND_HELLO) {
    if (guards.has("sequenceAndIncarnationFence") && frame.parsed.hello.echoed_launch_challenge.toString("hex") !== item.state.launchChallengeHex) return { status: "UNAUTHENTICATED", code: null, allBindingsFenced: true, controlClosed: true, registrationsAdded: 0, runLookups: 0, newEffects: 0 };
    return { status: "OK", code: null, disposition: "BOOTSTRAP_RECEIPT_DISPOSITION_ACCEPTED", allBindingsFenced: false, runLookups: 0, newEffects: 0 };
  }
  if (kindCode === KIND_HEARTBEAT) return { status: "OK", code: null, allBindingsFenced: false, bindingExpiryExtended: false, runLookups: 0, newEffects: 0 };
  return { status: "OK", code: null, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
}

function evalTimerFence(item, guards) {
  if (item.when === "control.heartbeat_check") {
    const lost = guards.has("sequenceAndIncarnationFence") && item.elapsedMs >= HEARTBEAT_LOSS_MS;
    return lost
      ? { status: "UNAUTHENTICATED", code: null, allBindingsFenced: true, controlClosed: true, confirmedCancelled: false, runLookups: 0, newEffects: 0 }
      : { status: "OK", code: null, allBindingsFenced: false, bindingExpiryExtended: false, runLookups: 0, newEffects: 0 };
  }
  const expired = guards.has("sequenceAndIncarnationFence") && item.elapsedMs >= REVOKE_ACK_DEADLINE_MS;
  return expired
    ? { status: "UNAUTHENTICATED", code: null, allBindingsFenced: true, controlClosed: true, replacementEnabled: false, runLookups: 0, newEffects: 0 }
    : { status: "OK", code: null, allBindingsFenced: false, runLookups: 0, newEffects: 0 };
}

function evalBackpressure(item, guards) {
  if (guards.has("u32beFraming") && item.nextFrameBytes > MAX_FRAME_BYTES) {
    return { status: "RESOURCE_EXHAUSTED", code: "PAYLOAD_TOO_LARGE", frameAccepted: false, runLookups: 0, newEffects: 0 };
  }
  const over = guards.has("capacityAndBackpressure") && (item.state.unackedFrames >= MAX_UNACKED_FRAMES || item.state.unackedBytes + item.nextFrameBytes > MAX_UNACKED_BYTES);
  return over
    ? { status: "RESOURCE_EXHAUSTED", code: "RATE_LIMITED", frameAccepted: false, runLookups: 0, newEffects: 0 }
    : { status: "OK", code: null, frameAccepted: true, runLookups: 0, newEffects: 0 };
}

function evalPinVerify(item, guards) {
  const reg = item.state.registeredPin, pres = item.presented;
  const computedSpki = pres.spkiDerHex ? sha256Hex(Buffer.from(pres.spkiDerHex, "hex")) : pres.spkiSha256Hex;
  const spkiOk = Boolean(reg) && computedSpki === reg.spkiSha256Hex && pres.spkiSha256Hex === reg.spkiSha256Hex;
  const derOk = Boolean(reg) && pres.leafDerHex === reg.leafDerHex;
  if (guards.has("idempotencyAndRevocation") && (!spkiOk || !derOk)) {
    return { status: "UNAUTHENTICATED", code: null, pinMatched: false, runLookups: 0, newEffects: 0 };
  }
  return { status: "OK", code: null, pinMatched: true, runLookups: 0, newEffects: 0 };
}

const SCENARIO_HANDLERS = {
  "control.frame": evalControlFrame,
  "control.pin_verify": evalPinVerify,
  "control.heartbeat_check": evalTimerFence,
  "control.revoke_ack_timeout": evalTimerFence,
  "control.backpressure": evalBackpressure,
};

export function evaluateScenario(item, guards) {
  const handler = SCENARIO_HANDLERS[item.when];
  if (!handler) fail("UNIMPLEMENTED", null, `unknown scenario action ${item.when}`);
  return handler(item, guards);
}
