import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { protoRoot } from "../contract-checks/support.mjs";
import { ALL_GUARDS } from "./constants.mjs";
import { parseStrictJson, verifyBufConvert } from "./wire-codec.mjs";
import { loadFixtures, verify } from "./verify.mjs";

const fixtures = loadFixtures();
const NEGATIVE_GUARDS = [
  "auditRegistryAndTarget", "auditMinimization", "auditChainAndHash", "auditAttemptNonDisclosure",
  "auditDuplicateIdentity", "eventRegistryAndRouting", "eventPayloadBounds", "eventMinimization",
  "eventEnvelopeAndMsgId", "eventDuplicateIdentity",
];
const SCHEMA_MUTATIONS = [
  ["DomainEventEnvelope adds tag 9", "  int64 outbox_entry_id = 8;", "  int64 outbox_entry_id = 8;\n  string extra = 9;"],
  ["DomainEventEnvelope drops reserved 50000", "  reserved 50000;", "  // removed"],
];

function withoutGuard(disabled) {
  const out = [];
  for (const id of ALL_GUARDS) if (id !== disabled) out.push(id);
  return out;
}

function assertThrowsCode(fn, args, expectedCodeOrName) {
  let caught = null;
  try { fn(...args); } catch (err) { caught = err; }
  assert.ok(caught, `expected failure ${expectedCodeOrName}`);
  assert.equal(caught.code ?? caught.name, expectedCodeOrName);
}

test("baseline fixtures, all 8 audit actions, 12 domain events, and buf convert parity pass", () => {
  const result = verify(fixtures, ALL_GUARDS, { checkBufConvert: true });
  assert.equal(result.auditEvents, 11);
  assert.equal(result.auditMutations, 35);
  assert.equal(result.domainEvents, 12);
  assert.equal(result.domainEventMutations, 28);
  assert.equal(result.guards, ALL_GUARDS.length);
});

for (const guard of NEGATIVE_GUARDS) {
  test(`disabling guard ${guard} is detected`, () => {
    assertThrowsCode(verify, [fixtures, withoutGuard(guard)], "ERR_ASSERTION");
  });
}

test("manifestIntegrity, descriptorRegistry, and bufConvertParity catch deliberate tampering", () => {
  const badManifest = structuredClone(fixtures);
  badManifest.parsed["manifest.json"].files["descriptors.json"] = "0".repeat(64);
  assertThrowsCode(verify, [badManifest, ALL_GUARDS], "ERR_ASSERTION");
  verify(badManifest, withoutGuard("manifestIntegrity"));

  const badDesc = structuredClone(fixtures);
  badDesc.parsed["descriptors.json"].domainEvents[0].destinations = ["rogue-topic"];
  assertThrowsCode(verify, [badDesc, withoutGuard("manifestIntegrity")], "registry-unknown");
  verify(badDesc, withoutGuard("manifestIntegrity").filter((g) => g !== "descriptorRegistry"));

  const badRec = structuredClone(fixtures.parsed["domain-event-vectors.json"].positiveEvents[0]);
  badRec.envelopeHex = "0801";
  assertThrowsCode(verifyBufConvert, [[badRec], new Set(ALL_GUARDS)], "envelope-mismatch");
  verifyBufConvert([badRec], new Set(withoutGuard("bufConvertParity")));
});

for (const [label, from, to] of SCHEMA_MUTATIONS) {
  test(`schemaFrozen detects mutation: ${label}`, () => {
    const tempProto = mkdtempSync(join(tmpdir(), "threadline-tc-audit-schema-"));
    try {
      cpSync(join(protoRoot, "threadline"), join(tempProto, "threadline"), { recursive: true });
      const target = join(tempProto, "threadline/outbox/v1/domain_event.proto");
      writeFileSync(target, readFileSync(target, "utf8").replace(from, to));
      assertThrowsCode(verify, [fixtures, ALL_GUARDS, { schemaRoot: tempProto }], "envelope-mismatch");
      verify(fixtures, withoutGuard("schemaFrozen"), { schemaRoot: tempProto });
    } finally { rmSync(tempProto, { recursive: true, force: true }); }
  });
}

test("strict JSON parser rejects duplicate keys, BOM, and prototype pollution keys", () => {
  for (const src of ['{"a":1,"a":2}', '\ufeff{"a":1}', '{"__proto__":{"prompt":"x"}}', '{"\\u005f\\u005fproto__":{"prompt":"x"}}']) {
    assertThrowsCode(parseStrictJson, [Buffer.from(src, "utf8")], "invalid-shape");
  }
});
