import type { Channel } from "../repository.ts";

/** Pure channel matching for the V35 Scheme C quick switcher. */
export function filterQuickChannels(channels: readonly Channel[], query: string): readonly Channel[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return channels;
  return channels.filter((channel) => channel.name.toLowerCase().includes(needle));
}

/** Clamps a selection index to [0, count - 1], returning -1 for empty lists. */
export function clampQuickIndex(index: number, count: number): number {
  if (count <= 0) return -1;
  if (index < 0) return 0;
  return index >= count ? count - 1 : index;
}

/** Wraps keyboard selection movement across the visible quick-switcher items. */
export function stepQuickIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  const current = clampQuickIndex(index, count);
  return (current + delta + count) % count;
}
