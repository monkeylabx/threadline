import {
  defaultThemePreference,
  findPreset,
  type ThemeMode,
  type ThemePreference,
  type ThemeSemanticColors,
  type ThemeSpec,
  type ThemeVariant,
} from "./catalog.ts";

export const THEME_STORAGE_KEY = "threadline.desktop.theme.v1";

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_MODES = new Set<ThemeMode>(["system", "light", "dark"]);
const VALID_VARIANTS = new Set<ThemeVariant>(["light", "dark"]);

export type ParseThemeResult =
  | { readonly ok: true; readonly spec: ThemeSpec }
  | { readonly ok: false; readonly reason: "invalid-json" | "invalid-colors" };

export function clampContrast(value: unknown, fallback = 50): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(20, Math.min(90, Math.round(value)));
}

function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function parseSemanticColors(raw: unknown): ThemeSemanticColors | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const diffAdded = normalizeHex(record["diffAdded"]) ?? undefined;
  const diffRemoved = normalizeHex(record["diffRemoved"]) ?? undefined;
  const skill = normalizeHex(record["skill"]) ?? undefined;
  if (!diffAdded && !diffRemoved && !skill) return undefined;
  return { ...(diffAdded ? { diffAdded } : {}), ...(diffRemoved ? { diffRemoved } : {}), ...(skill ? { skill } : {}) };
}

/** Parses portable `threadline-theme-v1:{...}` or `codex-theme-v1:{...}` strings safely. */
export function parsePortableTheme(input: string, fallbackVariant: ThemeVariant): ParseThemeResult {
  const stripped = input.trim().replace(/^(?:codex|threadline)-theme-v1:/i, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, reason: "invalid-json" };
  const root = parsed as Record<string, unknown>;
  const body = (root["theme"] && typeof root["theme"] === "object" ? root["theme"] : root) as Record<string, unknown>;
  const surface = normalizeHex(body["surface"]);
  const ink = normalizeHex(body["ink"]);
  const accent = normalizeHex(body["accent"]);
  if (!surface || !ink || !accent) return { ok: false, reason: "invalid-colors" };

  const variant = VALID_VARIANTS.has(root["variant"] as ThemeVariant) ? (root["variant"] as ThemeVariant) : fallbackVariant;
  const semanticColors = parseSemanticColors(body["semanticColors"]);
  return {
    ok: true,
    spec: {
      id: "custom",
      variant,
      surface,
      ink,
      accent,
      contrast: clampContrast(body["contrast"], variant === "dark" ? 50 : 45),
      ...(semanticColors ? { semanticColors } : {}),
    },
  };
}

/** Serializes a ThemeSpec into a Codex-compatible portable `threadline-theme-v1:{...}` string. */
export function serializePortableTheme(spec: ThemeSpec): string {
  const payload = {
    codeThemeId: spec.id,
    variant: spec.variant,
    theme: {
      surface: spec.surface,
      ink: spec.ink,
      accent: spec.accent,
      contrast: clampContrast(spec.contrast, 50),
      ...(spec.semanticColors ? { semanticColors: spec.semanticColors } : {}),
    },
  };
  return `threadline-theme-v1:${JSON.stringify(payload)}`;
}

function hydrateSlot(raw: unknown, variant: ThemeVariant, fallback: ThemeSpec): ThemeSpec {
  if (!raw || typeof raw !== "object") return fallback;
  const record = raw as Record<string, unknown>;
  const id = typeof record["id"] === "string" ? record["id"] : "";
  const matched = findPreset(id, variant);
  if (matched) return matched;
  const surface = normalizeHex(record["surface"]);
  const ink = normalizeHex(record["ink"]);
  const accent = normalizeHex(record["accent"]);
  if (!surface || !ink || !accent) return fallback;
  const semanticColors = parseSemanticColors(record["semanticColors"]);
  return {
    id: "custom",
    variant,
    surface,
    ink,
    accent,
    contrast: clampContrast(record["contrast"], fallback.contrast),
    ...(semanticColors ? { semanticColors } : {}),
  };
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
  try {
    target.setItem(THEME_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // Private browsing or quota limits must never block messaging UI.
  }
}
