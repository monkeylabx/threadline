import type { Message } from "../repository.ts";

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}

export type TimelineUpdateKind = "initial" | "appended-pending" | "appended-committed" | "unchanged";

export interface TimelineScrollAction {
  readonly scrollToBottom: boolean;
  readonly nextUnseen: boolean | null;
}

export const DEFAULT_BOTTOM_THRESHOLD_PX = 24;

/** Pure decision: true when the timeline viewport rests at or within `threshold` px of the newest message. */
export function isNearBottom(metrics: ScrollMetrics, threshold = DEFAULT_BOTTOM_THRESHOLD_PX): boolean {
  const { scrollTop, clientHeight, scrollHeight } = metrics;
  if (!Number.isFinite(scrollTop) || !Number.isFinite(clientHeight) || !Number.isFinite(scrollHeight)) {
    return true;
  }
  const safeThreshold = Number.isFinite(threshold) && threshold >= 0 ? threshold : DEFAULT_BOTTOM_THRESHOLD_PX;
  return scrollHeight - (scrollTop + clientHeight) <= safeThreshold;
}

/** Classifies how a channel's message list changed since the previous render. */
export function classifyTimelineUpdate(
  previousChannelId: string | null,
  previousTailId: string | null,
  currentChannelId: string | null,
  messages: readonly Message[],
): TimelineUpdateKind {
  const nextTail = messages.at(-1) ?? null;
  if (previousChannelId !== currentChannelId) return "initial";
  if (nextTail === null) return "unchanged";
  if (previousTailId === null) return "initial";
  if (nextTail.eventId === previousTailId) return "unchanged";
  return nextTail.state === "pending" ? "appended-pending" : "appended-committed";
}

/** Maps a timeline update and prior pin state onto concrete scroll and unseen-hint effects. */
export function resolveTimelineScrollAction(
  update: TimelineUpdateKind,
  wasPinned: boolean,
): TimelineScrollAction {
  if (update === "initial" || update === "appended-pending") {
    return { scrollToBottom: true, nextUnseen: false };
  }
  if (update === "appended-committed") {
    return wasPinned
      ? { scrollToBottom: true, nextUnseen: false }
      : { scrollToBottom: false, nextUnseen: true };
  }
  return { scrollToBottom: false, nextUnseen: null };
}
