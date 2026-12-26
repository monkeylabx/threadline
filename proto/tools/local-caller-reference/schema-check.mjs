import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { protoRoot, read } from "../contract-checks/support.mjs";
import { FIXTURE_DIR } from "./constants.mjs";

const sha256File = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

function extractBlock(source, keyword, name) {
  const match = source.match(new RegExp(`${keyword}\\s+${name}\\s*\\{`, "u"));
  if (!match) throw new Error(`missing ${keyword} ${name}`);
  let depth = 1, i = match.index + match[0].length;
  while (i < source.length && depth > 0) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    i += 1;
  }
  return source.slice(match.index, i);
}

function extractTags(source, name) {
  const tags = [];
  for (const m of extractBlock(source, "message", name).matchAll(/=\s*(\d+)\s*;/gu)) tags.push(m[1]);
  return tags.join(",");
}

function stripComments(source) {
  const kept = [];
  for (const line of source.split("\n")) {
    if (!line.trimStart().startsWith("//")) kept.push(line);
  }
  return kept.join("\n");
}

function checkLocalCallerProto(manifest, load, assert) {
  const raw = load("threadline/identity/v1/local_caller_reference.proto");
  const code = stripComments(raw);
  for (const token of manifest.requiredProtoCommentTokens) {
    assert(raw.includes(token), `local_caller_reference.proto must document ${token}`);
  }
  for (const forbidden of manifest.forbiddenSchemaCodeTokens) {
    assert(!new RegExp(`\\b${forbidden}\\b`, "u").test(code), `local_caller_reference.proto must not contain forbidden token ${forbidden}`);
  }
}

function checkFrozenBoundaries(manifest, load, assert) {
  for (const [key, [serviceName, rpcs]] of Object.entries(manifest.frozenServiceRpcs)) {
    const rel = key.split("#")[0];
    const block = extractBlock(load(rel), "service", serviceName);
    for (const rpc of rpcs) assert(new RegExp(`\\brpc\\s+${rpc}\\(`, "u").test(block), `${serviceName} missing RPC ${rpc}`);
    const actualCount = (block.match(/\brpc\s+/gu) ?? []).length;
    assert(actualCount === rpcs.length, `${serviceName} must stay frozen at ${rpcs.length} RPCs (found ${actualCount})`);
  }
  for (const [rel, msgName, expectedTags] of manifest.frozenMessageTags) {
    assert(extractTags(load(rel), msgName) === expectedTags, `${msgName} must stay frozen at tags ${expectedTags}`);
  }
}

export function checkSchemaContracts(manifest, assert, guards, overrideRoot = protoRoot, fixtureDir = FIXTURE_DIR) {
  if (!guards.has("schemaContract")) return;
  assert(manifest.schemaVersion === 1, "manifest schemaVersion must be 1");
  assert(manifest.classification === "synthetic-no-secrets", "manifest classification must be synthetic-no-secrets");
  assert(manifest.runtimeEvidence === "NOT RUN", "manifest runtimeEvidence must be NOT RUN");
  assert(manifest.wireVectorsSha256 === sha256File(join(fixtureDir, "wire-vectors.json")), "wire-vectors.json SHA-256 differs from manifest");
  assert(manifest.scenariosSha256 === sha256File(join(fixtureDir, "scenarios.json")), "scenarios.json SHA-256 differs from manifest");
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of manifest.blockExpectations) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  checkLocalCallerProto(manifest, load, assert);
  checkFrozenBoundaries(manifest, load, assert);
}
