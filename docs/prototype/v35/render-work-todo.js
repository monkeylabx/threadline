import { ICONS, PUBLISH_TARGETS } from "./fixtures.js";
import { escapeHtml, renderCollapsedLead } from "./render-shared.js";

function renderPublishPopover(state, work) {
  if (!state.publishPopoverOpen) return "";
  const targets = PUBLISH_TARGETS.map((target) => {
    const suffix = work.publishedTo === target ? "（已发）" : "→";
    return `<button type="button" data-publish-to="${escapeHtml(target)}" class="v35-publish-row">
      <span class="v35-strong">${escapeHtml(target)}</span>
      <span class="v35-accent">发布 ${suffix}</span>
    </button>`;
  }).join("");

  return `<div class="v35-popover v35-publish-popover" role="dialog" aria-label="显式发布成果">
    <div class="v35-publish-head">
      <span class="v35-strong">显式发布成果</span>
      <button type="button" data-action="close-publish" class="v35-icon-btn" aria-label="关闭发布窗口">${ICONS.close}</button>
    </div>
    <p class="v35-publish-note">只发布当前选定成果摘要，不会同步私人对话过程。</p>
    <div class="v35-publish-list">${targets}</div>
  </div>`;
}

function renderArtifactCard(artifact, expanded) {
  if (!artifact) return "";
  const diffHtml = expanded
    ? `<div class="v35-diff-body">${artifact.preview.map((line) => `<div class="v35-diff-line is-${line.type}">${escapeHtml(line.text)}</div>`).join("")}</div>`
    : "";

  return `<div class="v35-card v35-artifact-card">
    <div class="v35-artifact-head">
      <div class="v35-artifact-info">
        <span class="v35-muted v35-shrink-0">${ICONS.file}</span>
        <div class="v35-min-w-0">
          <div class="v35-artifact-title">${escapeHtml(artifact.title)}</div>
          <div class="v35-artifact-file">${escapeHtml(artifact.file)}</div>
        </div>
      </div>
      <div class="v35-artifact-stats">
        <span class="v35-mono"><span class="v35-add">+${artifact.added}</span> <span class="v35-del">-${artifact.removed}</span></span>
        <button type="button" data-action="toggle-diff" class="v35-ghost-btn">${expanded ? "收起" : "展开"}</button>
      </div>
    </div>
    ${diffHtml}
    <div class="v35-artifact-foot">
      <span class="v35-check-ok"><span class="v35-dot is-done"></span>${escapeHtml(artifact.checks)}</span>
      <button type="button" data-action="toggle-publish" class="v35-link-btn">仅发布此成果 →</button>
    </div>
  </div>`;
}

function renderWorkTurn(turn, diffExpanded) {
  const isAgent = turn.role === "agent";
  const avatar = isAgent
    ? `<div class="v35-avatar-agent" aria-hidden="true">${ICONS.spark}</div>`
    : '<div class="v35-avatar-md v35-avatar-self" aria-hidden="true">林</div>';

  return `<article class="v35-work-turn">
    ${avatar}
    <div class="v35-msg-content">
      <div class="v35-msg-head">
        <span class="v35-msg-author">${isAgent ? "Atlas" : "林嘉"}</span>
        ${isAgent ? '<span class="v35-agent-tag">Agent</span>' : ""}
        <span class="v35-msg-time">${escapeHtml(turn.time)}</span>
      </div>
      <p class="v35-msg-body">${escapeHtml(turn.body)}</p>
      ${renderArtifactCard(turn.artifact, diffExpanded)}
    </div>
  </article>`;
}

export function renderWorkPane(state, snap) {
  const { work } = snap;
  const hasDraft = state.workDraft.trim().length > 0;
  const statusLabel = work.publishedTo ? `已发布到 ${escapeHtml(work.publishedTo)}` : "仅本地草稿";
  const turns = work.turns.map((turn) => renderWorkTurn(turn, state.diffExpanded)).join("");

  return `<header class="v35-pane-head">
    <div class="v35-head-left v35-min-w-0">
      ${renderCollapsedLead(state)}
      <h1 class="v35-head-title v35-truncate">${escapeHtml(work.title)}</h1>
      <span class="v35-head-meta v35-inline-meta">· ${ICONS.lock}<span>${statusLabel}</span></span>
    </div>
    <button type="button" data-action="toggle-publish" class="v35-head-pill">
      <span>发布到频道</span>${ICONS.arrowUpRight}
    </button>
  </header>
  ${renderPublishPopover(state, work)}
  <div id="v35-work-scroller" class="v35-scroller v35-thin-scroll">
    <div class="v35-column v35-work-turns">${turns}</div>
  </div>
  <div class="v35-dock">
    <div class="v35-column">
      <div class="v35-island">
        <div class="v35-island-input-wrap">
          <textarea id="v35-work-input" rows="2" class="v35-textarea" placeholder="在私人工作中继续与 Atlas 推进（仅本地保存，不会自动发到频道）…" aria-label="私人工作输入框">${escapeHtml(state.workDraft)}</textarea>
        </div>
        <div class="v35-island-foot">
          <div class="v35-island-tools">
            <span class="v35-workspace-chip">${ICONS.folder}<span>${escapeHtml(work.workspace)}</span></span>
            <button type="button" data-action="noop" class="v35-round-btn" title="添加本地文件" aria-label="添加本地文件">${ICONS.clip}</button>
          </div>
          <button type="button" data-action="send-work" class="v35-send-btn ${hasDraft ? "is-ready" : ""}">
            <span>发送</span>${ICONS.sendUp}
          </button>
        </div>
      </div>
    </div>
  </div>`;
}

