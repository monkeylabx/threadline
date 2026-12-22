import { fail, isUint32 } from "../authored-field-wire/errors.mjs";
import { ASCII_PRINTABLE, INT64_MAX, MAX_ID_BYTES, MAX_REASON_BYTES } from "./constants.mjs";

const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;

export function validateOperationId(value, guards) {
  if (!guards.has("operationIdFormat")) return String(value ?? "");
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_ID_BYTES || !ASCII_PRINTABLE.test(value)) fail("INVALID_ARGUMENT", null, "invalid or missing operation_id");
  return value;
}

function checkCleanUtf8(value, maxBytes, name, guards) {
  if (!guards.has("canonicalIdentifiers")) return value;
  const len = Buffer.byteLength(value, "utf8");
  if (len < 1 || len > maxBytes || value.trim() !== value || CONTROL_OR_SURROGATE.test(value)) fail("INVALID_ARGUMENT", null, `invalid text identifier ${name}`);
  return value;
}

export const validateId = (v, name, guards) => (typeof v === "string" ? checkCleanUtf8(v, MAX_ID_BYTES, name, guards) : fail("INVALID_ARGUMENT", null, `${name} must be string`));
export const validateOptionalId = (v, name, guards) => (typeof v !== "string" ? fail("INVALID_ARGUMENT", null, `${name} must be string`) : (v === "" ? "" : checkCleanUtf8(v, MAX_ID_BYTES, name, guards)));
export const validateReason = (v, name, guards) => (typeof v !== "string" ? fail("INVALID_ARGUMENT", null, `${name} must be string`) : (v === "" ? "" : checkCleanUtf8(v, MAX_REASON_BYTES, name, guards)));

export function validatePosBigInt(value, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("positiveSignedBigInt") && (value < 1n || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside positive signed-bigint range`);
  return value < 0n ? 0n : value;
}

export function validateNonNegBigInt(value, name, guards) {
  if (typeof value !== "bigint") fail("INVALID_ARGUMENT", null, `${name} must be integer`);
  if (guards.has("positiveSignedBigInt") && (value < 0n || value > INT64_MAX)) fail("INVALID_ARGUMENT", null, `${name} outside non-negative signed-bigint range`);
  return value < 0n ? 0n : value;
}

export const validatePosUint32 = (v, name) => (!isUint32(v) || v < 1 ? fail("INVALID_ARGUMENT", null, `${name} must be positive uint32`) : v);

export function validateEnum(value, table, name, guards) {
  if (!Number.isInteger(value)) fail("INVALID_ARGUMENT", null, `${name} must be enum integer`);
  if (guards.has("enumAndSliceAMode") && !table.byNumber.has(value)) fail("INVALID_ARGUMENT", null, `unknown or zero ${name}`);
  return value;
}
