import { fail } from "../authored-field-wire/errors.mjs";
import { ACTOR_TYPES, HUMAN_NS_DOMAIN, RUNTIME_NS_DOMAIN, RUNTIME_RPCS } from "./constants.mjs";
import { encStr, u32be, u64be } from "./encoding.mjs";
import { validateEnum, validateId, validateOperationId, validatePosBigInt } from "./validators.mjs";

function isolatedId(value, name, guards) {
  return encStr(guards.has("namespaceIsolation") ? validateId(value, name, guards) : "flat");
}

function isolatedGen(value, name, guards) {
  return u64be(guards.has("namespaceIsolation") ? validatePosBigInt(BigInt(value), name, guards) : 1n);
}

export function encodeNamespace(rpc, operationId, principal, guards) {
  if (!principal || principal.authenticated !== true) fail("UNAUTHENTICATED", null, "unauthenticated caller");
  const opId = encStr(validateOperationId(operationId, guards));
  const actorType = u32be(validateEnum(principal.actorType, ACTOR_TYPES, "principal.actor_type", guards));
  const base = [
    isolatedId(principal.tenantId, "tenant_id", guards), actorType,
    isolatedId(principal.actorId, "actor_id", guards), isolatedId(principal.deviceId, "device_id", guards),
  ];
  if (!RUNTIME_RPCS.has(rpc)) return Buffer.concat([HUMAN_NS_DOMAIN, ...base, encStr(rpc), opId]);
  return Buffer.concat([
    RUNTIME_NS_DOMAIN, ...base,
    isolatedId(principal.runtimeId, "runtime_id", guards), isolatedGen(principal.runtimeGeneration, "runtime_generation", guards),
    isolatedId(principal.boundRunId, "bound_run_id", guards), isolatedGen(principal.boundOwnerGeneration, "bound_owner_generation", guards),
    encStr(rpc), opId,
  ]);
}
