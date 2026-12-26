import { loadFixtures, verify } from "./local-caller-reference/verify.mjs";

const result = verify(loadFixtures());
console.log(`Slice A local caller reference wire verifier passed: ${result.positiveFrames} positive frames, ${result.comparisonPairs} comparison pairs, ${result.negativeWireCases} negative wire cases, ${result.scenarios} protocol scenarios, ${result.guards} guards.`);
