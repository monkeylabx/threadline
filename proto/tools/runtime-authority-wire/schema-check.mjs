import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { protoRoot, read } from "../contract-checks/support.mjs";
import { FIXTURE_DIR } from "./constants.mjs";

function extractBlock(source, keyword, name) {
  const m = source.match(new RegExp(`${keyword}\\s+${name}\\s*\\{`, "u"));
  if (!m) throw new Error(`missing ${keyword} ${name}`);
  let depth = 1, i = m.index + m[0].length;
  while (i < source.length && depth > 0) { depth += source[i] === "{" ? 1 : source[i] === "}" ? -1 : 0; i += 1; }
  return source.slice(m.index, i);
}

function extractTags(source, name) {
  const tags = [];
  for (const m of extractBlock(source, "message", name).matchAll(/=\s*(\d+)\s*;/gu)) tags.push(m[1]);
  return tags.join(",");
}

function checkFrozenAndForbidden(manifest, load, assert) {
  const authRaw = load("threadline/runtime/v1/runtime_authority.proto"), kept = [];
  for (const line of authRaw.split("\n")) if (!line.trimStart().startsWith("//")) kept.push(line);
  const authCode = kept.join("\n"), rtSvc = load("threadline/runtime/v1/runtime_service.proto");
  for (const t of manifest.forbiddenRuntimeAuthorityTypes) assert(!new RegExp(`\\b${t}\\b`, "u").test(authCode), `runtime_authority.proto must not embed ${t}`);
  for (const f of manifest.forbiddenRuntimeAuthorityFields) assert(!new RegExp(`\\b${f}\\s*=`, "u").test(authCode), `runtime_authority.proto must not declare field ${f}`);
  assert(authRaw.includes("threadline.action-binding/1") && rtSvc.includes("threadline.runtime-authority-ns/runtime/1") && rtSvc.includes("threadline.runtime-authority-ns/cleanup/1"), "missing documented authority domains");
  const cap = load("threadline/capability/v1/capability.proto"), com = load("threadline/type/v1/common.proto");
  for (const [src, msg, exp] of [[rtSvc, "ReceiveDispatchRequest", manifest.frozenReceiveDispatchRequestTags], [rtSvc, "ReceiveDispatchResponse", manifest.frozenReceiveDispatchResponseTags], [cap, "CapabilityGrant", manifest.frozenCapabilityGrantTags], [cap, "WorkspaceLease", manifest.frozenWorkspaceLeaseTags], [com, "EncryptedField", manifest.frozenEncryptedFieldTags]]) {
    assert(extractTags(src, msg) === exp, `${msg} tags must stay frozen at ${exp}`);
  }
}

export function checkSchemaContracts(manifest, assert, guards, overrideRoot = protoRoot, fixtureRoot = FIXTURE_DIR) {
  if (!guards.has("schemaContract")) return;
  for (const [file, digest] of Object.entries(manifest.fixtureDigests)) {
    const actual = createHash("sha256").update(readFileSync(join(fixtureRoot, file))).digest("hex");
    assert(actual === digest, `fixture digest mismatch for ${file}: expected ${digest}, got ${actual}`);
  }
  const cache = new Map(), load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of manifest.blockExpectations) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  checkFrozenAndForbidden(manifest, load, assert);
}
