import { join } from "node:path";
import { protoRoot, read } from "../contract-checks/support.mjs";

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

function checkBoundaryAndServiceInvariants(manifest, load, assert) {
  const controlCode = stripLineComments(load("threadline/runtime/v1/runtime_control.proto"));
  for (const forbidden of manifest.forbiddenRuntimeControlTypes) {
    assert(!controlCode.includes(forbidden), `runtime_control.proto must not embed C3/C4 or #361 type ${forbidden}`);
  }
  const rtSvc = load("threadline/runtime/v1/runtime_service.proto");
  assert(extractTags(rtSvc, "ReceiveDispatchRequest") === manifest.frozenReceiveDispatchRequestTags, "ReceiveDispatchRequest must stay frozen at tags 1,2");
  assert(extractTags(rtSvc, "ReceiveDispatchResponse") === manifest.frozenReceiveDispatchResponseTags, "ReceiveDispatchResponse must stay frozen at tag 1");
  assert(rtSvc.includes("Initial-work compatibility declaration only") && rtSvc.includes("prohibited and rejected"), "runtime_service.proto must document ReceiveDispatch compatibility and dual-consumer prohibition");
  assert(rtSvc.includes("threadline.runtime-control-ack-ns/1"), "runtime_service.proto must document AcknowledgeControl receipt namespace");
  const capProto = load("threadline/capability/v1/capability.proto");
  assert(extractTags(capProto, "CapabilityGrant") === manifest.frozenCapabilityGrantTags, "CapabilityGrant signed projection must stay frozen at tags 1..19");
  assert(extractTags(capProto, "WorkspaceLease") === manifest.frozenWorkspaceLeaseTags, "WorkspaceLease must stay frozen at tags 1..8");
}

export function checkSchemaContracts(manifest, assert, guards, overrideRoot = protoRoot) {
  if (!guards.has("schemaContract")) return;
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of manifest.blockExpectations) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  checkBoundaryAndServiceInvariants(manifest, load, assert);
}
