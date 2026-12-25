import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../contract-checks/support.mjs";
import {
  ALLOWED_DESTINATION, ALL_GUARDS, AUDIT_ACTION_SPECS, AUDIT_TARGET_TYPES,
  CONTRACT_PATH, EVENT_DESCRIPTOR_SPECS, FIXTURE_CLASSIFICATION, FORBIDDEN_FIELD_NAMES,
} from "./constants.mjs";
import { assertExactKeys, ContractError, sha256Hex } from "./codec.mjs";
import { checkSchemaFrozen, parseStrictJson, verifyBufConvert } from "./wire-codec.mjs";
import { checkAuditDuplicate, verifyAuditChain } from "./audit-validator.mjs";
import { applyMutation, checkEventDuplicate, validateDescriptors, validateDomainEventRecord } from "./event-validator.mjs";

const fixtureDir = join(repositoryRoot, "test", "fixtures", "proto", "task-control-audit-outbox");
const FIXTURE_FILES = ["descriptors.json", "audit-vectors.json", "domain-event-vectors.json"];

export function loadFixtures(dir = fixtureDir) {
  const raw = {}, parsed = {};
  for (const name of ["manifest.json", ...FIXTURE_FILES]) {
    const bytes = readFileSync(join(dir, name));
    raw[name] = bytes; parsed[name] = parseStrictJson(bytes);
  }
  return { raw, parsed };
}

function expectContractError(fn, args, expectedCode, label) {
  let caught = null;
  try { fn(...args); } catch (err) { caught = err; }
  assert.ok(caught instanceof ContractError, `${label}: expected ContractError(${expectedCode})`);
  assert.equal(caught.code, expectedCode, `${label}: got ${caught.code}, want ${expectedCode}`);
}

function verifyManifest(fixtures, guards) {
  if (!guards.has("manifestIntegrity")) return;
  const m = fixtures.parsed["manifest.json"];
  assertExactKeys(m, ["schemaVersion", "classification", "contract", "registries", "files", "forbiddenFieldNames"], "invalid-shape");
  assert.equal(m.schemaVersion, 1, "manifest schemaVersion");
  assert.equal(m.classification, FIXTURE_CLASSIFICATION, "manifest classification");
  assert.equal(m.contract, CONTRACT_PATH, "manifest contract");
  assert.deepEqual(m.registries, { auditActions: Object.keys(AUDIT_ACTION_SPECS), auditTargetTypes: AUDIT_TARGET_TYPES, domainEventTypes: Object.keys(EVENT_DESCRIPTOR_SPECS), destinations: [ALLOWED_DESTINATION] }, "manifest registries");
  assert.deepEqual(m.forbiddenFieldNames, FORBIDDEN_FIELD_NAMES, "manifest forbidden fields");
  assertExactKeys(m.files, FIXTURE_FILES, "invalid-shape");
  for (const name of FIXTURE_FILES) assert.equal(sha256Hex(fixtures.raw[name]), m.files[name], `sha256 ${name}`);
}

function verifyAuditSection(auditDoc, guards) {
  assertExactKeys(auditDoc, ["schemaVersion", "validChain", "duplicateCases", "rejectedMutations"], "invalid-shape");
  verifyAuditChain(auditDoc.validChain, guards);
  const seen = new Set();
  for (const ev of auditDoc.validChain.events) seen.add(ev.action);
  for (const action of Object.keys(AUDIT_ACTION_SPECS)) assert.ok(seen.has(action), `missing audit action ${action}`);
  for (const dup of auditDoc.duplicateCases) {
    if (dup.expected === "idempotency-conflict") expectContractError(checkAuditDuplicate, [dup.existing, dup.candidate, guards], dup.expected, dup.id);
    else assert.equal(checkAuditDuplicate(dup.existing, dup.candidate, guards), dup.expected, dup.id);
  }
  for (const mut of auditDoc.rejectedMutations) expectContractError(verifyAuditChain, [applyMutation(auditDoc.validChain, mut), guards], mut.expectedCode, mut.id);
  for (const key of FORBIDDEN_FIELD_NAMES) {
    const polluted = structuredClone(auditDoc.validChain);
    polluted.events[0][key] = "synthetic-canary";
    expectContractError(verifyAuditChain, [polluted, guards], "minimized-data-violation", `audit-sweep-${key}`);
  }
}

function verifyDomainEventSection(eventDoc, guards, options) {
  assertExactKeys(eventDoc, ["schemaVersion", "positiveEvents", "duplicateCases", "rejectedMutations"], "invalid-shape");
  const byType = new Map();
  for (const record of eventDoc.positiveEvents) { validateDomainEventRecord(record, guards); byType.set(record.eventType, record); }
  for (const eventType of Object.keys(EVENT_DESCRIPTOR_SPECS)) assert.ok(byType.has(eventType), `missing event ${eventType}`);
  if (options.checkBufConvert) verifyBufConvert(eventDoc.positiveEvents, guards, options.repoRoot);
  for (const dup of eventDoc.duplicateCases) {
    const base = byType.get(dup.baseEventType), cand = dup.mutation ? applyMutation(base, dup.mutation) : structuredClone(base);
    if (dup.expected === "idempotency-conflict") expectContractError(checkEventDuplicate, [base, cand, guards], dup.expected, dup.id);
    else assert.equal(checkEventDuplicate(base, cand, guards), dup.expected, dup.id);
  }
  for (const mut of eventDoc.rejectedMutations) expectContractError(validateDomainEventRecord, [applyMutation(byType.get(mut.baseEventType), mut), guards], mut.expectedCode, mut.id);
  for (const key of FORBIDDEN_FIELD_NAMES) {
    const polluted = structuredClone(eventDoc.positiveEvents[0]);
    polluted.payload[key] = "synthetic-canary";
    expectContractError(validateDomainEventRecord, [polluted, guards], "minimized-data-violation", `event-sweep-${key}`);
  }
}

export function verify(fixtures, enabledGuards = ALL_GUARDS, options = {}) {
  const guards = new Set(enabledGuards);
  verifyManifest(fixtures, guards);
  checkSchemaFrozen(guards, options.schemaRoot);
  validateDescriptors(fixtures.parsed["descriptors.json"], guards);
  verifyAuditSection(fixtures.parsed["audit-vectors.json"], guards);
  verifyDomainEventSection(fixtures.parsed["domain-event-vectors.json"], guards, options);
  return {
    auditEvents: fixtures.parsed["audit-vectors.json"].validChain.events.length,
    auditMutations: fixtures.parsed["audit-vectors.json"].rejectedMutations.length,
    domainEvents: fixtures.parsed["domain-event-vectors.json"].positiveEvents.length,
    domainEventMutations: fixtures.parsed["domain-event-vectors.json"].rejectedMutations.length,
    guards: ALL_GUARDS.length,
  };
}
