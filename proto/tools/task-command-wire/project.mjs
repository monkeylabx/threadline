import { createHash } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { APPROVAL_SCOPES, APPROVAL_SCOPE_ONCE, COMMAND_DOMAIN, ENUMS, MANIFEST, RPCS } from "./constants.mjs";
import { encStr, u8, u32be, u64be } from "./encoding.mjs";
import { encodeNamespace } from "./namespace.mjs";
import { encodeAuthoredSlot, encodeCapabilitySet, encodeParticipantSet, encodeResourceScope } from "./project-fields.mjs";
import { checkCompleteRunState, encodeActionBinding, encodeCleanupEvidence, encodeOptUsage, encodeOwnerProof, encodeProducerBatch, encodeTimestampField } from "./project-runtime-fields.mjs";
import { validateEnum, validateId, validateOperationId, validateOptionalId, validatePosBigInt, validateReason } from "./validators.mjs";
import { parseBinaryMessage } from "./wire-binary.mjs";
import { parseJsonMessage } from "./wire-json.mjs";

const EMPTY_BUF = Buffer.alloc(0);

function encodeConversationOneof(req, guards) {
  const convName = req.$oneof.conversation;
  if (!convName) fail("INVALID_ARGUMENT", null, "CreateTask missing conversation oneof");
  const convId = validateId(req[convName], convName, guards);
  if (convName === "dm_id" && guards.has("enumAndSliceAMode")) fail("UNIMPLEMENTED", null, "Slice A rejects DM Task parent");
  return Buffer.concat([u8(convName === "channel_id" ? 1 : 2), encStr(convId)]);
}

function encodeExtraRefList(list, field, guards) {
  const chunks = [u32be(list.length)];
  for (const ref of list) chunks.push(encStr(validateId(ref, field, guards)));
  return list.length > 0 && guards.has("enumAndSliceAMode") ? fail("UNIMPLEMENTED", null, `Slice A rejects ${field}`) : Buffer.concat(chunks);
}

function encodeScalarStep(kind, field, arg, req, guards) {
  if (kind === "id") return encStr(validateId(req[field], field, guards));
  if (kind === "optId") return encStr(validateOptionalId(req[field], field, guards));
  if (kind === "reason") return encStr(validateReason(req[field], field, guards));
  if (kind === "bool") return u8(req[field] ? 1 : 0);
  if (kind === "pos64") return u64be(validatePosBigInt(req[field], field, guards));
  if (kind === "optPos64") return req[field] === null ? u8(0) : Buffer.concat([u8(1), u64be(validatePosBigInt(req[field], field, guards))]);
  return kind === "enum" ? u32be(validateEnum(req[field], ENUMS[arg], field, guards)) : null;
}

function encodeEmptyOrZeroStep(kind, field, req, guards) {
  const strict = guards.has("enumAndSliceAMode");
  if (kind === "emptyOnlyId") {
    const val = validateOptionalId(req[field], field, guards);
    return strict && val !== "" ? fail("UNIMPLEMENTED", null, `Slice A forbids ${field}`) : encStr(val);
  }
  if (kind === "zeroOnlyUint32") return strict && req[field] !== 0 ? fail("UNIMPLEMENTED", null, `Slice A forbids non-zero ${field}`) : u32be(req[field]);
  return null;
}

function encodeOnceOrLegacyStep(kind, field, req, guards) {
  if (kind === "onceScope") {
    const val = validateEnum(req[field], APPROVAL_SCOPES, field, guards);
    return guards.has("enumAndSliceAMode") && val !== APPROVAL_SCOPE_ONCE ? fail("UNIMPLEMENTED", null, "Slice A supports ONCE scope only") : u32be(val);
  }
  if (kind === "forbidLegacyEvents") return guards.has("actionAndOwnerProof") && req[field].length > 0 ? fail("INVALID_ARGUMENT", null, "legacy events forbidden") : EMPTY_BUF;
  return null;
}

function encodeCompoundStep(step, req, ctx, guards) {
  const [kind, field, arg] = step;
  if (kind === "conversationOneof") return encodeConversationOneof(req, guards);
  if (kind === "extraRefList") return encodeExtraRefList(req[field], field, guards);
  if (kind === "authoredSlot") return encodeAuthoredSlot(req, field, ctx, guards);
  if (kind === "participants") return encodeParticipantSet(req[field], guards);
  if (kind === "capabilitySet") return encodeCapabilitySet(req[field], arg.nonEmpty, field, guards);
  if (kind === "optResourceScope") return req[field] === null ? u8(0) : Buffer.concat([u8(1), encodeResourceScope(req[field], false, guards)]);
  return kind === "noopResourceScope" ? encodeResourceScope(req[field], true, guards) : null;
}

function encodeRuntimeTailStep(step, req, guards) {
  const [kind, field, arg] = step;
  if (kind === "ownerProof") return encodeOwnerProof(req[field], arg ? validatePosBigInt(req[arg], arg, guards) : null, guards);
  if (kind === "actionBinding") return encodeActionBinding(req[field], guards);
  if (kind === "timestamp") return encodeTimestampField(req[field]);
  if (kind === "producerBatch") return encodeProducerBatch(req[field], guards);
  if (kind === "terminalChecks") return checkCompleteRunState(req, guards);
  if (kind === "optUsage") return encodeOptUsage(req[field], guards);
  return encodeCleanupEvidence(req[field], req, guards);
}

const encodeStep = (step, req, ctx, g) => encodeScalarStep(step[0], step[1], step[2], req, g) ?? encodeEmptyOrZeroStep(step[0], step[1], req, g) ?? encodeOnceOrLegacyStep(step[0], step[1], req, g) ?? encodeCompoundStep(step, req, ctx, g) ?? encodeRuntimeTailStep(step, req, g);

export function projectCommand({ rpc, transport, payload, ctx = {}, guards }) {
  if (ctx.principal && ctx.principal.authenticated !== true) fail("UNAUTHENTICATED", null, "unauthenticated caller");
  const fullRpc = RPCS[rpc] ?? rpc, steps = MANIFEST.rpcProjectionSteps[fullRpc];
  if (!steps) fail("UNIMPLEMENTED", null, `unsupported command RPC ${fullRpc}`);
  const parsed = transport === "binary" ? parseBinaryMessage(fullRpc, Buffer.from(payload, "hex"), ctx, guards) : parseJsonMessage(fullRpc, payload, ctx, guards);
  const opId = validateOperationId(parsed.operation_id, guards);
  const namespace = ctx.principal ? encodeNamespace(fullRpc, opId, ctx.principal, guards) : null;
  const parts = [COMMAND_DOMAIN, encStr(fullRpc), encStr(opId)];
  for (const step of steps) parts.push(encodeStep(step, parsed, ctx, guards));
  const projection = Buffer.concat(parts);
  return { parsed, namespaceHex: namespace ? namespace.toString("hex") : null, projectionHex: projection.toString("hex"), projectionSha256: createHash("sha256").update(projection).digest("hex") };
}
