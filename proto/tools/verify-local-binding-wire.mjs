import { loadFixtures, verify } from "./local-binding-wire/verify.mjs";

const result = verify(loadFixtures());
console.log(`Slice A local binding wire verifier passed: ${result.positiveFrames} positive frames, ${result.comparisonPairs} comparison pairs, ${result.negativeWireCases} negative wire cases, ${result.scenarios} protocol scenarios, ${result.guards} guards.`);
