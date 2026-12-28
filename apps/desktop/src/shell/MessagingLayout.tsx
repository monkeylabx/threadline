import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Channel, ConnectionState } from "../repository.ts";
import { Sidebar } from "./Sidebar.tsx";

const DEFAULT_SIDEBAR_WIDTH = 232;
const MIN_SIDEBAR_WIDTH = 208;
const MAX_SIDEBAR_WIDTH = 320;

interface LayoutProps {
  readonly organization: string;
  readonly channels: readonly Channel[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly connection: ConnectionState;
  readonly sidebarCollapsed: boolean;
  readonly trafficLightsVisible: boolean;
  readonly appearanceHint: string;
  readonly onOpenSearch: () => void;
  readonly onToggleAppearance: () => void;
  readonly onToggleSidebar: () => void;
  readonly children: ReactNode;
}

/** V35 two-pane window frame. Channel data remains owned by the configured Repository. */
export function MessagingLayout(props: LayoutProps) {
  const [width, setWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const totalUnread = props.channels.reduce((sum, channel) => sum + channel.unread, 0);

  return (
    <main
      className="tl-shell"
      aria-label="Threadline"
      data-tl-interaction-scope
      data-sidebar-collapsed={props.sidebarCollapsed ? "true" : undefined}
      data-traffic-lights={props.trafficLightsVisible ? "visible" : "hidden"}
      style={{ "--tl-sidebar-width": `${width}px` } as CSSProperties}
    >
      {!props.sidebarCollapsed ? (
        <div className="tl-sidebar-pane" id="tl-sidebar-pane">
          <Sidebar
            organization={props.organization}
            channels={props.channels}
            selectedChannelId={props.selectedId}
            onSelect={props.onSelect}
            connection={props.connection}
            totalUnread={totalUnread}
            trafficLightsVisible={props.trafficLightsVisible}
            appearanceHint={props.appearanceHint}
            onOpenSearch={props.onOpenSearch}
            onToggleAppearance={props.onToggleAppearance}
            onCollapse={props.onToggleSidebar}
          />
          <SidebarResize width={width} onChange={setWidth} />
        </div>
      ) : null}
      {props.children}
    </main>
  );
}

function SidebarResize({ width, onChange }: { readonly width: number; readonly onChange: (width: number) => void }) {
  const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const clamp = (value: number) => onChange(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, value)));

  return (
    <div
      className="tl-sidebar-resizer"
      role="separator"
      tabIndex={0}
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      aria-controls="tl-sidebar-pane"
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      aria-valuenow={width}
      onDoubleClick={() => onChange(DEFAULT_SIDEBAR_WIDTH)}
      onKeyDown={(event) => {
        const next = { ArrowLeft: width - 10, ArrowRight: width + 10, Home: MIN_SIDEBAR_WIDTH, End: MAX_SIDEBAR_WIDTH }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        clamp(next);
      }}
      onPointerDown={(event) => {
        drag.current = { x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerMove={(event) => {
        const origin = drag.current;
        if (!origin || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        clamp(origin.width + event.clientX - origin.x);
      }}
    />
  );
}
