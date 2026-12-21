import { join } from "node:path";
import { protoRoot, read } from "../contract-checks/support.mjs";
import { BINDING_HEADER } from "./constants.mjs";

const BLOCK_EXPECTATIONS = [
  ["threadline/type/v1/authored_field.proto", "enum", "DevAuthoredFieldKind", [
    "DEV_AUTHORED_FIELD_KIND_UNSPECIFIED = 0", "DEV_AUTHORED_FIELD_KIND_TASK_TITLE = 1",
    "DEV_AUTHORED_FIELD_KIND_TASK_GOAL = 2", "DEV_AUTHORED_FIELD_KIND_APPROVAL_JUSTIFICATION = 3",
    "DEV_AUTHORED_FIELD_KIND_APPROVAL_DECISION_NOTE = 4",
  ]],
  ["threadline/type/v1/authored_field.proto", "enum", "AuthoredDeploymentClass", [
    "AUTHORED_DEPLOYMENT_CLASS_UNSPECIFIED = 0", "AUTHORED_DEPLOYMENT_CLASS_PRODUCTION = 1",
    "AUTHORED_DEPLOYMENT_CLASS_DEDICATED_DEV = 2",
  ]],
  ["threadline/type/v1/authored_field.proto", "enum", "AuthoredProfileMode", [
    "AUTHORED_PROFILE_MODE_UNSPECIFIED = 0", "AUTHORED_PROFILE_MODE_ENCRYPTED_ONLY = 1",
    "AUTHORED_PROFILE_MODE_DEV_AUTHORED = 2",
  ]],
  ["threadline/type/v1/common.proto", "message", "EncryptedField", [
    "bytes ciphertext = 1", "string e2ee_group_id = 2", "uint64 epoch = 3",
    "string crypto_profile = 4", "uint32 envelope_version = 5",
  ]],
  ["threadline/type/v1/authored_field.proto", "message", "DevAuthoredField", [
    "optional string profile_id = 1", "optional uint32 format_version = 2",
    "optional DevAuthoredFieldKind kind = 3", "optional bytes opaque_payload = 4",
  ]],
  ["threadline/type/v1/authored_field.proto", "message", "AuthoredProfileOffer", [
    "optional string profile_id = 1", "optional uint32 format_version = 2",
  ]],
  ["threadline/type/v1/authored_field.proto", "message", "AuthoredHumanSessionBinding", [
    "string session_id = 1", "string session_generation = 2",
  ]],
  ["threadline/type/v1/authored_field.proto", "message", "AuthoredRuntimeBinding", [
    "string runtime_id = 1", "string runtime_generation = 2",
  ]],
  ["threadline/type/v1/authored_field.proto", "message", "AuthoredProfileBinding", [
    "string binding_handle = 1", "string deployment_id = 2", "AuthoredDeploymentClass deployment_class = 3",
    "string tenant_id = 4", "ActorRef actor = 5", "string device_id = 6",
    "string policy_generation = 9", "AuthoredProfileMode mode = 10",
    "string selected_profile_id = 11", "uint32 selected_format_version = 12",
    "google.protobuf.Timestamp expires_at = 13",
  ]],
  ["threadline/task/v1/task.proto", "message", "Task", [
    "threadline.type.v1.EncryptedField title = 6", "threadline.type.v1.EncryptedField goal = 7",
    "threadline.type.v1.DevAuthoredField dev_title = 16", "threadline.type.v1.DevAuthoredField dev_goal = 17",
  ]],
  ["threadline/task/v1/task.proto", "message", "Approval", [
    "threadline.type.v1.EncryptedField justification = 7", "threadline.type.v1.EncryptedField decision_note = 13",
    "threadline.type.v1.DevAuthoredField dev_justification = 19", "threadline.type.v1.DevAuthoredField dev_decision_note = 20",
  ]],
  ["threadline/task/v1/task_service.proto", "message", "CreateTaskRequest", [
    "threadline.type.v1.EncryptedField title = 3", "threadline.type.v1.EncryptedField goal = 4",
    "threadline.type.v1.DevAuthoredField dev_title = 12", "threadline.type.v1.DevAuthoredField dev_goal = 13",
  ]],
  ["threadline/task/v1/task_service.proto", "message", "DecideApprovalRequest", [
    "threadline.type.v1.EncryptedField decision_note = 6", "threadline.type.v1.DevAuthoredField dev_decision_note = 8",
  ]],
  ["threadline/runtime/v1/runtime_service.proto", "message", "RequestApprovalRequest", [
    "threadline.type.v1.EncryptedField justification = 5", "threadline.type.v1.DevAuthoredField dev_justification = 6",
  ]],
  ["threadline/task/v1/authored_profile_service.proto", "message", "NegotiateAuthoredProfileRequest", [
    "repeated threadline.type.v1.AuthoredProfileOffer supported_profiles = 1",
  ]],
  ["threadline/task/v1/authored_profile_service.proto", "message", "NegotiateAuthoredProfileResponse", [
    "threadline.type.v1.AuthoredProfileBinding binding = 1",
  ]],
];