function getTodoStatus(todo) {
  if (todo.decision === "approved") {
    return { tone: "is-done", text: todo.kind === "approval" ? "已批准（一次性）" : "已确认成果" };
  }
  if (todo.decision === "rejected") {
    return { tone: "is-danger", text: todo.kind === "approval" ? "已拒绝" : "已退回修订" };
  }
  return { tone: "is-warn", text: "等待确认" };
}

function renderTodoDoc(todo) {
  const listTitle = todo.kind === "approval"
    ? `精确授权路径（${todo.entries.length} 项）`
    : `变更文件清单（${todo.entries.length} 项）`;
  const listHint = todo.kind === "approval" ? "超出范围自动拒绝" : "仅本地分支";
  const entryRows = todo.entries.map((entry) => `<div class="v35-entry-row">
    <div class="v35-entry-path-wrap">
      <span class="v35-muted v35-shrink-0">${ICONS.file}</span>
      <span class="v35-entry-path">${escapeHtml(entry.path)}</span>
    </div>
    <span class="v35-entry-tag is-${entry.tone}">${escapeHtml(entry.tag)}</span>
  </div>`).join("");

  return `<div class="v35-scroller v35-thin-scroll v35-todo-scroll">
    <div class="v35-column v35-todo-doc">
      <div class="v35-todo-head">
        <h1 class="v35-todo-title">${escapeHtml(todo.title)}</h1>
        <div class="v35-todo-meta">
          <span class="v35-actor-chip"><span class="v35-actor-badge">${ICONS.spark}</span>${escapeHtml(todo.actor)}</span>
          <span aria-hidden="true">·</span>
          <span>来自 ${escapeHtml(todo.source)}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(todo.scopeLabel)}</span>
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(todo.time)}</span>
        </div>
      </div>
      <p class="v35-todo-summary">${escapeHtml(todo.summary)}</p>
      <section class="v35-card" aria-label="${escapeHtml(listTitle)}">
        <div class="v35-card-head">
          <span class="v35-strong">${listTitle}</span>
          <span class="v35-muted">${listHint}</span>
        </div>
        <div class="v35-entry-list">${entryRows}</div>
      </section>
    </div>
  </div>`;
}

function renderTodoDecisionBar(todo, status) {
  const actions = todo.decision
    ? `<span class="v35-status-text ${status.tone}">${status.text}</span>
       <button type="button" data-todo-reset="${todo.id}" class="v35-btn-pill-secondary">重置演示</button>`
    : `<button type="button" data-todo-decide="rejected" data-todo-id="${todo.id}" class="v35-btn-pill-secondary">${escapeHtml(todo.secondaryLabel)}</button>
       <button type="button" data-todo-decide="approved" data-todo-id="${todo.id}" class="v35-btn-pill-primary">${escapeHtml(todo.primaryLabel)}</button>`;

  return `<div class="v35-dock">
    <div class="v35-column">
      <div class="v35-decision-bar">
        <div class="v35-decision-note">
          <span class="v35-accent v35-shrink-0">${ICONS.shield}</span>
          <span class="v35-truncate">${escapeHtml(todo.footnote)}</span>
        </div>
        <div class="v35-decision-actions">${actions}</div>
      </div>
    </div>
  </div>`;
}

export function renderTodoPane(state, snap) {
  const { todo } = snap;
  const status = getTodoStatus(todo);

  return `<header class="v35-pane-head">
    <div class="v35-breadcrumb">
      ${renderCollapsedLead(state)}
      <span>待办</span>
      <span aria-hidden="true">/</span>
      <span class="v35-crumb-code">${escapeHtml(todo.code)}</span>
      <span class="v35-status-inline ${status.tone}">
        <span class="v35-dot ${status.tone}"></span>
        <span>${status.text}</span>
      </span>
    </div>
    <button type="button" data-action="jump-source" class="v35-head-pill">
      <span>前往 ${escapeHtml(todo.source)}</span>${ICONS.arrowUpRight}
    </button>
  </header>
  ${renderTodoDoc(todo)}
  ${renderTodoDecisionBar(todo, status)}`;
}
