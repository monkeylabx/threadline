import { describe, expect, test } from "vitest";
import { contrastRatio } from "../src/contrast.ts";
import {
  ALL_PRESETS,
  DARK_PRESETS,
  defaultThemePreference,
  getThemeCopy,
  LIGHT_PRESETS,
  resolveThemeLocale,
  type ThemeSpec,
} from "../src/theme/catalog.ts";
import { loadThemePreference, saveThemePreference, THEME_STORAGE_KEY } from "../src/theme/codec.ts";
import { deriveThemeColors, ensureContrast } from "../src/theme/derive.ts";
import { applyThemePreference } from "../src/theme/use-theme.ts";

describe("curated theme presets and WCAG contrast guardrails", () => {
  test("all 4 light and 4 dark presets meet WCAG 2.1 AA contrast across core pairs", () => {
    expect(LIGHT_PRESETS).toHaveLength(4);
    expect(DARK_PRESETS).toHaveLength(4);
    for (const preset of ALL_PRESETS) {
      const c = deriveThemeColors(preset);
      const pairs: ReadonlyArray<readonly [string, string, string, number]> = [
        ["textPrimary/canvas", c.textPrimary, c.canvas, 4.5],
        ["textSecondary/canvas", c.textSecondary, c.canvas, 4.5],
        ["textMuted/navigationSurface", c.textMuted, c.navigationSurface, 4.5],
        ["accent/canvas", c.accent, c.canvas, 4.5],
        ["onAccent/accent", c.onAccent, c.accent, 4.5],
        ["navigationAccent/navigationSurface", c.navigationAccent, c.navigationSurface, 4.5],
        ["scopeText/scopeSurface", c.scopeText, c.scopeSurface, 4.5],
        ["controlSelectedText/controlSelectedSurface", c.controlSelectedText, c.controlSelectedSurface, 4.5],
        ["textPrimary/unreadSurface", c.textPrimary, c.unreadSurface, 4.5],
        ["focusRing/canvas", c.focusRing, c.canvas, 3],
      ];
      const failures = pairs
        .map(([label, fg, bg, min]) => ({ label, min, ratio: contrastRatio(fg, bg) }))
        .filter((item) => item.ratio < item.min)
        .map((item) => `${preset.id} ${item.label}: ${item.ratio.toFixed(2)} < ${item.min}`);
      expect(failures).toEqual([]);
    }
  });

  test("low-contrast colors are automatically nudged to readable contrast", () => {
    const harsh: ThemeSpec = {
      id: "custom",
      variant: "light",
      surface: "#ffffff",
      ink: "#cccccc",
      accent: "#ffff00",
      contrast: 50,
    };
    const palette = deriveThemeColors(harsh);
    expect(contrastRatio(palette.textPrimary, palette.canvas)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(palette.accent, palette.canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(palette.onAccent, palette.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(ensureContrast("#222222", "#171717", 4.5, "#ffffff"), "#171717")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("bilingual localization and naming", () => {
  test("zh-CN and en dictionaries cover every preset with clean brand-independent names", () => {
    expect(resolveThemeLocale("en-US")).toBe("en");
    expect(resolveThemeLocale("zh-CN")).toBe("zh-CN");
    expect(resolveThemeLocale("ja-JP")).toBe("zh-CN");

    const forbidden = /\b(codex|teamily|notion|tokyo|linear|catppuccin|proof)\b/i;
    for (const locale of ["zh-CN", "en"] as const) {
      const copy = getThemeCopy(locale);
      for (const preset of ALL_PRESETS) {
        const label = copy.presets[preset.id];
        expect(label, `${locale} missing preset ${preset.id}`).toBeTruthy();
        expect(label!.name).not.toMatch(forbidden);
        expect(label!.description).not.toMatch(forbidden);
      }
    }
  });
});

describe("preset-only theme persistence and accessibility override", () => {
  test("persists preset IDs, migrates legacy v1 object slots, and falls back safely on retired or corrupt data", () => {
    const store = new Map<string, string>();
    const memoryStorage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, value); },
    };

    const pref = {
      mode: "dark" as const,
      slots: { light: LIGHT_PRESETS[3]!, dark: DARK_PRESETS[2]! },
    };
    saveThemePreference(pref, memoryStorage);
    expect(JSON.parse(store.get(THEME_STORAGE_KEY)!)).toEqual({
      mode: "dark",
      slots: { light: "parchment", dark: "midnight" },
    });
    expect(loadThemePreference(memoryStorage)).toEqual(pref);

    // Legacy v1 object-shaped slots migrate seamlessly when the ID is still curated.
    store.set(
      THEME_STORAGE_KEY,
      JSON.stringify({
        mode: "light",
        slots: {
          light: { id: "mist", variant: "light", surface: "#ffffff", ink: "#111f18", accent: "#0f7a52", contrast: 48 },
          dark: { id: "pine", variant: "dark", surface: "#111614", ink: "#ecf3ef", accent: "#a8e6c3", contrast: 52 },
        },
      }),
    );
    expect(loadThemePreference(memoryStorage)).toEqual({
      mode: "light",
      slots: { light: LIGHT_PRESETS[1]!, dark: DARK_PRESETS[1]! },
    });

    // Retired or custom IDs fall back cleanly to default presets.
    store.set(
      THEME_STORAGE_KEY,
      JSON.stringify({ mode: "system", slots: { light: { id: "custom" }, dark: { id: "dusk" } } }),
    );
    expect(loadThemePreference(memoryStorage)).toEqual(defaultThemePreference());

    store.set(THEME_STORAGE_KEY, "{broken json");
    expect(loadThemePreference(memoryStorage)).toEqual(defaultThemePreference());

    const throwing: Pick<Storage, "getItem" | "setItem"> = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("quota"); },
    };
    expect(() => saveThemePreference(pref, throwing)).not.toThrow();
    expect(loadThemePreference(throwing)).toEqual(defaultThemePreference());
  });

  test("high-contrast OS preference overrides custom themes to preserve accessibility", () => {
    const target = document.createElement("div");
    applyThemePreference(target, defaultThemePreference(), { dark: true, highContrast: true });
    expect(target.dataset["tlScheme"]).toBe("highContrastDark");
    expect(target.dataset["tlTheme"]).toBe("high-contrast");

    applyThemePreference(target, defaultThemePreference(), { dark: false, highContrast: false });
    expect(target.dataset["tlScheme"]).toBe("light");
    expect(target.dataset["tlTheme"]).toBe("linen");
    expect(target.style.getPropertyValue("--tl-color-canvas")).toBe("#f5f3ed");
  });
});
