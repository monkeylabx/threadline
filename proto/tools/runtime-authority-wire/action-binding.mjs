import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fail } from "../authored-field-wire/errors.mjs";
import { encBytes, encStr, u32be, u64be } from "../task-command-wire/encoding.mjs";
import { ACTION_BINDING_DOMAIN, ACTION_COMMITMENT_BYTES, ACTION_KEY_BYTES, ENUMS, MAX_ID_BYTES, SCOPE_FIELDS, SCOPE_FIELDS_SET } from "./constants.mjs";
import { checkInt64, checkText } from "./primitives.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true }), HEX_RE = /^(?:[0-9a-f]{2})*$/iu;
const HEADER_FIELDS = [
  ["s", "tenant_id"], ["s", "task_id"], ["s", "run_id"], ["s", "agent_id"], ["s", "device_id"], ["s", "runtime_id"],
  ["u", "runtime_generation"], ["u", "owner_generation"], ["u", "run_fence"], ["s", "action_id"], ["u", "action_version"],
  ["s", "adapter_id"], ["u", "adapter_version"], ["s", "operation"],
];

function decodeHex(hex, label) {
  if (typeof hex !== "string" || !HEX_RE.test(hex)) fail("INVALID_ARGUMENT", null, `invalid hex on ${label}`);
  return Buffer.from(hex, "hex");
}

function resolveText(raw, label, guards) {
  let str = raw;
  if (raw !== null && typeof raw === "object" && typeof raw.hexBytes === "string") {
    try { str = UTF8_STRICT.decode(decodeHex(raw.hexBytes, label)); }
    catch { return guards.has("actionBindingGrammar") ? fail("INVALID_ARGUMENT", null, `invalid UTF-8 on ${label}`) : ""; }
  }
  return checkText(str, MAX_ID_BYTES, false, label, guards);
}

function encodeSortedCaps(caps, guards) {
  if (!Array.isArray(caps) || caps.length === 0) fail("INVALID_ARGUMENT", null, "capabilities must be non-empty");
  const out = [u32be(caps.length)];
  for (let prev = 0, i = 0; i < caps.length; i += 1) {
    const cap = caps[i];
    if (!Number.isInteger(cap) || !ENUMS.CAPABILITIES.byNumber.has(cap)) fail("INVALID_ARGUMENT", null, `invalid capability ${cap}`);
    if (guards.has("actionBindingGrammar") && cap <= prev) fail("INVALID_ARGUMENT", null, "capabilities must be sorted and unique");
    prev = cap;
    out.push(u64be(cap));
  }
  return Buffer.concat(out);
}

function encodeScopeField(items, name, guards) {
  if (!Array.isArray(items)) fail("INVALID_ARGUMENT", null, `scope.${name} must be array`);
  const out = [u32be(items.length)];
  for (let prev = null, i = 0; i < items.length; i += 1) {
    const bytes = Buffer.from(resolveText(items[i], `scope.${name}`, guards), "utf8");
    if (guards.has("actionBindingGrammar") && prev !== null && Buffer.compare(prev, bytes) >= 0) fail("INVALID_ARGUMENT", null, `scope.${name} not UTF-8 sorted`);
    prev = bytes;
    out.push(encBytes(bytes));
  }
  return Buffer.concat(out);
}

function encodeCanonicalScope(scope, guards) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) fail("INVALID_ARGUMENT", null, "missing scope");
  if (guards.has("actionBindingGrammar")) for (const k of Object.keys(scope)) if (!SCOPE_FIELDS_SET.has(k)) fail("INVALID_ARGUMENT", null, `unknown scope field ${k}`);
  const chunks = [];
  for (const f of SCOPE_FIELDS) chunks.push(encodeScopeField(scope[f] ?? [], f, guards));
  return Buffer.concat(chunks);
}

function checkCommitment(commitment, expectedHex, guards) {
  if (expectedHex === undefined || !guards.has("actionBindingGrammar")) return;
  const claimed = decodeHex(expectedHex, "verifyCommitmentHex");
  if (claimed.length !== ACTION_COMMITMENT_BYTES) fail("INVALID_ARGUMENT", null, "commitment must be 32 bytes");
  if (!timingSafeEqual(commitment, claimed)) fail("ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT", "action commitment mismatch");
}

function parsePos64(val, label, guards) {
  const s = typeof val === "bigint" ? val.toString() : String(val ?? "");
  if (!/^(?:0|[1-9][0-9]*)$/u.test(s)) fail("INVALID_ARGUMENT", null, `${label} must be integer`);
  return checkInt64(BigInt(s), 1n, label, guards);
}

export function computeActionBinding(input, guards) {
  const domain = resolveText(input.domain, "domain", guards), keyBuf = decodeHex(input.keyHex, "keyHex");
  if (guards.has("actionBindingGrammar") && domain !== ACTION_BINDING_DOMAIN) fail("UNIMPLEMENTED", "ENVELOPE_VERSION_UNSUPPORTED", `unsupported domain ${domain}`);
  if (guards.has("actionBindingGrammar") && keyBuf.length !== ACTION_KEY_BYTES) fail("INVALID_ARGUMENT", null, "key must be 32 bytes");
  const parts = [encStr(domain)];
  for (const [kind, k] of HEADER_FIELDS) parts.push(kind === "s" ? encStr(resolveText(input[k], k, guards)) : u64be(parsePos64(input[k], k, guards)));
  parts.push(encodeSortedCaps(input.capabilities, guards), encodeCanonicalScope(input.scope, guards), encStr(resolveText(input.argument_encoding, "argument_encoding", guards)), encBytes(decodeHex(input.argumentsHex ?? "", "argumentsHex")));
  const transcript = Buffer.concat(parts), commitment = createHmac("sha256", keyBuf).update(transcript).digest();
  checkCommitment(commitment, input.verifyCommitmentHex, guards);
  return { transcriptHex: transcript.toString("hex"), transcriptSha256: createHash("sha256").update(transcript).digest("hex"), commitmentHex: commitment.toString("hex"), commitmentBase64: commitment.toString("base64") };
}
