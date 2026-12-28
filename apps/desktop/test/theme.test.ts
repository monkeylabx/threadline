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
import {
  loadThemePreference,
  parsePortableTheme,
  saveThemePreference,
  serializePortableTheme,
  THEME_STORAGE_KEY,
} from "../src/theme/codec.ts";
import { deriveThemeColors, ensureContrast } from "../src/theme/derive.ts";
import { applyThemePreference } from "../src/theme/use-theme.ts";

const USER_PROOF_CODEX_STRING =
  'codex-theme-v1:{"codeThemeId":"proof","theme":{"accent":"#3d755d","accentSource":"custom","contrast":45,"fonts":{"code":null,"ui":null},"ink":"#2f312d","opaqueWindows":false,"semanticColors":{"diffAdded":"#3d755d","diffRemoved":"#ba2623","skill":"#924ff7"},"surface":"#f5f3ed"},"variant":"light"}';

describe("theme presets and WCAG contrast guardrails", () => {
  test("every built-in light and dark preset meets WCAG 2.1 AA contrast across core pairs", () => {
    expect(LIGHT_PRESETS).toHaveLength(5);
    expect(DARK_PRESETS).toHaveLength(5);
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

  test("extreme low-contrast custom colors are automatically nudged to readable contrast", () => {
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
        expect(label!.shortName).not.toMatch(forbidden);
        expect(label!.description).not.toMatch(forbidden);
      }
    }
  });
});

describe("portable theme codec and persistence", () => {
  test("imports verbatim codex-theme-v1 strings, clamps contrast, and round-trips cleanly", () => {
    const imported = parsePortableTheme(USER_PROOF_CODEX_STRING, "dark");
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.spec).toMatchObject({
      id: "custom",
      variant: "light",
      surface: "#f5f3ed",
      ink: "#2f312d",
      accent: "#3d755d",
      contrast: 45,
      semanticColors: { diffAdded: "#3d755d", diffRemoved: "#ba2623", skill: "#924ff7" },
    });

    const serialized = serializePortableTheme(imported.spec);
    expect(serialized.startsWith("threadline-theme-v1:")).toBe(true);
    const roundTripped = parsePortableTheme(serialized, "dark");
    expect(roundTripped).toEqual(imported);

    const clamped = parsePortableTheme('{"surface":"#101010","ink":"#f0f0f0","accent":"#55aaee","contrast":999}', "dark");
    expect(clamped.ok && clamped.spec.contrast).toBe(90);
  });

  test("rejects malformed JSON and invalid hex strings safely", () => {
    expect(parsePortableTheme("not-json", "dark")).toEqual({ ok: false, reason: "invalid-json" });
    expect(parsePortableTheme("codex-theme-v1:123", "dark")).toEqual({ ok: false, reason: "invalid-json" });
    expect(parsePortableTheme('{"surface":"#fff","ink":"#000000","accent":"#123456"}', "light")).toEqual({
      ok: false,
      reason: "invalid-colors",
    });
    expect(parsePortableTheme('{"surface":"red","ink":"#000000","accent":"#123456"}', "light")).toEqual({
      ok: false,
      reason: "invalid-colors",
    });
  });

  test("persists independent light/dark slots and recovers from corrupt or throwing storage", () => {
    const store = new Map<string, string>();
    const memoryStorage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, value); },
    };
    const pref = {
      mode: "dark" as const,
      slots: { light: LIGHT_PRESETS[3]!, dark: DARK_PRESETS[4]! },
    };
    saveThemePreference(pref, memoryStorage);
    expect(loadThemePreference(memoryStorage)).toEqual(pref);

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
