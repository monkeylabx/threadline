import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { Channel } from "../repository.ts";
import { Icon } from "./Icon.tsx";
import { clampQuickIndex, filterQuickChannels, stepQuickIndex } from "./quick-switcher.ts";

interface QuickSwitcherProps {
  readonly open: boolean;
  readonly channels: readonly Channel[];
  readonly selectedChannelId: string | null;
  readonly onSelect: (channelId: string) => void;
  readonly onClose: () => void;
}

/** Captures opener focus on open, resets dialog state, and restores opener focus on close. */
function useQuickSwitcherLifecycle(
  open: boolean,
  inputRef: RefObject<HTMLInputElement | null>,
  restoreFocusRef: RefObject<boolean>,
  onOpenReset: () => void,
) {
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      restoreFocusRef.current = true;
      onOpenReset();
      inputRef.current?.focus();
    } else if (!open && wasOpenRef.current) {
      const opener = openerRef.current;
      openerRef.current = null;
      if (restoreFocusRef.current && opener?.isConnected) opener.focus();
    }
    wasOpenRef.current = open;
  }, [open, inputRef, restoreFocusRef, onOpenReset]);
}

function isImeEvent(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** Scheme C centered floating Cmd+K quick switcher. Leaves sidebar and timeline geometry untouched. */
export function QuickSwitcher({ open, channels, selectedChannelId, onSelect, onClose }: QuickSwitcherProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef(true);

  const filtered = filterQuickChannels(channels, query);
  const clampedIndex = clampQuickIndex(activeIndex, filtered.length);

  const resetOnOpen = useCallback(() => {
    const initial = channels.findIndex((channel) => channel.channelId === selectedChannelId);
    setQuery("");
    setActiveIndex(initial >= 0 ? initial : 0);
  }, [channels, selectedChannelId]);
  useQuickSwitcherLifecycle(open, inputRef, restoreFocusRef, resetOnOpen);

  if (!open) return null;

  const commitSelect = (channelId: string) => {
    restoreFocusRef.current = false;
    onSelect(channelId);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeEvent(event)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => stepQuickIndex(current, event.key === "ArrowDown" ? 1 : -1, filtered.length));
    } else if (event.key === "Enter" && clampedIndex >= 0) {
      event.preventDefault();
      const target = filtered[clampedIndex];
      if (target) commitSelect(target.channelId);
    }
  };

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isImeEvent(event) || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <div className="tl-scrim" data-testid="quick-switcher-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="tl-palette" role="dialog" aria-modal="true" aria-label="快速跳转" onKeyDown={handleDialogKeyDown}>
        <label className="tl-palette-head">
          <Icon name="search" />
          <input
            ref={inputRef} className="tl-palette-input" type="search" aria-label="搜索频道" placeholder="跳转到频道…"
            value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }} onKeyDown={handleInputKeyDown}
          />
          <span className="tl-palette-kbd" aria-hidden="true">ESC</span>
        </label>
        <div className="tl-palette-section" id="tl-quick-channels">频道</div>
        <QuickSwitcherList channels={filtered} activeIndex={clampedIndex} onHover={setActiveIndex} onSelect={commitSelect} />
        <div className="tl-palette-foot"><span>↑↓ 选择 · Enter 跳转</span><span>Esc 关闭</span></div>
      </div>
    </div>
  );
}

interface QuickSwitcherListProps {
  readonly channels: readonly Channel[];
  readonly activeIndex: number;
  readonly onHover: (index: number) => void;
  readonly onSelect: (channelId: string) => void;
}

function QuickSwitcherList({ channels, activeIndex, onHover, onSelect }: QuickSwitcherListProps) {
  if (channels.length === 0) {
    return <p className="tl-palette-empty">没有匹配的频道</p>;
  }
  return (
    <ul className="tl-palette-list" aria-labelledby="tl-quick-channels">
      {channels.map((channel, index) => {
        const active = index === activeIndex;
        return (
          <li key={channel.channelId}>
            <button
              type="button"
              className={active ? "tl-palette-item is-active" : "tl-palette-item"}
              data-active={active ? "true" : undefined}
              onMouseEnter={() => onHover(index)}
              onClick={() => onSelect(channel.channelId)}
            >
              <span className="tl-hash" aria-hidden="true">#</span>
              <span className="tl-name">{channel.name}</span>
              <span className="tl-palette-meta">
                {channel.memberCount > 0 ? <span>{channel.memberCount}人</span> : null}
                {channel.unread > 0 ? (
                  <strong className="tl-unread" aria-label={`${channel.unread} 条未读`}>{channel.unread}</strong>
                ) : null}
                {active ? <span className="tl-palette-kbd" aria-hidden="true">↵</span> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
