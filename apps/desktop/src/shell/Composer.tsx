import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon.tsx";

interface ComposerProps {
  readonly channelName: string;
  readonly disabled: boolean;
  readonly onSend: (body: string) => void;
}

/** Sizes the field to its content; the stylesheet's min/max-height clamp the result. */
function fitField(field: HTMLTextAreaElement) {
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}

/** V35 Floating Command Island composer; Enter sends, Shift+Enter inserts a newline. */
export function Composer({ channelName, disabled, onSend }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const swallowEnterNewline = useRef(false);
  useLayoutEffect(() => { if (field.current) fitField(field.current); }, [draft]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const body = draft.trim();
    if (body === "" || disabled) return;
    onSend(body);
    setDraft("");
  };

  return (
    <div className="tl-composer">
      <div className="tl-column">
        <form className="tl-island" onSubmit={submit}>
          <label htmlFor="tl-composer-input" className="tl-visually-hidden">{`发消息到 ${channelName} 频道`}</label>
          <textarea
            id="tl-composer-input"
            ref={field}
            rows={1}
            value={draft}
            placeholder={`发消息到 #${channelName}…`}
            disabled={disabled}
            onChange={(event) => {
              if (swallowEnterNewline.current && event.target.value === "\n") {
                swallowEnterNewline.current = false;
                return;
              }
              swallowEnterNewline.current = false;
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                swallowEnterNewline.current = true;
                submit();
              }
            }}
            onKeyUp={(event) => { if (event.key === "Enter") swallowEnterNewline.current = false; }}
          />
          <ComposerToolbar sendDisabled={disabled || draft.trim() === ""} />
        </form>
      </div>
    </div>
  );
}

function ComposerToolbar({ sendDisabled }: { readonly sendDisabled: boolean }) {
  return (
    <div className="tl-composer-toolbar">
      <div className="tl-composer-tools">
        <div className="tl-mode-pill" role="group" aria-label="输入模式">
          <button type="button" className="tl-mode-btn" aria-pressed="true">消息</button>
          <button type="button" className="tl-mode-btn" disabled title="Agent 任务派发将在任务接入后开放">
            <Icon name="spark" /><span>交给 Agent</span>
          </button>
        </div>
        <button type="button" className="tl-tool-btn" disabled aria-label="添加附件" title="附件上传尚未接入">
          <Icon name="clip" />
        </button>
      </div>
      <button type="submit" data-tl-control="primary" className="tl-send" aria-label="发送" disabled={sendDisabled}>
        <span>发送</span><Icon name="sendUp" />
      </button>
    </div>
  );
}
