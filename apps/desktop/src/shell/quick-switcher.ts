import type { Channel } from "../repository.ts";

export interface QuickAction {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
  readonly onRun: () => void;
}

/** Pure channel matching for the V35 Scheme C quick switcher. */
export function filterQuickChannels(channels: readonly Channel[], query: string): readonly Channel[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return channels;
  return channels.filter((channel) => channel.name.toLowerCase().includes(needle));
}

/** Filters optional quick commands; empty queries keep only the primary shortcut entry. */
export function filterQuickActions(actions: readonly QuickAction[], query: string): readonly QuickAction[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return actions.slice(0, 1);
  return actions.filter(
    (action) => action.label.toLowerCase().includes(needle) || action.keywords.toLowerCase().includes(needle),
  );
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
