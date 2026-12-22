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

function checkServiceNotes(load, assert) {
  const taskSvc = load("threadline/task/v1/task_service.proto");
  const decideResp = extractBlock(taskSvc, "message", "DecideApprovalResponse");
  assert(taskSvc.includes("CANCELLATION_DISPOSITION_CONFIRMED_NEVER_ADMITTED"), "task_service.proto must document never-admitted queued cancellation exception");
  assert(decideResp.includes("own_receipt_read") && decideResp.includes("without replaying reusable Grant bytes"), "task_service.proto must document DecideApproval duplicate receipt non-replay of capability_grant");
  assert(taskSvc.includes("x-threadline-authored-profile-binding"), "task_service.proto must exclude profile-binding header from command identity");
  const rtSvc = load("threadline/runtime/v1/runtime_service.proto");
  assert(!rtSvc.includes("Idempotent by `run_id` and state"), "runtime_service.proto must not retain legacy run_id+state CompleteRun idempotency claim");
  assert(rtSvc.includes("x-threadline-authored-profile-binding"), "runtime_service.proto must exclude profile-binding header from command identity");
  const runBlock = extractBlock(load("threadline/task/v1/run.proto"), "message", "Run");
  assert(!runBlock.includes("control_revision"), "Run must not leak #360/#361 control_revision into #355");
}

export function checkSchemaContracts(manifest, assert, guards, overrideRoot = protoRoot) {
  if (!guards.has("schemaContract")) return;
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of manifest.blockExpectations) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  const capProto = load("threadline/capability/v1/capability.proto");
  assert(extractTags(capProto, "CapabilityGrant") === manifest.frozenCapabilityGrantTags, "CapabilityGrant signed projection must stay frozen at tags 1..19");
  assert(extractTags(capProto, "WorkspaceLease") === manifest.frozenWorkspaceLeaseTags, "WorkspaceLease must stay frozen at tags 1..8");
  checkServiceNotes(load, assert);
}
