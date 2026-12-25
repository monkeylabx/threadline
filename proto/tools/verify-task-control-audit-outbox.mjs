import { loadFixtures, verify } from "./task-control-audit-outbox/verify.mjs";

const r = verify(loadFixtures(), undefined, { checkBufConvert: true });
console.log(`Slice A Task control audit/outbox verifier passed: ${r.auditEvents} audit events, ${r.auditMutations} audit mutations, ${r.domainEvents} domain events, ${r.domainEventMutations} domain-event mutations, ${r.guards} guards.`);
