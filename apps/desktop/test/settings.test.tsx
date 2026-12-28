import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, test } from "vitest";
import { FixtureRepository } from "../src/repository.ts";
import { Shell } from "../src/shell/Shell.tsx";
import type { WindowChromeSource } from "../src/shell/window-chrome.ts";
import type { ThemeLocale } from "../src/theme/catalog.ts";

afterEach(cleanup);

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => { data.clear(); },
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); },
  };
}

async function openShell(options: { locale?: ThemeLocale; storage?: Storage; chrome?: WindowChromeSource } = {}) {
  const storage = options.storage ?? createMemoryStorage();
  const rendered = render(
    <Shell
      repository={new FixtureRepository({ autoCommit: false })}
      locale={options.locale ?? "zh-CN"}
      themeStorage={storage}
      chrome={options.chrome}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "产品研发" });
  return { ...rendered, storage };
}

describe("dedicated in-app Settings view", () => {
  test("switches cleanly between messaging and full-window Settings with minimal presets and persistence", async () => {
    const storage = createMemoryStorage();
    const { container, unmount } = await openShell({ storage });

    fireEvent.click(screen.getByRole("button", { name: /林嘉/ }));

    // Dedicated full-window Settings view replaces messaging without a floating popover dialog.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "外观" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "返回应用" }));

    // Minimal option set: no raw color pickers, contrast sliders, or theme-string inputs.
    expect(container.querySelector('input[type="color"]')).toBeNull();
    expect(container.querySelector('input[type="range"]')).toBeNull();
    expect(container.querySelector('input[type="text"]')).toBeNull();

    // Independent light and dark curated slots (4 presets each).
    const lightGroup = screen.getByRole("group", { name: "浅色主题" });
    expect(within(lightGroup).getAllByRole("button")).toHaveLength(4);
    fireEvent.click(within(lightGroup).getByRole("button", { name: "暖纸陶土" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("parchment");

    fireEvent.click(screen.getByRole("button", { name: "暗色" }));
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("charcoal");

    const darkGroup = screen.getByRole("group", { name: "暗色主题" });
    expect(within(darkGroup).getAllByRole("button")).toHaveLength(4);
    fireEvent.click(within(darkGroup).getByRole("button", { name: "深林薄荷" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");

    // Switching back to light keeps the chosen light preset intact.
    fireEvent.click(screen.getByRole("button", { name: "浅色" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("parchment");
    fireEvent.click(screen.getByRole("button", { name: "暗色" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");

    // Escape exits Settings cleanly back to the active channel and restores focus to the user row.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("heading", { level: 1, name: "产品研发" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /林嘉/ }));

    // Remounting restores persisted dark mode and preset.
    unmount();
    await openShell({ storage });
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");
  });

  test("supports Cmd+,, Back button, Cmd+K single Settings entry, and layered Escape from Cmd+K", async () => {
    await openShell();

    // Cmd+, opens Settings; Back button exits.
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    expect(screen.getByRole("heading", { level: 1, name: "外观" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回应用" }));
    expect(screen.getByRole("heading", { level: 1, name: "产品研发" })).toBeTruthy();

    // Cmd+K exposes a single clean Settings shortcut (not a long list of individual themes).
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const switcher = screen.getByRole("dialog", { name: "快速跳转" });
    const search = within(switcher).getByRole("searchbox", { name: "搜索频道" });
    fireEvent.change(search, { target: { value: "外观" } });
    const actionButtons = within(switcher).getAllByRole("button");
    expect(actionButtons).toHaveLength(1);
    fireEvent.click(actionButtons[0]!);
    expect(screen.getByRole("heading", { level: 1, name: "外观" })).toBeTruthy();

    // Opening Cmd+K on top of Settings: first Escape closes Cmd+K only; second Escape exits Settings.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const nestedSwitcher = screen.getByRole("dialog", { name: "快速跳转" });
    fireEvent.keyDown(nestedSwitcher, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "外观" })).toBeTruthy();

    // Picking a channel in Cmd+K jumps straight back to Messaging on that channel.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const jumpSwitcher = screen.getByRole("dialog", { name: "快速跳转" });
    fireEvent.click(within(jumpSwitcher).getByRole("button", { name: /客户端体验/ }));
    expect(screen.getByRole("heading", { level: 1, name: "客户端体验" })).toBeTruthy();
  });

  test("adapts Settings sidebar chrome for non-macOS/fullscreen hosts and renders English copy cleanly", async () => {
    const nonMac: WindowChromeSource = {
      isMac: false,
      isFullscreen: () => Promise.resolve(true),
      subscribeResize: () => Promise.resolve(() => undefined),
    };
    const { container } = await openShell({ locale: "en", chrome: nonMac });
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });

    expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to app" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Linen Sage" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Forest Mist" })).toBeTruthy();
    expect(container.querySelector(".tl-settings-back-wrap.is-merged")).not.toBeNull();
    expect(container.querySelector(".tl-traffic-gutter")).toBeNull();

    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });
});
