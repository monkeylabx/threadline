import type { RefObject } from "react";
import type { Channel, ConnectionState } from "../repository.ts";
import { Icon } from "./Icon.tsx";

interface SidebarProps {
  readonly organization: string;
  readonly connection: ConnectionState;
  readonly channels: readonly Channel[];
  readonly selectedChannelId: string | null;
  readonly onSelect: (channelId: string) => void;
  /** Total unread count across every channel, including rows hidden by search. */
  readonly totalUnread: number;
  readonly searchOpen: boolean;
  readonly query: string;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly onToggleSearch: () => void;
  readonly onQueryChange: (value: string) => void;
  readonly onCloseSearch: () => void;
  readonly onCollapse: () => void;
}

/** V35 compact sidebar: org header, 3-tab switch, channel list, zero-hover user row. */
export function Sidebar(props: SidebarProps) {
  const online = props.connection === "online";
  return (
    <nav className="tl-sidebar" aria-label="频道导航">
      <SidebarHeader
        organization={props.organization}
        searchOpen={props.searchOpen}
        onToggleSearch={props.onToggleSearch}
        onCollapse={props.onCollapse}
      />
      <SegmentedSwitch totalUnread={props.totalUnread} />
      {props.searchOpen ? (
        <div className="tl-search-wrap">
          <label className="tl-search">
            <Icon name="search" />
            <input
              ref={props.searchRef}
              type="search"
              aria-label="搜索频道"
              placeholder="搜索频道…"
              value={props.query}
              onChange={(event) => props.onQueryChange(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") props.onCloseSearch(); }}
            />
          </label>
        </div>
      ) : null}
      <div className="tl-sidebar-scroll">
        <ChannelSection channels={props.channels} selectedChannelId={props.selectedChannelId} onSelect={props.onSelect} />
      </div>
      <footer className="tl-user-row" title={online ? "林嘉 · 消息连接正常" : "林嘉 · 消息连接已离线"}>
        <span className="tl-user-avatar" aria-hidden="true">林</span>
        <span className="tl-user-name">林嘉</span>
        <span className={`tl-status-dot ${online ? "is-online" : "is-offline"}`} aria-hidden="true" />
        <span className="tl-visually-hidden">{online ? "消息连接正常" : "消息连接已离线"}</span>
      </footer>
    </nav>
  );
}

interface SidebarHeaderProps {
  readonly organization: string;
  readonly searchOpen: boolean;
  readonly onToggleSearch: () => void;
  readonly onCollapse: () => void;
}

function SidebarHeader({ organization, searchOpen, onToggleSearch, onCollapse }: SidebarHeaderProps) {
  return (
    <>
      <div className="tl-sidebar-top" data-tauri-drag-region>
        <span className="tl-traffic-gutter" aria-hidden="true" data-tauri-drag-region />
        <div className="tl-sidebar-tools">
          <button type="button" className="tl-search-chip" aria-label="打开频道搜索" aria-expanded={searchOpen} title="搜索频道 (⌘K)" onClick={onToggleSearch}>
            <Icon name="search" /><span>⌘K</span>
          </button>
          <button type="button" className="tl-icon-btn" aria-label="收起侧栏" title="收起侧栏" onClick={onCollapse}>
            <Icon name="sidebar" />
          </button>
        </div>
      </div>
      <div className="tl-org-wrap">
        <div className="tl-org-row">
          <span className="tl-org-badge" aria-hidden="true">{organization.slice(0, 1)}</span>
          <strong className="tl-org-name">{organization}</strong>
          <span className="tl-org-chevron" aria-hidden="true"><Icon name="chevron" /></span>
        </div>
      </div>
    </>
  );
}

function SegmentedSwitch({ totalUnread }: { readonly totalUnread: number }) {
  const hasUnread = totalUnread > 0;
  return (
    <div className="tl-seg-wrap">
      <div className="tl-seg-track" role="group" aria-label="应用">
        <button
          type="button"
          className="tl-seg-btn"
          aria-label="消息"
          title={hasUnread ? "消息 · 有未读" : "消息"}
          aria-pressed="true"
        >
          <span>消息</span>
          {hasUnread ? <span className="tl-seg-count" data-testid="message-signal">{totalUnread}</span> : null}
        </button>
        <button
          type="button"
          className="tl-seg-btn"
          aria-label="私人工作"
          disabled
          title="私人工作将在任务接入后开放"
        >
          <span>工作</span>
        </button>
        <button
          type="button"
          className="tl-seg-btn"
          aria-label="待办"
          disabled
          title="审批待办将在任务接入后开放"
        >
          <span>待办</span>
        </button>
      </div>
    </div>
  );
}

interface ChannelSectionProps {
  readonly channels: readonly Channel[];
  readonly selectedChannelId: string | null;
  readonly onSelect: (channelId: string) => void;
}

function ChannelSection({ channels, selectedChannelId, onSelect }: ChannelSectionProps) {
  return (
    <section className="tl-sidebar-section" aria-labelledby="tl-channels-title">
      <div className="tl-section-head">
        <span id="tl-channels-title">频道</span>
        <button
          type="button"
          className="tl-section-add"
          disabled
          aria-label="新建会话"
          title="会话创建尚未接入"
        >
          <Icon name="plus" />
        </button>
      </div>
      {channels.length === 0 ? <p className="tl-no-channels">没有匹配的频道</p> : null}
      <ul>
        {channels.map((channel) => (
          <li key={channel.channelId}>
            <button
              type="button"
              className="tl-channel"
              aria-current={channel.channelId === selectedChannelId ? "true" : undefined}
              data-unread={channel.unread > 0 ? "true" : undefined}
              onClick={() => onSelect(channel.channelId)}
            >
              <span className="tl-hash" aria-hidden="true">#</span>
              <span className="tl-name">{channel.name}</span>
              {channel.unread > 0 ? (
                <strong className="tl-unread" aria-label={`${channel.unread} 条未读`}>{channel.unread}</strong>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
