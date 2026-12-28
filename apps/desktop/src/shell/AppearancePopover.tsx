import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ALL_PRESETS,
  getThemeCopy,
  presetLabel,
  presetsForVariant,
  type ThemeCopy,
  type ThemeMode,
  type ThemeSpec,
} from "../theme/catalog.ts";
import { serializePortableTheme } from "../theme/codec.ts";
import { deriveThemeColors } from "../theme/derive.ts";
import type { ThemeController } from "../theme/use-theme.ts";
import type { QuickAction } from "./quick-switcher.ts";

interface AppearancePopoverProps {
  readonly open: boolean;
  readonly controller: ThemeController;
  readonly copy: ThemeCopy;
  readonly onClose: () => void;
}

const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

/** Builds localized Cmd+K appearance commands searchable in both zh-CN and English. */
export function buildThemeQuickActions(
  controller: ThemeController,
  copy: ThemeCopy,
  onOpenAppearance: () => void,
): readonly QuickAction[] {
  const zh = getThemeCopy("zh-CN");
  const en = getThemeCopy("en");
  const presets: QuickAction[] = ALL_PRESETS.map((preset) => {
    const label = presetLabel(copy, preset);
    const zhLabel = presetLabel(zh, preset);
    const enLabel = presetLabel(en, preset);
    return {
      id: `theme-${preset.id}`,
      label: `${copy.quickGroupLabel}: ${label.name}`,
      keywords: `${preset.id} ${zhLabel.name} ${zhLabel.shortName} ${enLabel.name} ${enLabel.shortName} ${preset.variant} theme 外观 主题`,
      onRun: () => {
        controller.setMode(preset.variant);
        controller.selectPreset(preset.id, preset.variant);
      },
    };
  });
  return [
    { id: "open-appearance", label: copy.quickOpenAppearance, keywords: "appearance theme settings 外观 主题 设置", onRun: onOpenAppearance },
    { id: "mode-light", label: copy.quickSwitchLight, keywords: "light day 浅色 白天 亮色", onRun: () => controller.setMode("light") },
    { id: "mode-dark", label: copy.quickSwitchDark, keywords: "dark night 暗色 深色 夜间", onRun: () => controller.setMode("dark") },
    { id: "mode-system", label: copy.quickSwitchSystem, keywords: "system auto 跟随系统 自动", onRun: () => controller.setMode("system") },
    ...presets,
  ];
}

function usePopoverFocus(open: boolean, dialogRef: React.RefObject<HTMLDivElement | null>) {
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialogRef.current?.focus();
    } else if (!open && wasOpenRef.current) {
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener?.isConnected) opener.focus();
    }
    wasOpenRef.current = open;
  }, [open, dialogRef]);
}

/** Floating user-facing Appearance & Theme dialog anchored above the sidebar user row. */
export function AppearancePopover({ open, controller, copy, onClose }: AppearancePopoverProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  usePopoverFocus(open, dialogRef);
  if (!open) return null;

  const activeLabel = presetLabel(copy, controller.activeSpec);
  const slotHeading = controller.activeVariant === "dark" ? copy.darkSlotLabel : copy.lightSlotLabel;
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <div
      className="tl-appearance-scrim"
      data-testid="appearance-scrim"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        className="tl-appearance-pop"
        role="dialog"
        aria-modal="true"
        aria-label={copy.dialogLabel}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="tl-appearance-head">
          <strong>{copy.heading}</strong>
          <span className="tl-appearance-current">{slotHeading} · {activeLabel.name}</span>
        </div>
        {controller.highContrast ? <p className="tl-appearance-hc">{copy.highContrastNotice}</p> : null}
        <ModeSwitch mode={controller.preference.mode} copy={copy} onSelect={controller.setMode} />
        <PresetGrid
          presets={presetsForVariant(controller.activeVariant)}
          activeId={controller.activeSpec.id}
          copy={copy}
          onSelect={controller.selectPreset}
        />
        <CustomThemePanel controller={controller} copy={copy} />
      </div>
    </div>
  );
}

function ModeSwitch({ mode, copy, onSelect }: { readonly mode: ThemeMode; readonly copy: ThemeCopy; readonly onSelect: (mode: ThemeMode) => void }) {
  return (
    <div className="tl-seg-track" role="group" aria-label={copy.modeGroupLabel}>
      {MODES.map((entry) => (
        <button key={entry} type="button" className="tl-seg-btn" aria-pressed={mode === entry} onClick={() => onSelect(entry)}>
          {copy.modes[entry]}
        </button>
      ))}
    </div>
  );
}

