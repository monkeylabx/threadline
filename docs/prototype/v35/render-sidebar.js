import { CHANNELS, DMS, ICONS } from "./fixtures.js";
import { escapeHtml, renderTrafficLights } from "./render-shared.js";

function renderOrgPopover(state) {
  if (!state.orgMenuOpen) return "";
  return `<div class="v35-popover v35-org-popover" role="menu" aria-label="切换企业组织">
    <div class="v35-popover-label">切换企业组织</div>
    <button type="button" role="menuitem" data-action="close-org" class="v35-org-item is-current">
      <span class="v35-org-mini is-primary">北</span>
      <span class="v35-truncate v35-flex-1">北辰科技</span>
      <span class="v35-accent">${ICONS.check}</span>
    </button>
    <button type="button" role="menuitem" data-action="close-org" class="v35-org-item">
      <span class="v35-org-mini is-alt">研</span>
      <span class="v35-truncate v35-flex-1">研发沙盒组织</span>
    </button>
    <div class="v35-popover-divider"></div>
    <button type="button" role="menuitem" data-action="close-org" class="v35-org-item v35-muted">
      ${ICONS.plusSm}<span>加入或创建组织…</span>
    </button>
  </div>`;
}

function renderMessageGroups(state) {
  const channels = CHANNELS.map((ch) => {
    const active = ch.id === state.channelId ? "is-active" : "";
    const unread = ch.unread ? `<span class="v35-unread-pill">${ch.unread}</span>` : "";
    return `<button type="button" data-channel="${ch.id}" class="v35-nav-row ${active}" ${active ? 'aria-current="page"' : ""}>
      <span class="v35-hash" aria-hidden="true">#</span>
      <span class="v35-truncate v35-flex-1">${escapeHtml(ch.name)}</span>
      ${unread}
    </button>`;
  }).join("");

  const dms = DMS.map((dm) => `<button type="button" data-action="noop" class="v35-nav-row">
    <span class="v35-avatar-xs" style="background:${dm.color}">${escapeHtml(dm.initials)}</span>
    <span class="v35-truncate v35-flex-1">${escapeHtml(dm.name)}</span>
  </button>`).join("");

  return `<div class="v35-section">
    <div class="v35-section-head">
      <span>频道</span>
      <button type="button" data-action="noop" class="v35-section-add" title="新建频道" aria-label="新建频道">${ICONS.plusSm}</button>
    </div>
    <div class="v35-list">${channels}</div>
  </div>
  <div class="v35-section">
    <div class="v35-section-head">
      <span>私聊</span>
      <button type="button" data-action="noop" class="v35-section-add" title="发起私聊" aria-label="发起私聊">${ICONS.plusSm}</button>
    </div>
    <div class="v35-list">${dms}</div>
  </div>`;
}

function renderWorkRow(work, activeId) {
  const active = work.id === activeId ? "is-active" : "";
  const icon = work.publishedTo ? ICONS.arrowUpRight : ICONS.lock;
  const status = work.publishedTo ? `已发 ${escapeHtml(work.publishedTo)}` : "本地草稿";
  return `<button type="button" data-work="${work.id}" class="v35-two-line-row ${active}" ${active ? 'aria-current="page"' : ""}>
    <div class="v35-two-line-top">
      <span class="v35-row-icon">${icon}</span>
      <span class="v35-two-line-title">${escapeHtml(work.title)}</span>
    </div>
    <div class="v35-two-line-meta">
      <span class="v35-truncate">${status}</span>
      <span class="v35-shrink-0">${escapeHtml(work.updated)}</span>
    </div>
  </button>`;
}

function renderTodoRow(todo, activeId) {
  const active = todo.id === activeId ? "is-active" : "";
  const iconTone = todo.decision
    ? "is-done"
    : (todo.kind === "approval" ? "is-approval" : "is-deliverable");
  const icon = todo.kind === "approval" ? ICONS.shield : ICONS.checkCircle;
  const titleCls = todo.decision ? "is-done" : "";
  return `<button type="button" data-todo="${todo.id}" class="v35-two-line-row ${active}" ${active ? 'aria-current="page"' : ""}>
    <div class="v35-two-line-top">
      <span class="v35-row-icon ${iconTone}">${icon}</span>
      <span class="v35-two-line-title ${titleCls}">${escapeHtml(todo.title)}</span>
    </div>
    <div class="v35-two-line-meta">
      <span class="v35-truncate">${escapeHtml(todo.source)} · ${escapeHtml(todo.kindLabel)}</span>
      <span class="v35-shrink-0">${escapeHtml(todo.time)}</span>
    </div>
  </button>`;
}

