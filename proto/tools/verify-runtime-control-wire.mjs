import { loadFixtures, verify } from "./runtime-control-wire/verify.mjs";

const result = verify(loadFixtures());
console.log(`Slice A Runtime control wire verifier passed: ${result.positiveFrames} positive frames, ${result.ackPairs} ACK comparison pairs, ${result.negativeWireCases} negative wire cases, ${result.scenarios} stream/ACK scenarios, ${result.guards} guards.`);
