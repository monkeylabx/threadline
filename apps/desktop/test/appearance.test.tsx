import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, test } from "vitest";
import { FixtureRepository } from "../src/repository.ts";
import { Shell } from "../src/shell/Shell.tsx";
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

async function openShell(options: { locale?: ThemeLocale; storage?: Storage } = {}) {
  const storage = options.storage ?? createMemoryStorage();
  const rendered = render(
    <Shell
      repository={new FixtureRepository({ autoCommit: false })}
      locale={options.locale ?? "zh-CN"}
      themeStorage={storage}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "产品研发" });
  return { ...rendered, storage };
}

describe("user-customizable Appearance & Theme popover", () => {
  test("opens from bottom-left user row or Cmd+,, switches independent slots, persists, and restores focus", async () => {
    const storage = createMemoryStorage();
    const { unmount } = await openShell({ storage });

    const userTrigger = screen.getByRole("button", { name: /林嘉/ });
    userTrigger.focus();
    fireEvent.click(userTrigger);

    const dialog = screen.getByRole("dialog", { name: "外观与主题" });
    fireEvent.click(within(dialog).getByRole("button", { name: "暗色" }));
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("charcoal");

    fireEvent.click(within(dialog).getByRole("button", { name: "深林薄荷" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");

    // Switching to light picks the light slot independently without overwriting dark.
    fireEvent.click(within(dialog).getByRole("button", { name: "浅色" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("linen");
    fireEvent.click(within(dialog).getByRole("button", { name: "暖纸陶土" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("parchment");

    // Switching back to dark preserves the user's chosen dark preset.
    fireEvent.click(within(dialog).getByRole("button", { name: "暗色" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");

    // Escape closes dialog and restores focus to user trigger.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "外观与主题" })).toBeNull();
    expect(document.activeElement).toBe(userTrigger);

    // Remounting with the same storage restores both persisted mode and preset.
    unmount();
    await openShell({ storage });
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");

    // Cmd+, toggles Appearance dialog open and closed.
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    expect(screen.getByRole("dialog", { name: "外观与主题" })).toBeTruthy();
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "外观与主题" })).toBeNull();
  });

  test("customizes colors, imports codex-theme-v1 strings, rejects bad input, and resets slot", async () => {
    await openShell();
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    const dialog = screen.getByRole("dialog", { name: "外观与主题" });
    fireEvent.click(within(dialog).getByRole("button", { name: /自定义微调与导入/ }));

    const importInput = within(dialog).getByPlaceholderText(/codex-theme-v1/);
    fireEvent.change(importInput, { target: { value: "broken" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "导入" }));
    expect(within(dialog).getByRole("status").textContent).toContain("格式无效");
    expect(document.documentElement.dataset["tlTheme"]).toBe("linen");

    fireEvent.change(importInput, {
      target: { value: 'codex-theme-v1:{"codeThemeId":"custom","variant":"dark","theme":{"surface":"#101820","ink":"#eef4f8","accent":"#56b6c2","contrast":60}}' },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "导入" }));
    expect(within(dialog).getByRole("status").textContent).toContain("已应用");
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("custom");
    expect(document.documentElement.style.getPropertyValue("--tl-color-canvas")).toBe("#101820");

    fireEvent.click(within(dialog).getByRole("button", { name: "恢复默认" }));
    expect(document.documentElement.dataset["tlTheme"]).toBe("charcoal");

    // Clicking scrim dismisses dialog.
    fireEvent.mouseDown(screen.getByTestId("appearance-scrim"));
    expect(screen.queryByRole("dialog", { name: "外观与主题" })).toBeNull();
  });

  test("renders full English localization and exposes theme commands inside Cmd+K quick switcher", async () => {
    await openShell({ locale: "en" });
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    const dialog = screen.getByRole("dialog", { name: "Appearance and themes" });
    expect(within(dialog).getByRole("button", { name: "Linen Sage" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Forest Mist" })).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const switcher = screen.getByRole("dialog", { name: "快速跳转" });
    const search = within(switcher).getByRole("searchbox", { name: "搜索频道" });
    fireEvent.change(search, { target: { value: "深林" } });
    fireEvent.click(within(switcher).getByRole("button", { name: /Deep Pine/ }));
    expect(document.documentElement.dataset["tlScheme"]).toBe("dark");
    expect(document.documentElement.dataset["tlTheme"]).toBe("pine");
  });

  test("axe reports zero WCAG 2.1 AA violations with Appearance dialog expanded", async () => {
    const { container } = await openShell();
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    const dialog = screen.getByRole("dialog", { name: "外观与主题" });
    fireEvent.click(within(dialog).getByRole("button", { name: /自定义微调与导入/ }));
    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });
});
