import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import type { Message } from "../src/repository.ts";
import { Timeline } from "../src/shell/Timeline.tsx";
import { classifyTimelineUpdate, isNearBottom, resolveTimelineScrollAction } from "../src/shell/timeline-scroll.ts";

afterEach(cleanup);

function msg(id: string, state: Message["state"] = "committed"): Message {
  return { eventId: id, channelId: "ch-1", authorName: "孟青", sentAt: "10:18", body: `消息 ${id}`, state };
}

function setScrollMetrics(element: HTMLElement, { scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  Object.defineProperty(element, "clientHeight", { configurable: true, value: clientHeight });
  Object.defineProperty(element, "scrollHeight", { configurable: true, value: scrollHeight });
  element.scrollTop = scrollTop;
}

describe("timeline scroll policy", () => {
  test("isNearBottom handles threshold boundaries, short lists, and invalid numbers", () => {
    expect(isNearBottom({ scrollTop: 776, clientHeight: 200, scrollHeight: 1000 }, 24)).toBe(true);
    expect(isNearBottom({ scrollTop: 775, clientHeight: 200, scrollHeight: 1000 }, 24)).toBe(false);
    expect(isNearBottom({ scrollTop: 0, clientHeight: 500, scrollHeight: 300 })).toBe(true);
    expect(isNearBottom({ scrollTop: Number.NaN, clientHeight: 200, scrollHeight: 1000 })).toBe(true);
  });

  test("classifyTimelineUpdate and resolveTimelineScrollAction separate initial, send, arrival, and edit", () => {
    expect(classifyTimelineUpdate("ch-1", "e1", "ch-2", [msg("e9")])).toBe("initial");
    expect(classifyTimelineUpdate("ch-1", null, "ch-1", [msg("e1")])).toBe("initial");
    expect(classifyTimelineUpdate("ch-1", "e1", "ch-1", [msg("e1")])).toBe("unchanged");
    expect(classifyTimelineUpdate("ch-1", "e1", "ch-1", [msg("e1"), msg("e2", "pending")])).toBe("appended-pending");
    expect(classifyTimelineUpdate("ch-1", "e1", "ch-1", [msg("e1"), msg("e2", "committed")])).toBe("appended-committed");

    expect(resolveTimelineScrollAction("initial", false)).toEqual({ scrollToBottom: true, nextUnseen: false });
    expect(resolveTimelineScrollAction("appended-pending", false)).toEqual({ scrollToBottom: true, nextUnseen: false });
    expect(resolveTimelineScrollAction("appended-committed", true)).toEqual({ scrollToBottom: true, nextUnseen: false });
    expect(resolveTimelineScrollAction("appended-committed", false)).toEqual({ scrollToBottom: false, nextUnseen: true });
    expect(resolveTimelineScrollAction("unchanged", false)).toEqual({ scrollToBottom: false, nextUnseen: null });
  });
});

describe("Timeline scroll anchoring", () => {
  test("opens at the newest message, preserves scrolled-up position on arrival, and jumps on click", () => {
    const initial = [msg("e1"), msg("e2")];
    const { rerender } = render(<Timeline channelId="ch-1" channelName="产品研发" messages={initial} now={0} />);
    const scroller = screen.getByRole("region", { name: "产品研发 频道消息" });

    setScrollMetrics(scroller, { scrollTop: 800, clientHeight: 200, scrollHeight: 1000 });
    fireEvent.scroll(scroller);

    // Arrival while pinned keeps the bottom anchored without showing the jump button.
    setScrollMetrics(scroller, { scrollTop: 800, clientHeight: 200, scrollHeight: 1120 });
    rerender(<Timeline channelId="ch-1" channelName="产品研发" messages={[...initial, msg("e3")]} now={0} />);
    expect(scroller.scrollTop).toBe(1120);
    expect(screen.queryByRole("button", { name: /有新消息/ })).toBeNull();

    // User scrolls up; incoming message must not yank scroll and shows the quiet affordance.
    setScrollMetrics(scroller, { scrollTop: 120, clientHeight: 200, scrollHeight: 1120 });
    fireEvent.scroll(scroller);
    setScrollMetrics(scroller, { scrollTop: 120, clientHeight: 200, scrollHeight: 1240 });
    rerender(<Timeline channelId="ch-1" channelName="产品研发" messages={[...initial, msg("e3"), msg("e4")]} now={0} />);
    expect(scroller.scrollTop).toBe(120);
    const jump = screen.getByRole("button", { name: /有新消息/ });
    fireEvent.click(jump);
    expect(scroller.scrollTop).toBe(1240);
    expect(screen.queryByRole("button", { name: /有新消息/ })).toBeNull();
  });

  test("viewport shrink from composer growth keeps a pinned timeline anchored at the bottom", () => {
    const list = [msg("e1"), msg("e2")];
    render(<Timeline channelId="ch-1" channelName="产品研发" messages={list} now={0} />);
    const scroller = screen.getByRole("region", { name: "产品研发 频道消息" });

    setScrollMetrics(scroller, { scrollTop: 800, clientHeight: 200, scrollHeight: 1000 });
    fireEvent.scroll(scroller);
    // Simulate composer growth shrinking clientHeight from 200 to 130 before scroll finishes.
    setScrollMetrics(scroller, { scrollTop: 800, clientHeight: 130, scrollHeight: 1000 });
    fireEvent.scroll(scroller);
    expect(scroller.scrollTop).toBe(1000);
  });

  test("channel switch resets scroll to the newest message and clears any unseen indicator", () => {
    const list = [msg("e1"), msg("e2")];
    const { rerender } = render(<Timeline channelId="ch-1" channelName="产品研发" messages={list} now={0} />);
    const scroller = screen.getByRole("region", { name: "产品研发 频道消息" });

    setScrollMetrics(scroller, { scrollTop: 50, clientHeight: 200, scrollHeight: 1000 });
    fireEvent.scroll(scroller);
    rerender(<Timeline channelId="ch-1" channelName="产品研发" messages={[...list, msg("e3")]} now={0} />);
    expect(screen.getByRole("button", { name: /有新消息/ })).toBeTruthy();

    setScrollMetrics(scroller, { scrollTop: 0, clientHeight: 200, scrollHeight: 900 });
    rerender(<Timeline channelId="ch-2" channelName="客户端体验" messages={[msg("c1")]} now={0} />);
    expect(scroller.scrollTop).toBe(900);
    expect(screen.queryByRole("button", { name: /有新消息/ })).toBeNull();
  });
});
