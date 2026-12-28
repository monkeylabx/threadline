import { useCallback, useEffect, useMemo, useState } from "react";

import type { Channel, ConnectionState, Message, Repository } from "../repository.ts";
import { getThemeCopy, resolveThemeLocale, type ThemeLocale } from "../theme/catalog.ts";
import { useThemeController } from "../theme/use-theme.ts";
import { AppearancePopover, buildThemeQuickActions } from "./AppearancePopover.tsx";
import { useChannelDirectory, type DirectoryStatus } from "./channel-directory.ts";
import { Composer } from "./Composer.tsx";
import { Icon } from "./Icon.tsx";
import { MessagingLayout } from "./MessagingLayout.tsx";
import { OfflineBanner } from "./OfflineBanner.tsx";
import { QuickSwitcher } from "./QuickSwitcher.tsx";
import { Timeline } from "./Timeline.tsx";
import { useTrafficLightsVisible, type WindowChromeSource } from "./window-chrome.ts";

interface ShellProps {
  readonly repository: Repository;
  readonly organization?: string;
  /** Wall clock for relative day labels; injectable for deterministic tests. */
  readonly clock?: () => number;
  /** Window chrome adapter; injectable for deterministic fullscreen/platform tests. */
  readonly chrome?: WindowChromeSource;
  /** UI locale for localized theme names and Appearance controls. */
  readonly locale?: ThemeLocale;
  /** Storage seam for theme preferences; injectable for isolated tests. */
  readonly themeStorage?: Storage | null;
}

function useShellShortcuts(onToggleSearch: () => void, onToggleAppearance: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "k") { event.preventDefault(); onToggleSearch(); }
      else if (key === ",") { event.preventDefault(); onToggleAppearance(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggleSearch, onToggleAppearance]);
}

function useChannelMessages(repository: Repository, activeChannel: string | null) {
  const [messages, setMessages] = useState<readonly Message[]>([]);
  useEffect(() => {
    if (activeChannel === null) return;
    let cancelled = false;
    const refresh = () => {
      void repository.listMessages(activeChannel).then((list) => { if (!cancelled) setMessages(list); });
    };
    refresh();
    const unsubscribe = repository.onMessagesChange((channelId) => { if (channelId === activeChannel) refresh(); });
    return () => { cancelled = true; unsubscribe(); };
  }, [repository, activeChannel]);
  return [messages, setMessages] as const;
}

/**
 * V35 two-pane IM shell: compact collapsible sidebar and centered conversation.
 * Every read and write flows through Repository so fixtures and locald stay swappable.
 */
