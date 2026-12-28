export type ThemeVariant = "light" | "dark";
export type ThemeMode = "system" | ThemeVariant;
export type ThemeLocale = "zh-CN" | "en";

export interface ThemeSemanticColors {
  readonly diffAdded?: string;
  readonly diffRemoved?: string;
  readonly skill?: string;
}

export interface ThemeSpec {
  readonly id: string;
  readonly variant: ThemeVariant;
  readonly surface: string;
  readonly ink: string;
  readonly accent: string;
  readonly contrast: number;
  readonly neutral?: boolean;
  readonly semanticColors?: ThemeSemanticColors;
}

export interface ThemePreference {
  readonly mode: ThemeMode;
  readonly slots: {
    readonly light: ThemeSpec;
    readonly dark: ThemeSpec;
  };
}

export interface PresetLabel {
  readonly name: string;
  readonly description: string;
}

export interface ThemeCopy {
  readonly settingsLabel: string;
  readonly backToApp: string;
  readonly appearanceNav: string;
  readonly appearanceSubtitle: string;
  readonly modeLabel: string;
  readonly modeDescription: string;
  readonly modes: Record<ThemeMode, string>;
  readonly lightSlotLabel: string;
  readonly darkSlotLabel: string;
  readonly themeDescription: string;
  readonly userTriggerHint: string;
  readonly highContrastNotice: string;
  readonly quickGroupLabel: string;
  readonly quickOpenSettings: string;
  readonly presets: Readonly<Record<string, PresetLabel>>;
}

export const LIGHT_PRESETS: readonly ThemeSpec[] = [
  {
    id: "linen",
    variant: "light",
    surface: "#f5f3ed",
    ink: "#2f312d",
    accent: "#3d755d",
    contrast: 45,
    semanticColors: { diffAdded: "#3d755d", diffRemoved: "#ba2623", skill: "#924ff7" },
  },
  { id: "mist", variant: "light", surface: "#ffffff", ink: "#111f18", accent: "#0f7a52", contrast: 48 },
  { id: "daylight", variant: "light", surface: "#fcfcfd", ink: "#181b20", accent: "#2563eb", contrast: 45, neutral: true },
  { id: "parchment", variant: "light", surface: "#faf7f0", ink: "#2c231a", accent: "#9a5218", contrast: 46 },
];

export const DARK_PRESETS: readonly ThemeSpec[] = [
  { id: "charcoal", variant: "dark", surface: "#171717", ink: "#ececf1", accent: "#8ab4f8", contrast: 50, neutral: true },
  { id: "pine", variant: "dark", surface: "#111614", ink: "#ecf3ef", accent: "#a8e6c3", contrast: 52 },
  { id: "midnight", variant: "dark", surface: "#161822", ink: "#d8e0f8", accent: "#7aa2f7", contrast: 56 },
  { id: "ember", variant: "dark", surface: "#191614", ink: "#f0e6d6", accent: "#e8a85a", contrast: 54 },
];

export const ALL_PRESETS: readonly ThemeSpec[] = [...LIGHT_PRESETS, ...DARK_PRESETS];

const COPY_TABLE: Record<ThemeLocale, ThemeCopy> = {
  "zh-CN": {
    settingsLabel: "设置",
    backToApp: "返回应用",
    appearanceNav: "外观",
    appearanceSubtitle: "选择明暗模式与界面主题",
    modeLabel: "明暗模式",
    modeDescription: "跟随系统外观，或固定为浅色、暗色",
    modes: { system: "跟随系统", light: "浅色", dark: "暗色" },
    lightSlotLabel: "浅色主题",
    darkSlotLabel: "暗色主题",
    themeDescription: "浅色与暗色各自独立记忆所选主题",
    userTriggerHint: "外观设置 (⌘,)",
    highContrastNotice: "系统高对比度已开启，当前优先遵循辅助功能配色。",
    quickGroupLabel: "设置",
    quickOpenSettings: "打开外观设置",
    presets: {
      linen: { name: "亚麻松绿", description: "温润亚麻纸底配尤加利松绿" },
      mist: { name: "森雾清绿", description: "纯净白底配极淡鼠尾草" },
      daylight: { name: "晴空默认", description: "中性微冷白底配经典工作蓝" },
      parchment: { name: "暖纸陶土", description: "柔和米纸底配古铜棕" },
      charcoal: { name: "深炭默认", description: "低眩光纯炭黑配柔白字" },
      pine: { name: "深林薄荷", description: "深墨林炭底配月光薄荷" },
      midnight: { name: "午夜星靛", description: "深靛蓝夜底配清透冰蓝" },
      ember: { name: "暖炭琥珀", description: "深可可暖黑配烘焙琥珀" },
    },
  },
  en: {
    settingsLabel: "Settings",
    backToApp: "Back to app",
    appearanceNav: "Appearance",
    appearanceSubtitle: "Choose color mode and interface theme",
    modeLabel: "Color mode",
    modeDescription: "Match your system, or stay in light or dark mode",
    modes: { system: "System", light: "Light", dark: "Dark" },
    lightSlotLabel: "Light theme",
    darkSlotLabel: "Dark theme",
    themeDescription: "Light and dark modes remember their theme independently",
    userTriggerHint: "Appearance settings (⌘,)",
    highContrastNotice: "OS high-contrast mode is active and takes priority.",
    quickGroupLabel: "Settings",
    quickOpenSettings: "Open appearance settings",
    presets: {
      linen: { name: "Linen Sage", description: "Warm linen paper with muted eucalyptus" },
      mist: { name: "Forest Mist", description: "Crisp white canvas with soft sage tint" },
      daylight: { name: "Daylight", description: "Neutral light canvas with work blue" },
      parchment: { name: "Warm Paper", description: "Soft ivory paper with warm bronze" },
      charcoal: { name: "Charcoal", description: "Pure low-glare charcoal dark" },
      pine: { name: "Deep Pine", description: "Deep forest charcoal with pale mint" },
      midnight: { name: "Midnight", description: "Indigo night canvas with ice blue" },
      ember: { name: "Warm Ember", description: "Warm cocoa charcoal with soft amber" },
    },
  },
};

export function presetsForVariant(variant: ThemeVariant): readonly ThemeSpec[] {
  return variant === "dark" ? DARK_PRESETS : LIGHT_PRESETS;
}

export function findPreset(id: string, variant?: ThemeVariant): ThemeSpec | undefined {
  const pool = variant ? presetsForVariant(variant) : ALL_PRESETS;
  return pool.find((preset) => preset.id === id);
}

export function defaultThemePreference(): ThemePreference {
  return {
    mode: "system",
    slots: {
      light: LIGHT_PRESETS[0]!,
      dark: DARK_PRESETS[0]!,
    },
  };
}

export function resolveThemeLocale(language?: string): ThemeLocale {
  const docLang = typeof document !== "undefined" ? document.documentElement.lang : "";
  const navLang = typeof navigator !== "undefined" ? navigator.language : "";
  const candidate = (language ?? (docLang || navLang)).toLowerCase();
  if (candidate.startsWith("en")) return "en";
  return "zh-CN";
}

export function getThemeCopy(locale: ThemeLocale): ThemeCopy {
  return COPY_TABLE[locale];
}

export function presetLabel(copy: ThemeCopy, spec: ThemeSpec): PresetLabel {
  return copy.presets[spec.id] ?? { name: spec.id, description: "" };
}
