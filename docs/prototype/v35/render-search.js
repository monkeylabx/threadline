import { ICONS } from "./fixtures.js";
import { escapeHtml } from "./render-shared.js";
import { clampSearchIndex, filterSearchEntries } from "./search.js";

function renderEntryIcon(entry) {
  if (entry.kind === "channel") return '<span class="v35-hash" aria-hidden="true">#</span>';
  if (entry.kind === "work") return `<span class="v35-row-icon" aria-hidden="true">${ICONS.lock}</span>`;
  return `<span class="v35-row-icon is-approval" aria-hidden="true">${ICONS.shield}</span>`;
}

function renderSearchRow(entry, index, activeIndex) {
  const active = index === activeIndex ? "is-active" : "";
  const unread = entry.unread ? `<span class="v35-unread-pill">${entry.unread}</span>` : "";
  const enterHint = index === activeIndex ? '<span class="v35-kbd" aria-hidden="true">↵</span>' : "";
  return `<button type="button" class="v35-palette-item ${active}" data-search-kind="${entry.kind}" data-search-id="${escapeHtml(entry.id)}" data-search-idx="${index}">
    ${renderEntryIcon(entry)}
    <span class="v35-truncate v35-flex-1">${escapeHtml(entry.label)}</span>
    <span class="v35-palette-meta">
      <span class="v35-truncate">${escapeHtml(entry.meta)}</span>
      ${unread}
      ${enterHint}
    </span>
  </button>`;
}

export function renderSearchResults(state) {
  const entries = filterSearchEntries(state);
  if (!entries.length) {
    return '<div class="v35-palette-empty">没有匹配的结果</div>';
  }
  const activeIndex = clampSearchIndex(state.searchIndex, entries.length);
  let lastGroup = "";
  const chunks = [];
  entries.forEach((entry, index) => {
    if (entry.group !== lastGroup) {
      chunks.push(`<div class="v35-palette-group">${escapeHtml(entry.group)}</div>`);
      lastGroup = entry.group;
    }
    chunks.push(renderSearchRow(entry, index, activeIndex));
  });
  return chunks.join("");
}

export function renderSearchPalette(state) {
  if (!state.searchOpen) return "";
  return `<div class="v35-search-scrim" data-action="close-search">
    <div class="v35-palette" role="dialog" aria-modal="true" aria-label="快速搜索与跳转">
      <div class="v35-palette-head">
        <span class="v35-muted" aria-hidden="true">${ICONS.search}</span>
        <input
          id="v35-search-input"
          class="v35-palette-input"
          type="search"
          aria-label="搜索频道、私人工作或待办"
          placeholder="跳转到频道、私人工作或待办…"
          value="${escapeHtml(state.searchQuery)}"
          autocomplete="off"
        />
        <span class="v35-kbd" aria-hidden="true">ESC</span>
      </div>
      <div id="v35-search-results" class="v35-palette-list v35-thin-scroll">
        ${renderSearchResults(state)}
      </div>
      <div class="v35-palette-foot">
        <span>↑↓ 选择 · Enter 跳转</span>
        <span>Esc 关闭</span>
      </div>
    </div>
  </div>`;
}
