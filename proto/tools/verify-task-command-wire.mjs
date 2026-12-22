import { loadFixtures, verify } from "./task-command-wire/verify.mjs";

const result = verify(loadFixtures());
console.log(`Slice A Task command wire verifier passed: ${result.positiveVectors} canonical vectors, ${result.comparisonPairs} equivalence/conflict pairs, ${result.negativeWireCases} negative wire cases, ${result.scenarios} reconciliation scenarios, ${result.guards} guards.`);
