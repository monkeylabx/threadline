import { ICONS } from "./fixtures.js";
import { escapeHtml, renderCollapsedLead } from "./render-shared.js";

function renderApprovalSheet(state) {
  if (!state.approvalSheetOpen) return "";
  const todo = state.todos[0];
  const status = todo.decision === "approved"
    ? '<span class="v35-pill-status is-done">已批准（一次性）</span>'
    : todo.decision === "rejected"
      ? '<span class="v35-pill-status is-danger">已拒绝</span>'
      : '<span class="v35-pill-status is-warn">待你确认</span>';
  const paths = todo.entries.map((item) => escapeHtml(item.path)).join("<br/>");

  return `<aside class="v35-sheet" role="dialog" aria-label="权限审批 · ${escapeHtml(todo.code)}">
    <div class="v35-sheet-head">
      <div class="v35-sheet-title">
        <span class="v35-accent">${ICONS.shield}</span>
        <span>权限审批 · ${escapeHtml(todo.code)}</span>
      </div>
      <button type="button" data-action="close-approval-sheet" class="v35-icon-btn" aria-label="关闭审批面板">${ICONS.close}</button>
    </div>
    <div class="v35-sheet-body v35-thin-scroll">
      <div class="v35-kv-row"><span class="v35-muted">执行主体</span><span class="v35-strong">${escapeHtml(todo.actor)}</span></div>
      <div class="v35-kv-row"><span class="v35-muted">当前状态</span>${status}</div>
      <div class="v35-sheet-scope">
        <div class="v35-strong">${escapeHtml(todo.title)}</div>
        <div class="v35-mono-list">${paths}</div>
      </div>
      <p class="v35-sheet-summary">${escapeHtml(todo.summary)}</p>
    </div>
    <div class="v35-sheet-foot">
      <button type="button" data-todo-decide="rejected" data-todo-id="${todo.id}" class="v35-btn-secondary v35-flex-1">拒绝</button>
      <button type="button" data-todo-decide="approved" data-todo-id="${todo.id}" class="v35-btn-primary v35-flex-1">批准一次</button>
    </div>
  </aside>`;
}

function renderMessageAction(action, primaryTodo) {
  if (!action) return "";
  const isApproval = action.type === "approval";
  const decisionSuffix = isApproval && primaryTodo.decision
    ? (primaryTodo.decision === "approved" ? " · 已批准" : " · 已拒绝")
    : "";
  const stripCls = isApproval ? "is-approval" : "is-task";
  const btnCls = isApproval ? "v35-btn-primary-xs" : "v35-btn-secondary-xs";
  const actName = isApproval ? "open-approval-sheet" : "attach-scope";

  return `<div class="v35-inline-strip ${stripCls}">
    <span class="v35-strip-meta">${escapeHtml(action.meta)}${decisionSuffix}</span>
    <button type="button" data-action="${actName}" class="${btnCls}">${escapeHtml(action.label)}</button>
  </div>`;
}

function renderMessageRow(msg, primaryTodo) {
  const avatar = msg.isAgent
    ? `<div class="v35-avatar-agent" aria-hidden="true">${ICONS.spark}</div>`
    : `<div class="v35-avatar-md" style="background:${msg.color}" aria-hidden="true">${escapeHtml(msg.initials)}</div>`;
  const agentTag = msg.isAgent ? '<span class="v35-agent-tag">Agent</span>' : "";
  const badge = msg.badge ? `<span class="v35-scope-chip">${escapeHtml(msg.badge)}</span>` : "";

  return `<article class="v35-msg-row">
    <div class="v35-msg-actions">
      <button type="button" data-action="noop" class="v35-msg-act-btn">回复</button>
      <button type="button" data-action="attach-scope" class="v35-msg-act-btn is-accent">${ICONS.spark}<span>交给 Agent</span></button>
    </div>
    ${avatar}
    <div class="v35-msg-content">
      <div class="v35-msg-head">
        <span class="v35-msg-author">${escapeHtml(msg.author)}</span>
        ${agentTag}${badge}
        <span class="v35-msg-time">${escapeHtml(msg.time)}</span>
      </div>
      <p class="v35-msg-body">${escapeHtml(msg.body)}</p>
      ${renderMessageAction(msg.action, primaryTodo)}
    </div>
  </article>`;
}

function renderCommandIsland(state, channel) {
  const isAgent = state.composerMode === "agent";
  const hasDraft = state.draft.trim().length > 0;
  const placeholder = isAgent
    ? "给 Atlas 下达明确任务指令（仅限授权上下文）…"
    : `发消息到 #${channel.name}…`;
  const scopeBanner = isAgent && state.scopeAttached
    ? `<div class="v35-scope-bar">
        <div class="v35-scope-text">${ICONS.shield}<span>显式作用域：仅授权最近 2 条消息给 Atlas（不读取其他频道历史）</span></div>
        <button type="button" data-action="toggle-scope" class="v35-scope-remove">移除</button>
      </div>`
    : "";

  return `<div class="v35-dock">
    <div class="v35-column">
      <div class="v35-island ${isAgent ? "is-agent" : ""}">
        ${scopeBanner}
        <div class="v35-island-input-wrap">
          <textarea id="v35-channel-input" rows="2" class="v35-textarea" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}">${escapeHtml(state.draft)}</textarea>
        </div>
        <div class="v35-island-foot">
          <div class="v35-island-tools">
            <div class="v35-mode-pill" role="group" aria-label="输入模式">
              <button type="button" data-action="mode-message" class="v35-mode-btn ${!isAgent ? "is-active" : ""}" aria-pressed="${!isAgent}">消息</button>
              <button type="button" data-action="mode-agent" class="v35-mode-btn ${isAgent ? "is-agent-active" : ""}" aria-pressed="${isAgent}">${ICONS.spark}<span>交给 Agent</span></button>
            </div>
            <button type="button" data-action="noop" class="v35-round-btn" title="添加附件" aria-label="添加附件">${ICONS.clip}</button>
            <button type="button" data-action="noop" class="v35-round-btn" title="表情" aria-label="表情">${ICONS.smile}</button>
          </div>
          <button type="button" data-action="send" class="v35-send-btn ${hasDraft ? "is-ready" : ""}">
            <span>${isAgent ? "发起任务" : "发送"}</span>${ICONS.sendUp}
          </button>
        </div>
      </div>
    </div>
  </div>`;
}

export function renderMessagesPane(state, snap) {
  const { channel } = snap;
  const rows = (state.messages[channel.id] || [])
    .map((msg) => renderMessageRow(msg, state.todos[0]))
    .join("");

  return `<header class="v35-pane-head">
    <div class="v35-head-left">
      ${renderCollapsedLead(state)}
      <h1 class="v35-head-title"><span class="v35-muted" aria-hidden="true">#</span> ${escapeHtml(channel.name)}</h1>
      <span class="v35-head-meta">· ${channel.members} 人</span>
    </div>
    <button type="button" data-action="open-approval-sheet" class="v35-head-pill is-accent">
      待审批 · ${escapeHtml(state.todos[0].code)}
    </button>
  </header>
  <div id="v35-msg-scroller" class="v35-scroller v35-thin-scroll">
    <div class="v35-column v35-msg-list">
      <div class="v35-day-divider"><span>今天</span></div>
      ${rows}
    </div>
  </div>
  ${renderCommandIsland(state, channel)}
  ${renderApprovalSheet(state)}`;
}
