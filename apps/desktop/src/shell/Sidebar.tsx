import type { Channel, ConnectionState } from "../repository.ts";
import { Icon } from "./Icon.tsx";

interface SidebarProps {
  readonly organization: string;
  readonly connection: ConnectionState;
  readonly channels: readonly Channel[];
  readonly selectedChannelId: string | null;
  readonly onSelect: (channelId: string) => void;
  /** Total unread count across every channel. */
  readonly totalUnread: number;
  readonly trafficLightsVisible: boolean;
  readonly appearanceHint: string;
  readonly onOpenSearch: () => void;
  readonly onToggleAppearance: () => void;
  readonly onCollapse: () => void;
}

/** V35 compact sidebar: org header, 3-tab switch, channel list, zero-hover user row. */
export function Sidebar(props: SidebarProps) {
  const online = props.connection === "online";
  const statusLabel = online ? "消息连接正常" : "消息连接已离线";
  return (
    <nav className="tl-sidebar" aria-label="频道导航">
      <SidebarHeader
        organization={props.organization}
        trafficLightsVisible={props.trafficLightsVisible}
        onOpenSearch={props.onOpenSearch}
        onCollapse={props.onCollapse}
      />
      <SegmentedSwitch totalUnread={props.totalUnread} />
      <div className="tl-sidebar-scroll">
        <ChannelSection channels={props.channels} selectedChannelId={props.selectedChannelId} onSelect={props.onSelect} />
      </div>
      <footer className="tl-user-footer">
        <button
          type="button"
          className="tl-user-row"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+, Control+,"
          title={`林嘉 · ${statusLabel} · ${props.appearanceHint}`}
          onClick={props.onToggleAppearance}
        >
          <span className="tl-user-avatar" aria-hidden="true">林</span>
          <span className="tl-user-name">林嘉</span>
          <span className={`tl-status-dot ${online ? "is-online" : "is-offline"}`} aria-hidden="true" />
          <span className="tl-visually-hidden">{statusLabel}</span>
        </button>
      </footer>
    </nav>
  );
}

interface SidebarHeaderProps {
  readonly organization: string;
  readonly trafficLightsVisible: boolean;
  readonly onOpenSearch: () => void;
  readonly onCollapse: () => void;
}

function SidebarTools({ onOpenSearch, onCollapse }: { readonly onOpenSearch: () => void; readonly onCollapse: () => void }) {
  return (
    <div className="tl-sidebar-tools">
      <button
        type="button"
        className="tl-icon-btn"
        aria-label="打开快速搜索"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        title="搜索与跳转 (⌘K)"
        onClick={onOpenSearch}
      >
        <Icon name="search" />
      </button>
      <button type="button" className="tl-icon-btn" aria-label="收起侧栏" title="收起侧栏" onClick={onCollapse}>
        <Icon name="sidebar" />
      </button>
    </div>
  );
}

function OrgIdentity({ organization }: { readonly organization: string }) {
  return (
    <div className="tl-org-row">
      <span className="tl-org-badge" aria-hidden="true">{organization.slice(0, 1)}</span>
      <strong className="tl-org-name">{organization}</strong>
      <span className="tl-org-chevron" aria-hidden="true"><Icon name="chevron" /></span>
    </div>
  );
}

function SidebarHeader({ organization, trafficLightsVisible, onOpenSearch, onCollapse }: SidebarHeaderProps) {
  if (!trafficLightsVisible) {
    return (
      <div className="tl-org-wrap is-merged" data-tauri-drag-region>
        <OrgIdentity organization={organization} />
        <SidebarTools onOpenSearch={onOpenSearch} onCollapse={onCollapse} />
      </div>
    );
  }
  return (
    <>
      <div className="tl-sidebar-top" data-tauri-drag-region>
        <span className="tl-traffic-gutter" aria-hidden="true" data-tauri-drag-region />
        <SidebarTools onOpenSearch={onOpenSearch} onCollapse={onCollapse} />
      </div>
      <div className="tl-org-wrap">
        <OrgIdentity organization={organization} />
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
