import { fail } from "./errors.mjs";

function skipWs(src, pos) {
  let i = pos;
  while (i < src.length && /\s/u.test(src[i])) i += 1;
  return i;
}

function skipString(src, pos) {
  if (src[pos] !== '"') fail("INVALID_ARGUMENT", null, "expected JSON string");
  let i = pos + 1;
  while (i < src.length) {
    if (src[i] === "\\") { i += 2; continue; }
    if (src[i] === '"') return i + 1;
    i += 1;
  }
  fail("INVALID_ARGUMENT", null, "unterminated JSON string");
}

function skipCompound(src, pos) {
  let depth = 1;
  let i = pos + 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '"') { i = skipString(src, i); continue; }
    if (ch === "{" || ch === "[") depth += 1;
    if (ch === "}" || ch === "]") depth -= 1;
    i += 1;
  }
  if (depth !== 0) fail("INVALID_ARGUMENT", null, "unterminated JSON container");
  return i;
}

function skipValue(src, pos) {
  const ch = src[pos];
  if (ch === '"') return skipString(src, pos);
  if (ch === "{" || ch === "[") return skipCompound(src, pos);
  let i = pos;
  while (i < src.length && !/[\s,}\]]/u.test(src[i])) i += 1;
  return i;
}

function readPair(src, start) {
  const keyEnd = skipString(src, start);
  const key = JSON.parse(src.slice(start, keyEnd));
  const colon = skipWs(src, keyEnd);
  if (src[colon] !== ":") fail("INVALID_ARGUMENT", null, "expected ':'");
  const valStart = skipWs(src, colon + 1);
  const valEnd = skipValue(src, valStart);
  return { entry: { key, raw: src.slice(valStart, valEnd) }, next: skipWs(src, valEnd) };
}

export function scanJsonObject(src) {
  let pos = skipWs(src, 0);
  if (src[pos] !== "{") fail("INVALID_ARGUMENT", null, "expected JSON object");
  pos = skipWs(src, pos + 1);
  const entries = [];
  while (pos < src.length && src[pos] !== "}") {
    const { entry, next } = readPair(src, pos);
    entries.push(entry);
    pos = next;
    if (src[pos] === ",") pos = skipWs(src, pos + 1);
    else if (src[pos] !== "}") fail("INVALID_ARGUMENT", null, "expected ',' or '}'");
  }
  if (src[pos] !== "}" || skipWs(src, pos + 1) !== src.length) fail("INVALID_ARGUMENT", null, "malformed JSON object");
  return entries;
}