export function Shell({ repository, organization = "北辰科技", clock = Date.now, chrome, locale, themeStorage }: ShellProps) {
  const directory = useChannelDirectory(repository);
  const channels = directory.channels;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionState>(repository.connectionState());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const trafficLightsVisible = useTrafficLightsVisible(chrome);
  const theme = useThemeController(themeStorage);
  const copy = useMemo(() => getThemeCopy(locale ?? resolveThemeLocale()), [locale]);

  const toggleSearch = useCallback(() => { setAppearanceOpen(false); setSearchOpen((cur) => !cur); }, []);
  const toggleAppearance = useCallback(() => { setSearchOpen(false); setAppearanceOpen((cur) => !cur); }, []);
  useEffect(() => repository.onConnectionChange(setConnection), [repository]);
  useEffect(() => { setSelectedId(channels[0]?.channelId ?? null); }, [channels]);
  useShellShortcuts(toggleSearch, toggleAppearance);

  const selected = channels.find((channel) => channel.channelId === selectedId) ?? null;
  const activeChannel = selected?.channelId ?? null;
  const [messages, setMessages] = useChannelMessages(repository, activeChannel);
  const openSearch = useCallback(() => { setAppearanceOpen(false); setSearchOpen(true); }, []);
  const quickActions = useMemo(() => buildThemeQuickActions(theme, copy, () => setAppearanceOpen(true)), [theme, copy]);

  const send = (body: string) => {
    if (selected === null) return;
    void repository.enqueue(selected.channelId, body).then((pending) => {
      setMessages((current) => [...current, pending]);
      void repository.awaitCommit(pending.eventId).then((committed) => {
        setMessages((current) => current.map((item) => (item.eventId === committed.eventId ? committed : item)));
      });
    });
  };

  return (
    <MessagingLayout
      organization={organization} channels={channels} selectedId={selectedId} onSelect={setSelectedId}
      connection={directory.status === "retrying" ? "offline" : connection}
      sidebarCollapsed={sidebarCollapsed} trafficLightsVisible={trafficLightsVisible}
      appearanceHint={copy.userTriggerHint} onOpenSearch={openSearch}
      onToggleAppearance={toggleAppearance} onToggleSidebar={() => setSidebarCollapsed((cur) => !cur)}
    >
      <section className="tl-workspace" aria-label="当前会话">
        <ConversationHeading selected={selected} sidebarCollapsed={sidebarCollapsed} trafficLightsVisible={trafficLightsVisible} onExpandSidebar={() => setSidebarCollapsed(false)} onOpenSearch={openSearch} />
        <DirectoryBanner status={directory.status} connection={connection} />
        <Timeline channelId={activeChannel} channelName={selected?.name ?? ""} messages={selected ? messages : []} now={clock()} />
        <Composer channelName={selected?.name ?? ""} disabled={selected === null} onSend={send} />
      </section>
      <QuickSwitcher open={searchOpen} channels={channels} actions={quickActions} actionGroupLabel={copy.quickGroupLabel} selectedChannelId={selectedId} onSelect={(id) => { setSelectedId(id); setSearchOpen(false); }} onClose={() => setSearchOpen(false)} />
      <AppearancePopover open={appearanceOpen} controller={theme} copy={copy} onClose={() => setAppearanceOpen(false)} />
    </MessagingLayout>
  );
}

interface HeadingProps {
  readonly selected: Channel | null;
  readonly sidebarCollapsed: boolean;
  readonly trafficLightsVisible: boolean;
  readonly onExpandSidebar: () => void;
  readonly onOpenSearch: () => void;
}

function ConversationHeading({ selected, sidebarCollapsed, trafficLightsVisible, onExpandSidebar, onOpenSearch }: HeadingProps) {
  return (
    <header className="tl-workspace-header" data-tauri-drag-region>
      {sidebarCollapsed ? (
        <div className="tl-collapsed-lead">
          {trafficLightsVisible ? <span className="tl-traffic-gutter" aria-hidden="true" data-tauri-drag-region /> : null}
          <button type="button" className="tl-icon-btn" aria-label="展开侧栏" title="展开侧栏" onClick={onExpandSidebar}>
            <Icon name="sidebar" />
          </button>
          <button
            type="button" className="tl-icon-btn" aria-label="打开快速搜索"
            aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K"
            title="搜索与跳转 (⌘K)" onClick={onOpenSearch}
          >
            <Icon name="search" />
          </button>
        </div>
      ) : null}
      <div className="tl-heading-group">
        <span className="tl-heading-hash" aria-hidden="true">#</span>
        <h1>{selected?.name ?? "选择一个频道"}</h1>
        {selected ? <small>· {selected.memberCount > 0 ? `${selected.memberCount} 位成员` : "频道"}</small> : null}
      </div>
      <span role="status" aria-live="polite" className="tl-visually-hidden">
        {selected ? `已打开 ${selected.name}` : ""}
      </span>
    </header>
  );
}

function DirectoryBanner({ status, connection }: { readonly status: DirectoryStatus; readonly connection: ConnectionState }) {
  const labels: Partial<Record<DirectoryStatus, string>> = {
    retrying: "暂时无法载入频道，恢复连接后会自动重试。",
    denied: "没有访问频道的权限。",
    failed: "频道加载失败，请重新打开窗口后重试。",
  };
  const label = labels[status];
  return label ? <div className="tl-banner" role="status">{label}</div> : <OfflineBanner state={connection} />;
}
