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

function stripLineComments(source) {
  const kept = [];
  for (const line of source.split("\n")) {
    if (!line.trimStart().startsWith("//")) kept.push(line);
  }
  return kept.join("\n");
}

function checkFrozenBoundaries(manifest, load, assert) {
  const bootstrapSrc = load("threadline/local_security/v1/bootstrap_control.proto");
  const bootstrapCode = stripLineComments(bootstrapSrc);
  assert(!/\bservice\s+\w+/u.test(bootstrapCode), "bootstrap_control.proto must not declare any service");
  for (const token of manifest.requiredProtoCommentTokens) {
    assert(bootstrapSrc.includes(token), `bootstrap_control.proto must document ${token}`);
  }
  for (const forbidden of manifest.forbiddenBootstrapCodeTokens) {
    assert(!bootstrapCode.includes(forbidden), `bootstrap_control.proto must not contain forbidden token ${forbidden}`);
  }
  const localAgent = load("threadline/local_agent/v1/agent_service.proto");
  for (const rpc of manifest.frozenLocalAgentRpcs) {
    assert(new RegExp(`\\brpc\\s+${rpc}\\(`, "u").test(localAgent), `LocalAgentService missing frozen RPC ${rpc}`);
  }
  assert((localAgent.match(/\brpc\s+/gu) ?? []).length === 3, "LocalAgentService must stay frozen at exactly 3 RPCs");
  const capProto = load("threadline/capability/v1/capability.proto");
  assert(extractTags(capProto, "CapabilityGrant") === manifest.frozenCapabilityGrantTags, "CapabilityGrant must stay frozen at tags 1..19");
}

export function checkSchemaContracts(manifest, assert, guards, overrideRoot = protoRoot, fixtureDir = FIXTURE_DIR) {
  if (!guards.has("schemaContract")) return;
  assert(manifest.schemaVersion === 1, "manifest schemaVersion must be 1");
  assert(manifest.classification === "synthetic-no-secrets", "manifest classification must be synthetic-no-secrets");
  assert(manifest.wireVectorsSha256 === sha256File(join(fixtureDir, "wire-vectors.json")), "wire-vectors.json SHA-256 differs from manifest");
  assert(manifest.scenariosSha256 === sha256File(join(fixtureDir, "scenarios.json")), "scenarios.json SHA-256 differs from manifest");
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of manifest.blockExpectations) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  checkFrozenBoundaries(manifest, load, assert);
}
