import { fail } from "../authored-field-wire/errors.mjs";

export const u8 = (n) => Buffer.from([n & 0xff]);
export const u32be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
export const u64be = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n), 0); return b; };
export const i64be = (n) => { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(n), 0); return b; };
export const encBytes = (buf) => Buffer.concat([u32be(buf.length), buf]);
export const encStr = (s) => encBytes(Buffer.from(s, "utf8"));

const compareSortKeys = (left, right) => Buffer.compare(left.sortKey, right.sortKey);

export function encSortedSet(entries, guards, label) {
  const seen = new Set();
  for (const entry of entries) {
    const hexKey = entry.sortKey.toString("hex");
    if (guards.has("setUniquenessAndTimestamps") && seen.has(hexKey)) fail("INVALID_ARGUMENT", null, `duplicate set member in ${label}`);
    seen.add(hexKey);
  }
  const sorted = [...entries].sort(compareSortKeys), out = [u32be(sorted.length)];
  for (const entry of sorted) out.push(entry.encoded);
  return Buffer.concat(out);
}