function renderContextList(state) {
  if (state.nav === "messages") return renderMessageGroups(state);
  if (state.nav === "work") {
    const drafts = state.works.filter((item) => !item.publishedTo);
    const published = state.works.filter((item) => item.publishedTo);
    const draftHtml = drafts.length
      ? drafts.map((item) => renderWorkRow(item, state.workId)).join("")
      : '<div class="v35-empty-hint">暂无本地草稿</div>';
    const pubHtml = published.length
      ? `<div class="v35-section"><div class="v35-section-head"><span>已发布</span></div><div class="v35-list-spaced">${published.map((item) => renderWorkRow(item, state.workId)).join("")}</div></div>`
      : "";
    return `<div class="v35-section">
      <div class="v35-section-head">
        <span>本地草稿</span>
        <button type="button" data-action="new-work" class="v35-section-add" title="新建私人工作" aria-label="新建私人工作">${ICONS.plusSm}</button>
      </div>
      <div class="v35-list-spaced">${draftHtml}</div>
    </div>${pubHtml}`;
  }
  const openTodos = state.todos.filter((item) => !item.decision);
  const doneTodos = state.todos.filter((item) => item.decision);
  const openHtml = openTodos.length
    ? openTodos.map((item) => renderTodoRow(item, state.todoId)).join("")
    : '<div class="v35-empty-hint">全部处理完毕</div>';
  const doneHtml = doneTodos.length
    ? `<div class="v35-section"><div class="v35-section-head"><span>已处理</span></div><div class="v35-list-spaced">${doneTodos.map((item) => renderTodoRow(item, state.todoId)).join("")}</div></div>`
    : "";
  return `<div class="v35-section">
    <div class="v35-section-head"><span>待处理</span></div>
    <div class="v35-list-spaced">${openHtml}</div>
  </div>${doneHtml}`;
}

export function renderSidebar(state, snap) {
  if (state.sidebarCollapsed) return "";
  const tabs = [
    ["messages", "消息", snap.unreadCount ? String(snap.unreadCount) : ""],
    ["work", "工作", ""],
    ["todo", "待办", snap.pendingCount ? String(snap.pendingCount) : ""],
  ];
  const tabsHtml = tabs.map(([key, label, badge]) => {
    const active = state.nav === key ? "is-active" : "";
    const count = badge ? `<span class="v35-seg-count">${badge}</span>` : "";
    return `<button type="button" data-nav="${key}" class="v35-seg-btn ${active}" aria-pressed="${state.nav === key}">
      <span>${label}</span>${count}
    </button>`;
  }).join("");

  return `<aside class="v35-sidebar" aria-label="工作空间与导航">
    <div class="v35-side-top">
      ${renderTrafficLights()}
      <div class="v35-side-tools">
        <button
          type="button"
          data-action="open-search"
          class="v35-icon-btn"
          title="快速搜索与跳转 (⌘K)"
          aria-label="快速搜索与跳转"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+K Control+K"
        >${ICONS.search}</button>
        <button type="button" data-action="toggle-sidebar" class="v35-icon-btn" title="折叠侧栏" aria-label="折叠侧栏">
          ${ICONS.sidebar}
        </button>
      </div>
    </div>
    <div class="v35-org-wrap">
      <button type="button" data-action="toggle-org" class="v35-org-trigger" aria-expanded="${state.orgMenuOpen}" aria-haspopup="menu" title="切换或管理组织">
        <span class="v35-org-badge" aria-hidden="true">北</span>
        <span class="v35-org-name">北辰科技</span>
        <span class="v35-org-chevron ${state.orgMenuOpen ? "is-open" : ""}">${ICONS.chevron}</span>
      </button>
    </div>
    <nav class="v35-seg-wrap" aria-label="主视图切换">
      <div class="v35-seg-track">${tabsHtml}</div>
    </nav>
    ${renderOrgPopover(state)}
    <div class="v35-side-scroll v35-thin-scroll">
      ${renderContextList(state)}
    </div>
    <div class="v35-user-row" title="林嘉 · 在线">
      <span class="v35-avatar-sm">林</span>
      <span class="v35-user-name">林嘉</span>
      <span class="v35-online-dot" aria-label="在线"></span>
    </div>
  </aside>`;
}
