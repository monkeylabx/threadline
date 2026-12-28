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
  readonly shortName: string;
  readonly description: string;
}

export interface ThemeCopy {
  readonly dialogLabel: string;
  readonly heading: string;
  readonly modeGroupLabel: string;
  readonly modes: Record<ThemeMode, string>;
  readonly lightSlotLabel: string;
  readonly darkSlotLabel: string;
  readonly customToggle: string;
  readonly surfaceLabel: string;
  readonly inkLabel: string;
  readonly accentLabel: string;
  readonly contrastLabel: string;
  readonly importPlaceholder: string;
  readonly importAction: string;
  readonly copyAction: string;
  readonly copiedNote: string;
  readonly copyFailedNote: string;
  readonly importedNote: string;
  readonly invalidFormatNote: string;
  readonly resetAction: string;
  readonly customName: string;
  readonly customDescription: string;
  readonly userTriggerHint: string;
  readonly highContrastNotice: string;
  readonly quickGroupLabel: string;
  readonly quickOpenAppearance: string;
  readonly quickSwitchLight: string;
  readonly quickSwitchDark: string;
  readonly quickSwitchSystem: string;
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
  { id: "monochrome", variant: "light", surface: "#ffffff", ink: "#141416", accent: "#1f1f23", contrast: 45, neutral: true },
];

export const DARK_PRESETS: readonly ThemeSpec[] = [
  { id: "charcoal", variant: "dark", surface: "#171717", ink: "#ececf1", accent: "#8ab4f8", contrast: 50, neutral: true },
  { id: "pine", variant: "dark", surface: "#111614", ink: "#ecf3ef", accent: "#a8e6c3", contrast: 52 },
  { id: "midnight", variant: "dark", surface: "#161822", ink: "#d8e0f8", accent: "#7aa2f7", contrast: 56 },
  { id: "ember", variant: "dark", surface: "#191614", ink: "#f0e6d6", accent: "#e8a85a", contrast: 54 },
  { id: "dusk", variant: "dark", surface: "#191724", ink: "#e0def4", accent: "#ebbcba", contrast: 54 },
];

export const ALL_PRESETS: readonly ThemeSpec[] = [...LIGHT_PRESETS, ...DARK_PRESETS];

const COPY_TABLE: Record<ThemeLocale, ThemeCopy> = {
  "zh-CN": {
    dialogLabel: "外观与主题",
    heading: "外观与主题",
    modeGroupLabel: "明暗模式",
    modes: { system: "跟随系统", light: "浅色", dark: "暗色" },
    lightSlotLabel: "浅色主题",
    darkSlotLabel: "暗色主题",
    customToggle: "自定义微调与导入",
    surfaceLabel: "底色",
    inkLabel: "墨色",
    accentLabel: "强调",
    contrastLabel: "层级反差",
    importPlaceholder: "粘贴主题串（支持 codex-theme-v1）",
    importAction: "导入",
    copyAction: "复制主题串",
    copiedNote: "已复制主题串",
    copyFailedNote: "剪贴板不可用，请手动复制",
    importedNote: "已应用导入的主题",
    invalidFormatNote: "主题串格式无效，需包含合法的 6 位 Hex 色值",
    resetAction: "恢复默认",
    customName: "自定义",
    customDescription: "用户自定义配色",
    userTriggerHint: "外观与主题 (⌘,)",
    highContrastNotice: "系统高对比度已开启，当前优先遵循辅助功能配色。",
    quickGroupLabel: "外观",
    quickOpenAppearance: "打开外观与主题设置",
    quickSwitchLight: "切换为浅色外观",
    quickSwitchDark: "切换为暗色外观",
    quickSwitchSystem: "外观跟随系统",
    presets: {
      linen: { name: "亚麻松绿", shortName: "亚麻", description: "温润亚麻纸底配尤加利松绿" },
      mist: { name: "森雾清绿", shortName: "森雾", description: "纯净白底配极淡鼠尾草" },
      daylight: { name: "晴空默认", shortName: "晴空", description: "中性微冷白底配经典工作蓝" },
      parchment: { name: "暖纸陶土", shortName: "暖纸", description: "柔和米纸底配古铜棕" },
      monochrome: { name: "素白极简", shortName: "素白", description: "纯中性黑白零干扰" },
      charcoal: { name: "深炭默认", shortName: "深炭", description: "低眩光纯炭黑配柔白字" },
      pine: { name: "深林薄荷", shortName: "深林", description: "深墨林炭底配月光薄荷" },
      midnight: { name: "午夜星靛", shortName: "午夜", description: "深靛蓝夜底配清透冰蓝" },
      ember: { name: "暖炭琥珀", shortName: "暖炭", description: "深可可暖黑配烘焙琥珀" },
      dusk: { name: "绯暮玫金", shortName: "绯暮", description: "深梅紫夜底配低饱和玫金" },
    },
  },
  en: {
    dialogLabel: "Appearance and themes",
    heading: "Appearance",
    modeGroupLabel: "Color mode",
    modes: { system: "System", light: "Light", dark: "Dark" },
    lightSlotLabel: "Light theme",
    darkSlotLabel: "Dark theme",
    customToggle: "Customize & import",
    surfaceLabel: "Surface",
    inkLabel: "Ink",
    accentLabel: "Accent",
    contrastLabel: "Contrast",
    importPlaceholder: "Paste theme string (codex-theme-v1 supported)",
    importAction: "Import",
    copyAction: "Copy theme",
    copiedNote: "Theme string copied",
    copyFailedNote: "Clipboard unavailable",
    importedNote: "Imported theme applied",
    invalidFormatNote: "Invalid theme string: expected valid 6-digit hex colors",
    resetAction: "Reset default",
    customName: "Custom",
    customDescription: "User-defined palette",
    userTriggerHint: "Appearance & themes (⌘,)",
    highContrastNotice: "OS high-contrast mode is active and takes priority.",
    quickGroupLabel: "Appearance",
    quickOpenAppearance: "Open appearance settings",
    quickSwitchLight: "Switch to light mode",
    quickSwitchDark: "Switch to dark mode",
    quickSwitchSystem: "Match system appearance",
    presets: {
      linen: { name: "Linen Sage", shortName: "Linen", description: "Warm linen paper with muted eucalyptus" },
      mist: { name: "Forest Mist", shortName: "Mist", description: "Crisp white canvas with soft sage tint" },
      daylight: { name: "Daylight", shortName: "Daylight", description: "Neutral light canvas with work blue" },
      parchment: { name: "Warm Paper", shortName: "Paper", description: "Soft ivory paper with warm bronze" },
      monochrome: { name: "Monochrome", shortName: "Mono", description: "Zero-chroma crisp neutral light" },
      charcoal: { name: "Charcoal", shortName: "Charcoal", description: "Pure low-glare charcoal dark" },
      pine: { name: "Deep Pine", shortName: "Pine", description: "Deep forest charcoal with pale mint" },
      midnight: { name: "Midnight", shortName: "Midnight", description: "Indigo night canvas with ice blue" },
      ember: { name: "Warm Ember", shortName: "Ember", description: "Warm cocoa charcoal with soft amber" },
      dusk: { name: "Rosé Dusk", shortName: "Dusk", description: "Muted plum night with soft rose gold" },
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
  return copy.presets[spec.id] ?? { name: copy.customName, shortName: copy.customName, description: copy.customDescription };
}
