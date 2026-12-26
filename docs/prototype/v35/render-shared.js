import { ICONS } from "./fixtures.js";

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]);
}

export function renderTrafficLights() {
  return `<div class="v35-lights" aria-hidden="true">
    <span class="v35-light v35-light-close"></span>
    <span class="v35-light v35-light-min"></span>
    <span class="v35-light v35-light-max"></span>
  </div>`;
}

export function renderCollapsedLead(state) {
  if (!state.sidebarCollapsed) return "";
  return `<div class="v35-collapsed-lead">
    ${renderTrafficLights()}
    <button type="button" class="v35-icon-btn" data-action="toggle-sidebar" title="展开侧栏" aria-label="展开侧栏">
      ${ICONS.sidebar}
    </button>
    <button
      type="button"
      class="v35-icon-btn"
      data-action="open-search"
      title="快速搜索与跳转 (⌘K)"
      aria-label="快速搜索与跳转"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
    >${ICONS.search}</button>
  </div>`;
}
