import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { FixtureRepository, type Channel } from "../src/repository.ts";
import { clampQuickIndex, filterQuickChannels, stepQuickIndex } from "../src/shell/quick-switcher.ts";
import { Shell } from "../src/shell/Shell.tsx";

afterEach(cleanup);

const SAMPLE_CHANNELS: readonly Channel[] = [
  { channelId: "c1", name: "产品研发", memberCount: 18, unread: 0 },
  { channelId: "c2", name: "客户端体验", memberCount: 9, unread: 4 },
  { channelId: "c3", name: "Alpha Ops", memberCount: 6, unread: 0 },
];

async function openShell() {
  render(<Shell repository={new FixtureRepository({ autoCommit: false })} />);
  await screen.findByRole("heading", { level: 1, name: "产品研发" });
}

describe("quick-switcher pure helpers", () => {
  test("filters channels case-insensitively with whitespace trimming", () => {
    expect(filterQuickChannels(SAMPLE_CHANNELS, "   ")).toEqual(SAMPLE_CHANNELS);
    expect(filterQuickChannels(SAMPLE_CHANNELS, " alpha ").map((item) => item.channelId)).toEqual(["c3"]);
    expect(filterQuickChannels(SAMPLE_CHANNELS, "客户端").map((item) => item.channelId)).toEqual(["c2"]);
    expect(filterQuickChannels(SAMPLE_CHANNELS, "不存在")).toEqual([]);
  });

  test("clamps and wraps keyboard selection across boundaries and empty lists", () => {
    expect(clampQuickIndex(0, 0)).toBe(-1);
    expect(clampQuickIndex(-3, 3)).toBe(0);
    expect(clampQuickIndex(9, 3)).toBe(2);
    expect(stepQuickIndex(0, -1, 3)).toBe(2);
    expect(stepQuickIndex(2, 1, 3)).toBe(0);
    expect(stepQuickIndex(0, 1, 0)).toBe(-1);
  });
});

describe("Scheme C floating quick switcher", () => {
  test("uses minimal transparent topbar icon and leaves sidebar list untouched while filtering", async () => {
    await openShell();
    expect(document.querySelector(".tl-search-chip")).toBeNull();
    expect(document.querySelector(".tl-search-wrap")).toBeNull();

    const trigger = screen.getByRole("button", { name: "打开快速搜索" });
    expect(trigger.classList.contains("tl-icon-btn")).toBe(true);
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "快速跳转" });
    const search = within(dialog).getByRole("searchbox", { name: "搜索频道" });
    expect(document.activeElement).toBe(search);

    fireEvent.change(search, { target: { value: " 客户端 " } });
    expect(within(dialog).queryByRole("button", { name: /产品研发/ })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "频道导航" })).getByRole("button", { name: "产品研发" })).toBeTruthy();

    fireEvent.change(search, { target: { value: "不存在" } });
    expect(within(dialog).getByText("没有匹配的频道")).toBeTruthy();

    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("supports Cmd+K/Ctrl+K toggle, arrow navigation, Enter jump, IME guard, and scrim dismissal", async () => {
    await openShell();
    const composer = screen.getByRole("textbox", { name: /发消息到 产品研发/ });
    composer.focus();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const search = screen.getByRole("searchbox", { name: "搜索频道" });
    expect(document.activeElement).toBe(search);

    // IME composition keys must not move selection or trigger jump.
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(screen.getByRole("dialog", { name: "快速跳转" })).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter", keyCode: 229 });
    expect(screen.getByRole("dialog", { name: "快速跳转" })).toBeTruthy();

    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
    await screen.findByRole("heading", { level: 1, name: "客户端体验" });

    // Ctrl+K opens and second Ctrl+K toggles closed.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "快速跳转" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();

    // Clicking scrim dismisses; clicking inside dialog keeps it open.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const dialog = screen.getByRole("dialog", { name: "快速跳转" });
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole("dialog", { name: "快速跳转" })).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId("quick-switcher-scrim"));
    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
  });

  test("works while sidebar is collapsed without force-expanding it", async () => {
    await openShell();
    fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(screen.queryByRole("navigation", { name: "频道导航" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "打开快速搜索" }));
    expect(screen.queryByRole("navigation", { name: "频道导航" })).toBeNull();
    const dialog = screen.getByRole("dialog", { name: "快速跳转" });
    fireEvent.click(within(dialog).getByRole("button", { name: /安全与合规/ }));

    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "频道导航" })).toBeNull();
    await screen.findByRole("heading", { level: 1, name: "安全与合规" });
  });

  test("Enter selection after clicking search button does not bounce focus back to reopen dialog", async () => {
    await openShell();
    const trigger = screen.getByRole("button", { name: "打开快速搜索" });
    trigger.focus();
    fireEvent.click(trigger);

    const search = screen.getByRole("searchbox", { name: "搜索频道" });
    fireEvent.change(search, { target: { value: "安全" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
    expect(document.activeElement).not.toBe(trigger);
    await screen.findByRole("heading", { level: 1, name: "安全与合规" });
  });
});
