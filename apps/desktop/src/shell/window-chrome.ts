import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useMemo, useState } from "react";

export interface WindowChromeSource {
  readonly isMac: boolean;
  readonly isFullscreen: () => Promise<boolean>;
  readonly subscribeResize: (onResize: () => void) => Promise<() => void>;
}

/** Detects macOS hosts where Tauri renders left-side overlay traffic lights. */
export function isMacHost(platform: string, userAgent: string): boolean {
  return /mac/i.test(platform) || /macintosh|mac os x/i.test(userAgent);
}

/** Builds the default chrome source: Tauri native window events when hosted, document fullscreen in browser dev. */
export function createDefaultChromeSource(): WindowChromeSource {
  const nav = typeof navigator === "undefined" ? { platform: "", userAgent: "" } : navigator;
  const isMac = isMacHost(nav.platform ?? "", nav.userAgent ?? "");
  if (isTauri()) {
    const win = getCurrentWindow();
    return {
      isMac,
      isFullscreen: () => win.isFullscreen(),
      subscribeResize: (onResize) => win.onResized(onResize),
    };
  }
  return {
    isMac,
    isFullscreen: () => Promise.resolve(typeof document !== "undefined" && document.fullscreenElement !== null),
    subscribeResize: (onResize) => {
      if (typeof document === "undefined") return Promise.resolve(() => undefined);
      document.addEventListener("fullscreenchange", onResize);
      return Promise.resolve(() => document.removeEventListener("fullscreenchange", onResize));
    },
  };
}

/** Tracks whether macOS overlay traffic lights occupy the top-left window corner. */
export function useTrafficLightsVisible(source?: WindowChromeSource): boolean {
  const chrome = useMemo(() => source ?? createDefaultChromeSource(), [source]);
  const [visible, setVisible] = useState(chrome.isMac);

  useEffect(() => {
    setVisible(chrome.isMac);
    if (!chrome.isMac) return;
    let cancelled = false;
    let generation = 0;
    let unlisten: (() => void) | null = null;

    const sync = () => {
      const sequence = ++generation;
      void chrome.isFullscreen()
        .then((fullscreen) => { if (!cancelled && sequence === generation) setVisible(!fullscreen); })
        .catch(() => { if (!cancelled && sequence === generation) setVisible(true); });
    };

    sync();
    void chrome.subscribeResize(sync)
      .then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [chrome]);

  return visible;
}
