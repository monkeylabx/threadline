import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Message } from "../repository.ts";
import { dayLabel, dayStarts } from "./day.ts";
import { identityRole } from "./identity.ts";
import { classifyTimelineUpdate, isNearBottom, resolveTimelineScrollAction } from "./timeline-scroll.ts";

interface TimelineProps {
  readonly channelId: string | null;
  readonly channelName: string;
  readonly messages: readonly Message[];
  /** Current time in Unix ms, for relative day labels. */
  readonly now: number;
}

function pinToBottom(element: HTMLElement | null) {
  if (element !== null) element.scrollTop = element.scrollHeight;
}

function useTimelinePin(channelId: string | null, messages: readonly Message[]) {
  const scrollerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const prevChannelRef = useRef<string | null>(channelId);
  const prevTailRef = useRef<string | null>(null);
  const prevHeightRef = useRef(0);
  const [hasUnseen, setHasUnseen] = useState(false);

  useLayoutEffect(() => {
    const update = classifyTimelineUpdate(prevChannelRef.current, prevTailRef.current, channelId, messages);
    const channelChanged = prevChannelRef.current !== channelId;
    prevChannelRef.current = channelId;
    prevTailRef.current = messages.at(-1)?.eventId ?? null;
    if (channelChanged) pinnedRef.current = true;
    const action = resolveTimelineScrollAction(update, pinnedRef.current);
    if (action.scrollToBottom) {
      pinToBottom(scrollerRef.current);
      pinnedRef.current = true;
    }
    if (action.nextUnseen !== null) setHasUnseen(action.nextUnseen);
  }, [channelId, messages]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null || typeof ResizeObserver === "undefined") return;
    prevHeightRef.current = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      prevHeightRef.current = scroller.clientHeight;
      if (pinnedRef.current) pinToBottom(scroller);
    });
    observer.observe(scroller);
    if (contentRef.current !== null) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, []);

  const handleScroll = () => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    if (scroller.clientHeight < prevHeightRef.current && pinnedRef.current) {
      prevHeightRef.current = scroller.clientHeight;
      pinToBottom(scroller);
      return;
    }
    prevHeightRef.current = scroller.clientHeight;
    const atBottom = isNearBottom({
      scrollTop: scroller.scrollTop,
      clientHeight: scroller.clientHeight,
      scrollHeight: scroller.scrollHeight,
    });
    pinnedRef.current = atBottom;
    if (atBottom) setHasUnseen(false);
  };

  const jumpToLatest = () => {
    pinnedRef.current = true;
    pinToBottom(scrollerRef.current);
    setHasUnseen(false);
  };

  return { scrollerRef, contentRef, hasUnseen, handleScroll, jumpToLatest };
}

/** Ordered message list in a centered 760px column with bottom-pinning and non-yanking scroll. */
export function Timeline({ channelId, channelName, messages, now }: TimelineProps) {
  const { scrollerRef, contentRef, hasUnseen, handleScroll, jumpToLatest } = useTimelinePin(channelId, messages);
  const starts = dayStarts(messages);
  return (
    <div className="tl-timeline-wrap">
      <section ref={scrollerRef} className="tl-timeline" aria-label={`${channelName} 频道消息`} onScroll={handleScroll}>
        <div ref={contentRef} className="tl-column">
          {messages.length === 0 ? <p className="tl-empty-conversation">还没有消息，从这里开始会话</p> : null}
          <ol>
            {messages.map((message) => (
              <Fragment key={message.eventId}>
                {starts.has(message.eventId) && message.sentAtMs !== undefined
                  ? <li className="tl-day" data-testid="day-divider"><span>{dayLabel(message.sentAtMs, now)}</span></li>
                  : null}
                <MessageItem message={message} />
              </Fragment>
            ))}
          </ol>
        </div>
      </section>
      {hasUnseen ? (
        <button type="button" className="tl-jump-latest" onClick={jumpToLatest}>
          ↓ 有新消息
        </button>
      ) : null}
    </div>
  );
}

function MessageItem({ message }: { readonly message: Message }) {
  return (
    <li className="tl-message" data-state={message.state} data-testid="message">
      <span className="tl-avatar" data-identity={identityRole(message.authorName)} aria-hidden="true">
        {message.authorName.slice(0, 1)}
      </span>
      <div className="tl-message-content">
        <div className="tl-message-meta">
          <strong>{message.authorName}</strong>
          <time>{message.sentAt}</time>
          {message.state === "pending" ? <span className="tl-pending-mark">发送中…</span> : null}
        </div>
        <p>{message.body}</p>
      </div>
    </li>
  );
}
