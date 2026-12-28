import {
  defaultThemePreference,
  findPreset,
  type ThemeMode,
  type ThemePreference,
  type ThemeSpec,
  type ThemeVariant,
} from "./catalog.ts";

export const THEME_STORAGE_KEY = "threadline.desktop.theme.v1";

const VALID_MODES = new Set<ThemeMode>(["system", "light", "dark"]);

/** Hydrates either a preset ID string or a legacy v1 slot object (`{ id }`) into a valid preset. */
function hydrateSlot(raw: unknown, variant: ThemeVariant, fallback: ThemeSpec): ThemeSpec {
  const id = typeof raw === "string"
    ? raw
    : raw && typeof raw === "object" && typeof (raw as Record<string, unknown>)["id"] === "string"
      ? ((raw as Record<string, unknown>)["id"] as string)
      : "";
  return findPreset(id, variant) ?? fallback;
}

export function loadThemePreference(storage?: Pick<Storage, "getItem"> | null): ThemePreference {
  const fallback = defaultThemePreference();
  const target = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
  if (!target) return fallback;
  try {
    const raw = target.getItem(THEME_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const mode = VALID_MODES.has(parsed["mode"] as ThemeMode) ? (parsed["mode"] as ThemeMode) : fallback.mode;
    const slots = (parsed["slots"] && typeof parsed["slots"] === "object" ? parsed["slots"] : {}) as Record<string, unknown>;
    return {
      mode,
      slots: {
        light: hydrateSlot(slots["light"], "light", fallback.slots.light),
        dark: hydrateSlot(slots["dark"], "dark", fallback.slots.dark),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveThemePreference(preference: ThemePreference, storage?: Pick<Storage, "setItem"> | null): void {
  const target = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
  if (!target) return;
  const payload = {
    mode: preference.mode,
    slots: {
      light: preference.slots.light.id,
      dark: preference.slots.dark.id,
    },
  };
  try {
    target.setItem(THEME_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Private browsing or quota limits must never block messaging UI.
  }
}
