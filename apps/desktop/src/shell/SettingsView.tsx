import { useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  presetLabel,
  presetsForVariant,
  type ThemeCopy,
  type ThemeMode,
  type ThemeSpec,
} from "../theme/catalog.ts";
import { deriveThemeColors } from "../theme/derive.ts";
import type { ThemeController } from "../theme/use-theme.ts";
import { Icon } from "./Icon.tsx";
import type { QuickAction } from "./quick-switcher.ts";

interface SettingsViewProps {
  readonly controller: ThemeController;
  readonly copy: ThemeCopy;
  readonly trafficLightsVisible: boolean;
  readonly escapeBlocked: boolean;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}

const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

/** Single calm Cmd+K shortcut into the dedicated Settings view. */
export function buildSettingsQuickActions(copy: ThemeCopy, onOpenSettings: () => void): readonly QuickAction[] {
  return [
    {
      id: "open-settings",
      label: copy.quickOpenSettings,
      keywords: "appearance theme settings light dark 外观 主题 设置 浅色 暗色",
      onRun: onOpenSettings,
    },
  ];
}

function useSettingsEscape(escapeBlocked: boolean, onClose: () => void) {
  useEffect(() => {
    if (escapeBlocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [escapeBlocked, onClose]);
}

/** Dedicated full-window in-app Settings view with minimal curated Appearance controls. */
export function SettingsView({ controller, copy, trafficLightsVisible, escapeBlocked, onClose, children }: SettingsViewProps) {
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { backRef.current?.focus(); }, []);
  useSettingsEscape(escapeBlocked, onClose);

  return (
    <main
      className="tl-shell tl-settings-shell"
      aria-label={copy.settingsLabel}
      data-tl-interaction-scope
      data-traffic-lights={trafficLightsVisible ? "visible" : "hidden"}
    >
      <SettingsSidebar backRef={backRef} copy={copy} trafficLightsVisible={trafficLightsVisible} onClose={onClose} />
      <AppearancePane controller={controller} copy={copy} />
      {children}
    </main>
  );
}

function AppearancePane({ controller, copy }: { readonly controller: ThemeController; readonly copy: ThemeCopy }) {
  const slotHeading = controller.activeVariant === "dark" ? copy.darkSlotLabel : copy.lightSlotLabel;
  const activeLabel = presetLabel(copy, controller.activeSpec);
  return (
    <section className="tl-settings-pane" aria-labelledby="tl-settings-heading">
      <div className="tl-settings-drag" data-tauri-drag-region aria-hidden="true" />
      <div className="tl-settings-body">
        <header className="tl-settings-header">
          <h1 id="tl-settings-heading">{copy.appearanceNav}</h1>
          <p>{copy.appearanceSubtitle}</p>
        </header>
        {controller.highContrast ? <p className="tl-settings-hc" role="status">{copy.highContrastNotice}</p> : null}
        <div className="tl-settings-row">
          <div className="tl-settings-meta">
            <strong>{copy.modeLabel}</strong>
            <p>{copy.modeDescription}</p>
          </div>
          <ModeSwitch mode={controller.preference.mode} copy={copy} onSelect={controller.setMode} />
        </div>
        <div className="tl-settings-block">
          <div className="tl-settings-block-head">
            <div className="tl-settings-meta">
              <strong>{slotHeading}</strong>
              <p>{copy.themeDescription}</p>
            </div>
            <span className="tl-settings-current">{activeLabel.name}</span>
          </div>
          <ThemeGrid
            presets={presetsForVariant(controller.activeVariant)}
            activeId={controller.activeSpec.id}
            copy={copy}
            groupLabel={slotHeading}
            onSelect={controller.selectPreset}
          />
        </div>
      </div>
    </section>
  );
}

function SettingsSidebar({ backRef, copy, trafficLightsVisible, onClose }: {
  readonly backRef: React.RefObject<HTMLButtonElement | null>;
  readonly copy: ThemeCopy;
  readonly trafficLightsVisible: boolean;
  readonly onClose: () => void;
}) {
  const backButton = (
    <button ref={backRef} type="button" className="tl-settings-back" aria-keyshortcuts="Escape" onClick={onClose}>
      <Icon name="arrowLeft" />
      <span>{copy.backToApp}</span>
    </button>
  );

  return (
    <nav className="tl-sidebar-pane tl-settings-nav" aria-label={copy.settingsLabel}>
      {trafficLightsVisible ? (
        <>
          <div className="tl-sidebar-top" data-tauri-drag-region>
            <span className="tl-traffic-gutter" aria-hidden="true" data-tauri-drag-region />
          </div>
          <div className="tl-settings-back-wrap">{backButton}</div>
        </>
      ) : (
        <div className="tl-settings-back-wrap is-merged" data-tauri-drag-region>{backButton}</div>
      )}
      <div className="tl-sidebar-scroll">
        <div className="tl-section-head"><span>{copy.settingsLabel}</span></div>
        <ul className="tl-settings-list">
          <li>
            <button type="button" className="tl-channel" aria-current="page">
              <Icon name="appearance" />
              <span className="tl-name">{copy.appearanceNav}</span>
            </button>
          </li>
        </ul>
      </div>
    </nav>
  );
}

function ModeSwitch({ mode, copy, onSelect }: {
  readonly mode: ThemeMode;
  readonly copy: ThemeCopy;
  readonly onSelect: (mode: ThemeMode) => void;
}) {
  return (
    <div className="tl-seg-track tl-settings-seg" role="group" aria-label={copy.modeLabel}>
      {MODES.map((entry) => (
        <button key={entry} type="button" className="tl-seg-btn" aria-pressed={mode === entry} onClick={() => onSelect(entry)}>
          {copy.modes[entry]}
        </button>
      ))}
    </div>
  );
}

function ThemeGrid({ presets, activeId, copy, groupLabel, onSelect }: {
  readonly presets: readonly ThemeSpec[];
  readonly activeId: string;
  readonly copy: ThemeCopy;
  readonly groupLabel: string;
  readonly onSelect: (id: string) => void;
}) {
  const swatches = useMemo(
    () => presets.map((preset) => ({ preset, colors: deriveThemeColors(preset), label: presetLabel(copy, preset) })),
    [presets, copy],
  );
  return (
    <div className="tl-theme-grid" role="group" aria-label={groupLabel}>
      {swatches.map(({ preset, colors, label }) => {
        const active = preset.id === activeId;
        return (
          <button
            key={preset.id}
            type="button"
            className={active ? "tl-theme-card is-active" : "tl-theme-card"}
            aria-pressed={active}
            aria-label={label.name}
            title={label.description}
            onClick={() => onSelect(preset.id)}
          >
            <span className="tl-theme-preview" style={{ borderColor: colors.border }} aria-hidden="true">
              <span className="tl-theme-side" style={{ background: colors.navigationSurface, borderColor: colors.border }}>
                <span className="tl-theme-bar" style={{ background: colors.controlSelectedSurface }} />
                <span className="tl-theme-bar is-short" style={{ background: colors.borderStrong }} />
                <span className="tl-theme-bar is-mid" style={{ background: colors.border }} />
              </span>
              <span className="tl-theme-main" style={{ background: colors.canvas }}>
                <span className="tl-theme-lines">
                  <span className="tl-theme-bar" style={{ background: colors.borderStrong }} />
                  <span className="tl-theme-bar is-short" style={{ background: colors.border }} />
                </span>
                <span className="tl-theme-island" style={{ background: colors.surfaceElevated, borderColor: colors.borderStrong }}>
                  <span className="tl-theme-dot" style={{ background: colors.accent }} />
                </span>
              </span>
            </span>
            <span className="tl-theme-label">
              <span className="tl-theme-name">{label.name}</span>
              {active ? <span className="tl-theme-check" aria-hidden="true" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
