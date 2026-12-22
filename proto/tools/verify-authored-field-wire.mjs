import { loadFixtures, verify } from "./authored-field-wire/verify.mjs";

const result = verify(loadFixtures());
console.log(`Slice A dev authored-field wire verifier passed: ${result.encodingVectors} encoding vectors, ${result.binaryCases} binary cases, ${result.jsonCases} ProtoJSON cases, ${result.policyCases} policy cases, ${result.guards} guards.`);
