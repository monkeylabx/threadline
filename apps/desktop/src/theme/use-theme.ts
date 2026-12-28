import { useCallback, useEffect, useState } from "react";
import { applyTokens, scaleCustomProperties } from "../tokens.ts";
import {
  defaultThemePreference,
  findPreset,
  type ThemeMode,
  type ThemePreference,
  type ThemeSpec,
  type ThemeVariant,
} from "./catalog.ts";
import { clampContrast, loadThemePreference, parsePortableTheme, saveThemePreference, type ParseThemeResult } from "./codec.ts";
import { deriveThemeColors, paletteToCustomProperties } from "./derive.ts";

export interface SystemMediaSnapshot {
  readonly dark: boolean;
  readonly highContrast: boolean;
}

export interface ThemeController {
  readonly preference: ThemePreference;
  readonly activeVariant: ThemeVariant;
  readonly activeSpec: ThemeSpec;
  readonly highContrast: boolean;
  readonly setMode: (mode: ThemeMode) => void;
  readonly selectPreset: (id: string, variant?: ThemeVariant) => void;
  readonly updateCustom: (patch: Partial<Pick<ThemeSpec, "surface" | "ink" | "accent" | "contrast">>) => void;
  readonly importTheme: (raw: string) => ParseThemeResult;
  readonly resetActiveSlot: () => void;
}

export function readSystemMedia(matches: (query: string) => boolean): SystemMediaSnapshot {
  return {
    dark: matches("(prefers-color-scheme: dark)"),
    highContrast: matches("(prefers-contrast: more)"),
  };
}

export function resolveActiveVariant(mode: ThemeMode, systemDark: boolean): ThemeVariant {
  if (mode === "light" || mode === "dark") return mode;
  return systemDark ? "dark" : "light";
}

/** Applies the resolved user theme (or OS high-contrast tokens) synchronously to a root element. */
export function applyThemePreference(
  target: HTMLElement,
  preference: ThemePreference,
  media: SystemMediaSnapshot,
): ThemeVariant {
  const variant = resolveActiveVariant(preference.mode, media.dark);
  if (media.highContrast) {
    applyTokens(target, variant === "dark" ? "highContrastDark" : "highContrastLight");
    target.dataset["tlTheme"] = "high-contrast";
    return variant;
  }
  const spec = preference.slots[variant];
  const properties = { ...scaleCustomProperties(), ...paletteToCustomProperties(deriveThemeColors(spec)) };
  for (const [property, value] of Object.entries(properties)) {
    target.style.setProperty(property, value);
  }
  target.dataset["tlScheme"] = variant;
  target.dataset["tlTheme"] = spec.id;
  return variant;
}

function browserMediaSnapshot(): SystemMediaSnapshot {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return { dark: false, highContrast: false };
  }
  return readSystemMedia((query) => window.matchMedia(query).matches);
}

function useSystemMedia(): SystemMediaSnapshot {
  const [media, setMedia] = useState<SystemMediaSnapshot>(browserMediaSnapshot);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const contrastQuery = window.matchMedia("(prefers-contrast: more)");
    const sync = () => setMedia({ dark: darkQuery.matches, highContrast: contrastQuery.matches });
    darkQuery.addEventListener("change", sync);
    contrastQuery.addEventListener("change", sync);
    return () => {
      darkQuery.removeEventListener("change", sync);
      contrastQuery.removeEventListener("change", sync);
    };
  }, []);
  return media;
}

/** Manages persisted user theme preferences, live OS theme changes, and root CSS token application. */
export function useThemeController(storage?: Storage | null): ThemeController {
  const [preference, setPreference] = useState<ThemePreference>(() => loadThemePreference(storage));
  const media = useSystemMedia();
  const activeVariant = resolveActiveVariant(preference.mode, media.dark);
  const activeSpec = preference.slots[activeVariant];

  useEffect(() => {
    applyThemePreference(document.documentElement, preference, media);
  }, [preference, media]);

  const commit = useCallback((updater: (current: ThemePreference) => ThemePreference) => {
    setPreference((current) => {
      const next = updater(current);
      saveThemePreference(next, storage);
      return next;
    });
  }, [storage]);

  const setMode = useCallback((mode: ThemeMode) => commit((cur) => ({ ...cur, mode })), [commit]);
  const selectPreset = useCallback((id: string, variant?: ThemeVariant) => {
    const slotVariant = variant ?? activeVariant;
    const preset = findPreset(id, slotVariant);
    if (!preset) return;
    commit((cur) => ({ ...cur, slots: { ...cur.slots, [slotVariant]: preset } }));
  }, [activeVariant, commit]);

  const updateCustom = useCallback((patch: Partial<Pick<ThemeSpec, "surface" | "ink" | "accent" | "contrast">>) => {
    commit((cur) => {
      const slot = cur.slots[activeVariant];
      const contrast = patch.contrast === undefined ? slot.contrast : clampContrast(patch.contrast, slot.contrast);
      const nextSlot: ThemeSpec = {
        ...slot,
        id: "custom",
        neutral: false,
        surface: patch.surface ?? slot.surface,
        ink: patch.ink ?? slot.ink,
        accent: patch.accent ?? slot.accent,
        contrast,
      };
      return { ...cur, slots: { ...cur.slots, [activeVariant]: nextSlot } };
    });
  }, [activeVariant, commit]);

  const importTheme = useCallback((raw: string): ParseThemeResult => {
    const result = parsePortableTheme(raw, activeVariant);
    if (!result.ok) return result;
    commit((cur) => ({ mode: result.spec.variant, slots: { ...cur.slots, [result.spec.variant]: result.spec } }));
    return result;
  }, [activeVariant, commit]);

  const resetActiveSlot = useCallback(() => {
    const fallback = defaultThemePreference().slots[activeVariant];
    commit((cur) => ({ ...cur, slots: { ...cur.slots, [activeVariant]: fallback } }));
  }, [activeVariant, commit]);

  return { preference, activeVariant, activeSpec, highContrast: media.highContrast, setMode, selectPreset, updateCustom, importTheme, resetActiveSlot };
}