const LEGACY_TOP_LEVEL_FIELDS = [
  ["threadline/task/v1/task.proto", "Task", ["title = 6", "goal = 7"]],
  ["threadline/task/v1/task.proto", "Approval", ["justification = 7", "decision_note = 13"]],
  ["threadline/task/v1/task_service.proto", "CreateTaskRequest", ["title = 3", "goal = 4"]],
  ["threadline/task/v1/task_service.proto", "DecideApprovalRequest", ["decision_note = 6"]],
  ["threadline/runtime/v1/runtime_service.proto", "RequestApprovalRequest", ["justification = 5"]],
];

function extractBlock(source, keyword, name) {
  const match = source.match(new RegExp(`${keyword}\\s+${name}\\s*\\{`, "u"));
  if (!match) throw new Error(`missing ${keyword} ${name}`);
  let depth = 1;
  let i = match.index + match[0].length;
  while (i < source.length && depth > 0) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    i += 1;
  }
  return source.slice(match.index, i);
}

function checkSpecialInvariants(load, assert) {
  const encrypted = extractBlock(load("threadline/type/v1/common.proto"), "message", "EncryptedField");
  const tags = [...encrypted.matchAll(/=\s*(\d+)\s*;/gu)].map((m) => m[1]);
  assert(tags.join(",") === "1,2,3,4,5", `EncryptedField must stay frozen at tags 1..5, got ${tags.join(",")}`);
  const updateBlock = extractBlock(load("threadline/task/v1/task_service.proto"), "message", "UpdateTaskRequest");
  assert(!updateBlock.includes("DevAuthoredField"), "UpdateTaskRequest must not gain dev siblings");
  const bindingBlock = extractBlock(load("threadline/type/v1/authored_field.proto"), "message", "AuthoredProfileBinding");
  const principalOneof = extractBlock(bindingBlock, "oneof", "principal_binding");
  assert(principalOneof.includes("AuthoredHumanSessionBinding human_session = 7;"), "principal_binding missing human_session = 7");
  assert(principalOneof.includes("AuthoredRuntimeBinding runtime = 8;"), "principal_binding missing runtime = 8");
  for (const [rel, msg, legacy] of LEGACY_TOP_LEVEL_FIELDS) {
    const body = extractBlock(load(rel), "message", msg).replace(/oneof\s+\w+\s*\{[^}]*\}/gu, "");
    for (const field of legacy) assert(body.includes(`${field};`), `${msg} legacy field ${field} must stay outside oneof`);
  }
  const svc = load("threadline/task/v1/authored_profile_service.proto");
  assert(svc.includes("rpc NegotiateAuthoredProfile(NegotiateAuthoredProfileRequest) returns (NegotiateAuthoredProfileResponse);"), "missing negotiation RPC");
  assert(svc.includes(BINDING_HEADER), `authored_profile_service.proto must freeze ${BINDING_HEADER}`);
  assert(load("threadline/type/v1/authored_field.proto").includes(BINDING_HEADER), `authored_field.proto must freeze ${BINDING_HEADER}`);
}

export function checkSchemaContracts(assert, guards, overrideRoot = protoRoot) {
  if (!guards.has("schemaContract")) return;
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, read(join(overrideRoot, rel))); return cache.get(rel); };
  for (const [rel, kind, name, members] of BLOCK_EXPECTATIONS) {
    const block = extractBlock(load(rel), kind, name);
    for (const member of members) assert(block.includes(`${member};`), `${name} missing ${member}`);
  }
  checkSpecialInvariants(load, assert);
}
