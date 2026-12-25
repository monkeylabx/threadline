import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { scanFields } from "../authored-field-wire/wire-codec.mjs";
import { protoRoot, read, repositoryRoot } from "../contract-checks/support.mjs";
import { MAX_INT64, MSG_ID_DOMAIN, OUTBOX_WIRE_HARD_LIMIT } from "./constants.mjs";
import { assertExactKeys, ContractError, fail, findForbiddenKey, sha256Hex } from "./codec.mjs";

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const JSON_TOKEN_RE = /("(?:\\.|[^"\\])*")|([{}[\]:,])|([^\s{}[\]:,]+)/gu;
const ENV_WIRE = { 1: 0, 2: 2, 3: 2, 4: 2, 5: 0, 6: 2, 7: 2, 8: 0 };
const EXPECTED_PROTO = JSON.stringify([
  ["uint32", "envelope_version", 1], ["string", "tenant_id", 2], ["string", "event_id", 3], ["string", "event_type", 4],
  ["uint32", "schema_version", 5], ["google.protobuf.Timestamp", "occurred_at", 6], ["bytes", "payload", 7], ["int64", "outbox_entry_id", 8],
]);

export function assertMinimized(value, keys, guards, guardName) {
  if (!guards.has(guardName)) return;
  if (findForbiddenKey(value)) fail("minimized-data-violation", "forbidden field");
  assertExactKeys(value, keys, "invalid-shape");
}

function stepObjToken(top, tok, isString) {
  if (tok === ",") { top.expectKey = true; return; }
  if (tok === ":") { top.expectKey = false; return; }
  if (!isString || !top.expectKey) return;
  const key = JSON.parse(tok);
  if (key === "__proto__" || top.keys.has(key)) fail("invalid-shape", "duplicate or proto key");
  top.keys.add(key);
  top.expectKey = false;
}

export function parseStrictJson(bytes) {
  let text, parsed;
  try { text = UTF8_STRICT.decode(bytes); } catch { fail("invalid-shape", "invalid utf8"); }
  if (text.startsWith("\ufeff")) fail("invalid-shape", "bom");
  try { parsed = JSON.parse(text); } catch { fail("invalid-shape", "malformed json"); }
  const stack = [];
  for (const m of text.matchAll(JSON_TOKEN_RE)) {
    const tok = m[0];
    if (tok === "{") stack.push({ obj: true, keys: new Set(), expectKey: true });
    else if (tok === "[") stack.push({ obj: false });
    else if (tok === "}" || tok === "]") stack.pop();
    else if (stack.at(-1)?.obj) stepObjToken(stack.at(-1), tok, Boolean(m[1]));
  }
  return parsed;
}

export function canonicalizeJcs(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) parts.push(canonicalizeJcs(item));
    return `[${parts.join(",")}]`;
  }
  if (!value || typeof value !== "object") fail("invalid-value", "non-jcs scalar");
  const pairs = [];
  for (const key of Object.keys(value).sort()) pairs.push(`${JSON.stringify(key)}:${canonicalizeJcs(value[key])}`);
  return `{${pairs.join(",")}}`;
}

export function computeOutboxMessageId(tenantId, eventId, destination, replayGeneration) {
  const gen = BigInt(replayGeneration);
  if (gen < 0n || gen > MAX_INT64) fail("invalid-value", "replay generation");
  const chunks = [Buffer.from(MSG_ID_DOMAIN, "ascii")];
  for (const text of [tenantId, eventId, destination]) {
    const buf = Buffer.from(text, "utf8"), len = Buffer.alloc(4);
    len.writeUInt32BE(buf.length, 0);
    chunks.push(len, buf);
  }
  const genBuf = Buffer.alloc(8);
  genBuf.writeBigUInt64BE(gen, 0);
  return sha256Hex(Buffer.concat([...chunks, genBuf]));
}

function decodeProtoTimestamp(bytes) {
  let seconds = 0n, nanos = 0, fields;
  try { fields = scanFields(bytes); } catch { fail("envelope-mismatch", "bad timestamp wire"); }
  for (const f of fields) {
    if (f.wireType !== 0) fail("envelope-mismatch", "bad timestamp wire type");
    if (f.number === 1) seconds = BigInt.asIntN(64, f.value);
    else if (f.number === 2) nanos = Number(f.value);
    else fail("envelope-mismatch", "unknown timestamp tag");
  }
  if (nanos < 0 || nanos > 999_999_999) fail("envelope-mismatch", "timestamp nanos");
  return { seconds, nanos };
}

export function decodeEnvelopeWire(bytes) {
  if (bytes.length > OUTBOX_WIRE_HARD_LIMIT) fail("payload-too-large", "wire exceeds 327680");
  let fields;
  try { fields = scanFields(bytes); } catch { fail("envelope-mismatch", "invalid protobuf wire"); }
  const seen = new Set(), vals = {};
  for (const f of fields) {
    if (ENV_WIRE[f.number] !== f.wireType || seen.has(f.number)) fail("envelope-mismatch", "bad envelope field");
    seen.add(f.number);
    vals[f.number] = f.value;
  }
  if (seen.size !== 8) fail("envelope-mismatch", "incomplete envelope");
  try {
    return {
      envelopeVersion: Number(vals[1]), tenantId: UTF8_STRICT.decode(vals[2]), eventId: UTF8_STRICT.decode(vals[3]),
      eventType: UTF8_STRICT.decode(vals[4]), schemaVersion: Number(vals[5]),
      occurredAt: decodeProtoTimestamp(vals[6]), payload: vals[7], outboxEntryId: BigInt.asIntN(64, vals[8]),
    };
  } catch (err) {
    if (err instanceof ContractError) throw err;
    fail("envelope-mismatch", "invalid envelope utf8");
  }
}

export function checkSchemaFrozen(guards, overrideRoot = protoRoot) {
  if (!guards.has("schemaFrozen")) return;
  const schema = read(join(overrideRoot, "threadline/outbox/v1/domain_event.proto"));
  const declared = [];
  for (const m of schema.matchAll(/^\s*(\S+)\s+(\w+)\s*=\s*(\d+);/gmu)) declared.push([m[1], m[2], Number(m[3])]);
  if (JSON.stringify(declared) !== EXPECTED_PROTO || !/reserved 50000;/u.test(schema)) fail("envelope-mismatch", "domain_event.proto drifted");
}

export function verifyBufConvert(records, guards, rootDir = repositoryRoot) {
  if (!guards.has("bufConvertParity")) return;
  const vendored = join(rootDir, "node_modules", ".bin", "buf");
  const bufBin = existsSync(vendored) ? vendored : "buf";
  for (const r of records) {
    const input = JSON.stringify({
      envelopeVersion: 1, tenantId: r.tenantId, eventId: r.eventId, eventType: r.eventType,
      schemaVersion: r.schemaVersion, occurredAt: r.occurredAt,
      payload: Buffer.from(r.payloadHex, "hex").toString("base64"), outboxEntryId: r.outboxEntryId,
    });
    const res = spawnSync(bufBin, ["convert", "proto", "--type", "threadline.outbox.v1.DomainEventEnvelope", "--from", "-#format=json", "--to", "-#format=binpb"], { cwd: rootDir, input });
    if (res.status !== 0 || res.stdout.toString("hex") !== r.envelopeHex) fail("envelope-mismatch", `buf convert ${r.eventType}`);
  }
}
