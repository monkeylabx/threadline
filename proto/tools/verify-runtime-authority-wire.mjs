import { loadFixtures, verify } from "./runtime-authority-wire/verify.mjs";

const r = verify(loadFixtures());
console.log(`Slice A Runtime authority wire verifier passed: ${r.actionBindingCases} action-binding cases, ${r.positiveFrames} positive frames, ${r.comparisonPairs} comparison pairs, ${r.negativeWireCases} negative wire cases, ${r.scenarios} scenarios, ${r.guards} guards.`);
