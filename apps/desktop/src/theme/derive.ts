import { threadlineTokens } from "@threadline/design-tokens";
import { contrastRatio, relativeLuminance } from "../contrast.ts";
import type { ThemeSpec } from "./catalog.ts";

export type ColorTokenKey = keyof typeof threadlineTokens.color.light;
export type ColorPalette = Record<ColorTokenKey, string>;

function hexToRgb(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const encode = (channel: number) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0");
  return `#${encode(r)}${encode(g)}${encode(b)}`;
}

/** Linear sRGB blend between two 6-digit hex colors. */
export function mixHex(from: string, to: string, weight: number): string {
  const clamped = Math.max(0, Math.min(1, weight));
  const [r1, g1, b1] = hexToRgb(from);
  const [r2, g2, b2] = hexToRgb(to);
  return rgbToHex(r1 + (r2 - r1) * clamped, g1 + (g2 - g1) * clamped, b1 + (b2 - b1) * clamped);
}

/** Nudges `foreground` toward `fallback` until contrast against `background` meets `minimum`. */
export function ensureContrast(foreground: string, background: string, minimum: number, fallback: string): string {
  if (contrastRatio(foreground, background) >= minimum) return foreground;
  if (contrastRatio(fallback, background) < minimum) {
    const black = contrastRatio("#000000", background);
    const white = contrastRatio("#ffffff", background);
    fallback = black >= white ? "#000000" : "#ffffff";
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < 12; step += 1) {
    const mid = (low + high) / 2;
    if (contrastRatio(mixHex(foreground, fallback, mid), background) >= minimum) high = mid;
    else low = mid;
  }
  return mixHex(foreground, fallback, high);
}

/** Picks the highest-contrast text color (#111418 vs #ffffff) on an accent surface. */
export function pickOnAccent(accent: string): string {
  return contrastRatio("#111418", accent) >= contrastRatio("#ffffff", accent) ? "#111418" : "#ffffff";
}

function deriveSurfaceRamp(spec: ThemeSpec, isDark: boolean) {
  const k = 0.55 + (Math.max(20, Math.min(90, spec.contrast)) / 100) * 0.9;
  const navigationSurface = mixHex(spec.surface, spec.ink, (isDark ? 0.036 : 0.038) * k);
  const surfaceElevated = isDark ? mixHex(spec.surface, spec.ink, 0.064 * k) : mixHex(spec.surface, "#ffffff", 0.78);
  const segmentedTrack = isDark ? mixHex(spec.surface, "#000000", 0.34) : mixHex(spec.surface, spec.ink, 0.072 * k);
  const selectedTint = spec.neutral ? spec.ink : spec.accent;
  const controlSelectedSurface = mixHex(spec.surface, selectedTint, (spec.neutral ? (isDark ? 0.11 : 0.075) : (isDark ? 0.14 : 0.11)) * k);
  return {
    k,
    navigationSurface,
    surfaceElevated,
    segmentedTrack,
    controlSelectedSurface,
    controlSelectedHoverSurface: mixHex(controlSelectedSurface, spec.ink, 0.05),
    controlSelectedPressedSurface: mixHex(controlSelectedSurface, spec.ink, 0.1),
    controlHoverSurface: mixHex(navigationSurface, spec.ink, (isDark ? 0.06 : 0.045) * k),
    controlPressedSurface: mixHex(navigationSurface, spec.ink, (isDark ? 0.11 : 0.085) * k),
    controlDisabledSurface: mixHex(spec.surface, spec.ink, isDark ? 0.11 : 0.07),
    border: mixHex(spec.surface, spec.ink, 0.11 * k),
    borderStrong: mixHex(spec.surface, spec.ink, 0.165 * k),
    unreadSurface: mixHex(navigationSurface, spec.ink, isDark ? 0.12 : 0.085),
  };
}

/** Derives a complete WCAG-guarded Threadline color palette from a 4-parameter ThemeSpec. */
export function deriveThemeColors(spec: ThemeSpec): ColorPalette {
  const base = threadlineTokens.color[spec.variant];
  const isDark = relativeLuminance(spec.surface) < 0.35;
  const extremeInk = isDark ? "#ffffff" : "#000000";
  const ramp = deriveSurfaceRamp(spec, isDark);

  const textPrimary = ensureContrast(spec.ink, spec.surface, 7, extremeInk);
  const textSecondary = ensureContrast(mixHex(textPrimary, spec.surface, 0.24), spec.surface, 4.5, textPrimary);
  const textMuted = ensureContrast(mixHex(textPrimary, spec.surface, 0.38), ramp.navigationSurface, 4.5, textPrimary);
  const accent = ensureContrast(spec.accent, spec.surface, 4.5, extremeInk);
  const onAccent = ensureContrast(pickOnAccent(accent), accent, 4.5, extremeInk);
  const navigationAccent = ensureContrast(accent, ramp.navigationSurface, 4.5, textPrimary);
  const scopeSurface = mixHex(spec.surface, accent, isDark ? 0.14 : 0.09);
  const scopeBorder = mixHex(spec.surface, accent, isDark ? 0.3 : 0.22);
  const scopeText = ensureContrast(accent, scopeSurface, 4.5, textPrimary);
  const controlSelectedText = ensureContrast(textPrimary, ramp.controlSelectedSurface, 4.5, extremeInk);
  const success = spec.semanticColors?.diffAdded ? ensureContrast(spec.semanticColors.diffAdded, spec.surface, 4.5, base.success) : base.success;
  const danger = spec.semanticColors?.diffRemoved ? ensureContrast(spec.semanticColors.diffRemoved, spec.surface, 4.5, base.danger) : base.danger;

  return {
    ...base,
    canvas: spec.surface,
    surface: ramp.navigationSurface,
    surfaceElevated: ramp.surfaceElevated,
    chrome: ramp.navigationSurface,
    navigationSurface: ramp.navigationSurface,
    navigationControlSurface: ramp.segmentedTrack,
    segmentedTrack: ramp.segmentedTrack,
    border: ramp.border,
    borderStrong: ramp.borderStrong,
    surfaceHover: ramp.controlHoverSurface,
    selection: scopeSurface,
    unreadSurface: ramp.unreadSurface,
    scopeSurface,
    scopeBorder,
    scopeText,
    textPrimary,
    textSecondary,
    textMuted,
    accent,
    accentHover: mixHex(accent, isDark ? "#ffffff" : "#000000", 0.12),
    actionPressed: mixHex(accent, isDark ? "#ffffff" : "#000000", 0.22),
    accentSubtle: scopeSurface,
    onAccent,
    focusRing: ensureContrast(accent, spec.surface, 3, extremeInk),
    navigationAccent,
    controlHoverSurface: ramp.controlHoverSurface,
    controlPressedSurface: ramp.controlPressedSurface,
    controlSelectedSurface: ramp.controlSelectedSurface,
    controlSelectedHoverSurface: ramp.controlSelectedHoverSurface,
    controlSelectedPressedSurface: ramp.controlSelectedPressedSurface,
    controlSelectedText,
    controlDisabledSurface: ramp.controlDisabledSurface,
    success,
    successSubtle: mixHex(spec.surface, success, isDark ? 0.16 : 0.1),
    danger,
    dangerSubtle: mixHex(spec.surface, danger, isDark ? 0.16 : 0.1),
  };
}

/** Converts a ColorPalette into CSS `--tl-color-*` custom properties. */
export function paletteToCustomProperties(palette: ColorPalette): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const [name, value] of Object.entries(palette)) {
    const kebab = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    properties[`--tl-color-${kebab}`] = value;
  }
  return properties;
}
