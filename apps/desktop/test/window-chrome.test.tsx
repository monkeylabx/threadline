import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, test } from "vitest";
import { FixtureRepository } from "../src/repository.ts";
import { Shell } from "../src/shell/Shell.tsx";
import { isMacHost, type WindowChromeSource } from "../src/shell/window-chrome.ts";

afterEach(cleanup);

function createFakeChrome(initial: { isMac: boolean; fullscreen?: boolean }) {
  let fullscreen = initial.fullscreen ?? false;
  let listener: (() => void) | null = null;
  let unlistenCalls = 0;
  let fullscreenCalls = 0;
  const source: WindowChromeSource = {
    isMac: initial.isMac,
    isFullscreen: async () => {
      fullscreenCalls += 1;
      return fullscreen;
    },
    subscribeResize: async (onResize) => {
      listener = onResize;
      return () => {
        unlistenCalls += 1;
        if (listener === onResize) listener = null;
      };
    },
  };
  return {
    source,
    setFullscreen: async (next: boolean) => {
      fullscreen = next;
      await act(async () => {
        listener?.();
        await Promise.resolve();
      });
    },
    counts: () => ({ unlistenCalls, fullscreenCalls }),
  };
}

describe("macOS overlay traffic-light detection", () => {
  test("recognizes macOS hosts from platform or userAgent and rejects non-macOS hosts", () => {
    expect(isMacHost("MacIntel", "")).toBe(true);
    expect(isMacHost("", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(true);
    expect(isMacHost("Win32", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
    expect(isMacHost("Linux x86_64", "Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
    expect(isMacHost("", "")).toBe(false);
  });
});

describe("Scheme 2 fullscreen adaptive titlebar chrome", () => {
  test("merges sidebar tools into the org row in macOS native fullscreen and restores on exit", async () => {
    const fake = createFakeChrome({ isMac: true, fullscreen: false });
    const { container, unmount } = render(<Shell repository={new FixtureRepository({ autoCommit: false })} chrome={fake.source} />);
    await screen.findByRole("heading", { level: 1, name: "产品研发" });

    // Windowed macOS: 2-row header with traffic-light gutter.
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("visible");
    expect(container.querySelector(".tl-sidebar-top")).not.toBeNull();
    expect(container.querySelector(".tl-traffic-gutter")).not.toBeNull();
    expect(container.querySelector(".tl-org-wrap.is-merged")).toBeNull();

    // Enter macOS native fullscreen: collapses 44px topbar and merges search + collapse beside org name.
    await fake.setFullscreen(true);
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("hidden");
    expect(container.querySelector(".tl-sidebar-top")).toBeNull();
    expect(container.querySelector(".tl-traffic-gutter")).toBeNull();
    expect(container.querySelector(".tl-org-wrap.is-merged")).not.toBeNull();
    expect(screen.getByRole("button", { name: "打开快速搜索" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "收起侧栏" })).toBeTruthy();

    // Collapsed sidebar in fullscreen omits the 64px traffic-light gutter.
    fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(container.querySelector(".tl-collapsed-lead")).not.toBeNull();
    expect(container.querySelector(".tl-traffic-gutter")).toBeNull();

    // Exit fullscreen while collapsed: traffic-light gutter returns before expand + search controls.
    await fake.setFullscreen(false);
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("visible");
    expect(container.querySelector(".tl-collapsed-lead .tl-traffic-gutter")).not.toBeNull();

    // Restore sidebar: 2-row header returns.
    fireEvent.click(screen.getByRole("button", { name: "展开侧栏" }));
    expect(container.querySelector(".tl-sidebar-top")).not.toBeNull();
    expect(container.querySelector(".tl-org-wrap.is-merged")).toBeNull();

    unmount();
    expect(fake.counts().unlistenCalls).toBe(1);
  });

  test("non-macOS hosts render merged single-row header immediately without subscribing", async () => {
    const fake = createFakeChrome({ isMac: false, fullscreen: false });
    const { container } = render(<Shell repository={new FixtureRepository({ autoCommit: false })} chrome={fake.source} />);
    await screen.findByRole("heading", { level: 1, name: "产品研发" });

    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("hidden");
    expect(container.querySelector(".tl-sidebar-top")).toBeNull();
    expect(container.querySelector(".tl-org-wrap.is-merged")).not.toBeNull();
    expect(fake.counts().fullscreenCalls).toBe(0);
  });

  test("ignores stale out-of-order fullscreen query responses and recovers on IPC rejection", async () => {
    const pending: Array<(value: boolean) => void> = [];
    let listener: (() => void) | null = null;
    const source: WindowChromeSource = {
      isMac: true,
      isFullscreen: () => new Promise<boolean>((resolve) => { pending.push(resolve); }),
      subscribeResize: async (onResize) => { listener = onResize; return () => undefined; },
    };
    render(<Shell repository={new FixtureRepository({ autoCommit: false })} chrome={source} />);
    await screen.findByRole("heading", { level: 1, name: "产品研发" });

    // Trigger a newer resize query before the first query resolves.
    await act(async () => {
      listener?.();
      await Promise.resolve();
    });
    expect(pending.length).toBe(2);

    // Newer response resolves true (fullscreen), then stale first response resolves false.
    await act(async () => {
      pending[1]?.(true);
      await Promise.resolve();
    });
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("hidden");
    await act(async () => {
      pending[0]?.(false);
      await Promise.resolve();
    });
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("hidden");

    cleanup();
    const failing: WindowChromeSource = {
      isMac: true,
      isFullscreen: () => Promise.reject(new Error("window unavailable")),
      subscribeResize: () => Promise.reject(new Error("listener unavailable")),
    };
    render(<Shell repository={new FixtureRepository({ autoCommit: false })} chrome={failing} />);
    await screen.findByRole("heading", { level: 1, name: "产品研发" });
    expect(screen.getByRole("main").getAttribute("data-traffic-lights")).toBe("visible");
  });

  test("merged fullscreen header meets WCAG 2.1 AA with zero axe violations", async () => {
    const fake = createFakeChrome({ isMac: true, fullscreen: true });
    const { container } = render(<Shell repository={new FixtureRepository({ autoCommit: false })} chrome={fake.source} />);
    await screen.findByRole("heading", { level: 1, name: "产品研发" });

    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });
});
