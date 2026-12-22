import { BINARY_WRAPPER_LIMIT, JSON_WRAPPER_LIMIT } from "./constants.mjs";

export class WireContractError extends Error {
  constructor(status, code, reason) {
    super(`${status}${code ? `/${code}` : ""}: ${reason}`);
    this.status = status;
    this.code = code;
  }
}

export function fail(status, code, reason) {
  throw new WireContractError(status, code, reason);
}

export function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

export function assertWrapperBound(byteLength, transport, guards) {
  if (!guards.has("wrapperSizeBound")) return;
  const limit = transport === "protojson" ? JSON_WRAPPER_LIMIT : BINARY_WRAPPER_LIMIT;
  if (byteLength > limit) {
    fail("RESOURCE_EXHAUSTED", "PAYLOAD_TOO_LARGE", `${transport} wrapper exceeds limit`);
  }
}
