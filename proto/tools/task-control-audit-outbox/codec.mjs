import { createHash } from "node:crypto";
import { FORBIDDEN_FIELD_SET, MAX_ID_BYTES, MAX_INT64 } from "./constants.mjs";

export class ContractError extends Error {
  constructor(code, detail = "") {
    super(detail ? `task-control-audit-outbox: ${code} (${detail})` : `task-control-audit-outbox: ${code}`);
    this.code = code;
  }
}

export function fail(code, detail) { throw new ContractError(code, detail); }
export function sha256Hex(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export function assertEqPairs(pairs, code, detail) {
  for (const [actual, expected] of pairs) if (actual !== expected) fail(code, detail);
}

export function assertExactKeys(value, expectedKeys, code = "invalid-shape") {
  if (!value || Array.isArray(value) || typeof value !== "object") fail(code, "expected object");
  const got = Object.keys(value).sort();
  const want = [...expectedKeys].sort();
  if (got.length !== want.length) fail(code, "key count mismatch");
  for (let i = 0; i < got.length; i += 1) if (got[i] !== want[i]) fail(code, `key mismatch ${got[i]}`);
}

export function isCanonicalId(value) {
  if (typeof value !== "string" || value === "" || value.trim() !== value) return false;
  if (value.includes("*") || value.includes("?") || /[\p{Cc}\p{Cs}]/u.test(value)) return false;
  return Buffer.byteLength(value, "utf8") <= MAX_ID_BYTES;
}

export function assertIds(values, nullable = false) {
  for (const val of values) {
    if (val === null && nullable) continue;
    if (!isCanonicalId(val)) fail("invalid-value", "identifier");
  }
}

export function parsePositiveBigInt(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/u.test(value)) fail("invalid-value", "bigint string");
  const parsed = BigInt(value);
  if (parsed > MAX_INT64) fail("invalid-value", "bigint overflow");
  return parsed;
}

export function parseTimestamp(value) {
  if (typeof value !== "string") fail("invalid-value", "timestamp type");
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{9})Z$/u.exec(value);
  if (!match) fail("invalid-value", "timestamp format");
  const msText = `${match[1]}.${match[2].slice(0, 3)}Z`;
  const ms = Date.parse(msText);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== msText) fail("invalid-value", "timestamp date");
  const totalNanos = BigInt(ms) * 1_000_000n + BigInt(match[2].slice(3));
  const seconds = totalNanos >= 0n ? totalNanos / 1_000_000_000n : -((-totalNanos + 999_999_999n) / 1_000_000_000n);
  return { seconds, nanos: Number(totalNanos - seconds * 1_000_000_000n), totalNanos };
}

export function findForbiddenKey(value) {
  if (!value || typeof value !== "object") return null;
  const items = Array.isArray(value) ? value : Object.keys(value);
  for (const item of items) {
    if (!Array.isArray(value) && FORBIDDEN_FIELD_SET.has(item)) return item;
    const hit = findForbiddenKey(Array.isArray(value) ? item : value[item]);
    if (hit) return hit;
  }
  return null;
}