function PresetGrid({ presets, activeId, copy, onSelect }: {
  readonly presets: readonly ThemeSpec[];
  readonly activeId: string;
  readonly copy: ThemeCopy;
  readonly onSelect: (id: string) => void;
}) {
  const swatches = useMemo(
    () => presets.map((preset) => ({ preset, colors: deriveThemeColors(preset), label: presetLabel(copy, preset) })),
    [presets, copy],
  );
  return (
    <div className="tl-preset-grid" role="group" aria-label={copy.dialogLabel}>
      {swatches.map(({ preset, colors, label }) => (
        <button
          key={preset.id}
          type="button"
          className={preset.id === activeId ? "tl-preset-btn is-active" : "tl-preset-btn"}
          aria-pressed={preset.id === activeId}
          aria-label={label.name}
          title={`${label.name} · ${label.description}`}
          onClick={() => onSelect(preset.id)}
        >
          <span className="tl-mini-win" aria-hidden="true">
            <span className="tl-mini-side" style={{ background: colors.navigationSurface }}>
              <span className="tl-mini-bar" style={{ background: colors.controlSelectedSurface }} />
              <span className="tl-mini-bar is-short" style={{ background: colors.borderStrong }} />
            </span>
            <span className="tl-mini-main" style={{ background: colors.canvas }}>
              <span className="tl-mini-bar" style={{ background: colors.borderStrong }} />
              <span className="tl-mini-pill" style={{ background: colors.accent }} />
            </span>
          </span>
          <span className="tl-preset-name">{label.shortName}</span>
        </button>
      ))}
    </div>
  );
}

function CustomThemePanel({ controller, copy }: { readonly controller: ThemeController; readonly copy: ThemeCopy }) {
  const [customOpen, setCustomOpen] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const spec = controller.activeSpec;

  const handleImport = () => {
    const result = controller.importTheme(importDraft);
    if (!result.ok) { setStatusNote(copy.invalidFormatNote); return; }
    setImportDraft("");
    setStatusNote(copy.importedNote);
  };

  const handleCopy = () => {
    const serialized = serializePortableTheme(spec);
    if (!navigator.clipboard?.writeText) { setStatusNote(copy.copyFailedNote); return; }
    void navigator.clipboard.writeText(serialized)
      .then(() => setStatusNote(copy.copiedNote))
      .catch(() => setStatusNote(copy.copyFailedNote));
  };

  return (
    <>
      <button type="button" className="tl-appearance-toggle" aria-expanded={customOpen} onClick={() => setCustomOpen((cur) => !cur)}>
        <span>{copy.customToggle}</span>
        <span aria-hidden="true">{customOpen ? "▴" : "▾"}</span>
      </button>
      {customOpen ? (
        <div className="tl-custom-box">
          <div className="tl-color-grid">
            <label className="tl-color-field">
              <span>{copy.surfaceLabel}</span>
              <input type="color" aria-label={copy.surfaceLabel} value={spec.surface} onChange={(e) => controller.updateCustom({ surface: e.target.value })} />
            </label>
            <label className="tl-color-field">
              <span>{copy.inkLabel}</span>
              <input type="color" aria-label={copy.inkLabel} value={spec.ink} onChange={(e) => controller.updateCustom({ ink: e.target.value })} />
            </label>
            <label className="tl-color-field">
              <span>{copy.accentLabel}</span>
              <input type="color" aria-label={copy.accentLabel} value={spec.accent} onChange={(e) => controller.updateCustom({ accent: e.target.value })} />
            </label>
          </div>
          <label className="tl-contrast-row">
            <span>{copy.contrastLabel}</span>
            <input type="range" min={20} max={90} aria-label={copy.contrastLabel} value={spec.contrast} onChange={(e) => controller.updateCustom({ contrast: Number(e.target.value) })} />
            <span className="tl-contrast-val">{spec.contrast}</span>
          </label>
          <div className="tl-import-row">
            <input type="text" aria-label={copy.importPlaceholder} placeholder={copy.importPlaceholder} value={importDraft} onChange={(e) => setImportDraft(e.target.value)} />
            <button type="button" className="tl-mini-action" onClick={handleImport}>{copy.importAction}</button>
          </div>
          <div className="tl-custom-actions">
            <button type="button" className="tl-mini-action" onClick={handleCopy}>{copy.copyAction}</button>
            <button type="button" className="tl-mini-action" onClick={() => { controller.resetActiveSlot(); setStatusNote(""); }}>{copy.resetAction}</button>
          </div>
          {statusNote ? <p className="tl-appearance-status" role="status">{statusNote}</p> : null}
        </div>
      ) : null}
    </>
  );
}
