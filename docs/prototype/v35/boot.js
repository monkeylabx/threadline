import { renderMessagesPane } from "./render-messages.js";
import { renderSearchPalette, renderSearchResults } from "./render-search.js";
import { escapeHtml } from "./render-shared.js";
import { renderSidebar } from "./render-sidebar.js";
import { renderTodoPane, renderWorkPane } from "./render-work-todo.js";
import { activateSearchEntry, clampSearchIndex, filterSearchEntries, moveSearchIndex } from "./search.js";
import {
  applyV35Action,
  createPrivateWork,
  createV35State,
  decideTodo,
  getV35Snapshot,
  publishPrivateWork,
  selectV35Item,
  selectV35Nav,
  sendChannelMessage,
  sendWorkTurn,
} from "./state.js";

const CLICK_SELECTOR = [
  "[data-channel]",
  "[data-work]",
  "[data-todo]",
  "[data-nav]",
  "[data-publish-to]",
  "[data-todo-decide]",
  "[data-todo-reset]",
  "[data-search-kind]",
  "[data-action]",
].join(",");

const DATASET_DISPATCH = [
  ["channel", (s, d) => selectV35Item(s, "channel", d.channel)],
  ["work", (s, d) => selectV35Item(s, "work", d.work)],
  ["todo", (s, d) => selectV35Item(s, "todo", d.todo)],
  ["nav", (s, d) => selectV35Nav(s, d.nav)],
  ["publishTo", (s, d) => publishPrivateWork(s, d.publishTo)],
  ["todoDecide", (s, d) => decideTodo(s, d.todoId, d.todoDecide)],
  ["todoReset", (s, d) => decideTodo(s, d.todoReset, null)],
  ["searchKind", (s, d) => activateSearchEntry(s, d.searchKind, d.searchId)],
];

const COMPOSER_INPUTS = {
  "v35-channel-input": { key: "draft", sendSelector: '[data-action="send"]', action: "send" },
  "v35-work-input": { key: "workDraft", sendSelector: '[data-action="send-work"]', action: "send-work" },
};

function formatClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function autoGrow(textarea) {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 140)}px`;
}

function renderActivePane(state, snap) {
  if (state.nav === "work") return renderWorkPane(state, snap);
  if (state.nav === "todo") return renderTodoPane(state, snap);
  return renderMessagesPane(state, snap);
}

function handleNamedAction(action, state, rerender) {
  if (action === "send") {
    if (sendChannelMessage(state, formatClock())) rerender({ scrollId: "v35-msg-scroller", focusId: "v35-channel-input" });
    return;
  }
  if (action === "send-work") {
    if (sendWorkTurn(state, formatClock())) rerender({ scrollId: "v35-work-scroller", focusId: "v35-work-input" });
    return;
  }
  if (action === "new-work") {
    createPrivateWork(state, "刚刚");
    rerender({ focusId: "v35-work-input" });
    return;
  }
  if (!applyV35Action(state, action)) return;
  const focusMap = {
    "attach-scope": "v35-channel-input",
    "mode-agent": "v35-channel-input",
    "open-search": "v35-search-input",
  };
  rerender({ focusId: focusMap[action] || null });
}

function handleRootClick(event, state, rerender) {
  const target = event.target.closest(CLICK_SELECTOR);
  if (!target) {
    if (!state.orgMenuOpen && !state.publishPopoverOpen) return;
    applyV35Action(state, "close-org");
    applyV35Action(state, "close-publish");
    rerender();
    return;
  }
  if (target.dataset.action === "close-search" && event.target !== target) return;
  for (const [key, handler] of DATASET_DISPATCH) {
    if (target.dataset[key]) {
      if (handler(state, target.dataset)) rerender();
      return;
    }
  }
  handleNamedAction(target.dataset.action, state, rerender);
}

function handleInput(event, state, root) {
  if (event.target.id === "v35-search-input") {
    state.searchQuery = event.target.value;
    state.searchIndex = 0;
    const list = root.querySelector("#v35-search-results");
    if (list) list.innerHTML = renderSearchResults(state);
    return;
  }
  const cfg = COMPOSER_INPUTS[event.target.id];
  if (!cfg) return;
  state[cfg.key] = event.target.value;
  autoGrow(event.target);
  const button = root.querySelector(cfg.sendSelector);
  if (button) button.classList.toggle("is-ready", state[cfg.key].trim().length > 0);
}

const OVERLAY_OPENERS = {
  "toggle-org": '[data-action="toggle-org"]',
  "toggle-publish": '[data-action="toggle-publish"]',
  "open-approval-sheet": '[data-action="open-approval-sheet"]',
  "open-search": '[data-action="open-search"]',
};

function dismissOverlays(root, state, rerender, openerSelector) {
  if (!state.orgMenuOpen && !state.publishPopoverOpen && !state.approvalSheetOpen && !state.searchOpen) return false;
  applyV35Action(state, "close-overlays");
  rerender();
  if (openerSelector) root.querySelector(openerSelector)?.focus();
  return true;
}

function handleKeydown(event, state, root, rerender) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.target.id === "v35-search-input") {
    const entries = filterSearchEntries(state);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      state.searchIndex = moveSearchIndex(state.searchIndex, event.key === "ArrowDown" ? 1 : -1, entries.length);
      const list = root.querySelector("#v35-search-results");
      if (list) list.innerHTML = renderSearchResults(state);
      return;
    }
    if (event.key === "Enter" && entries.length) {
      event.preventDefault();
      const entry = entries[clampSearchIndex(state.searchIndex, entries.length)];
      if (entry && activateSearchEntry(state, entry.kind, entry.id)) rerender();
    }
    return;
  }
  const cfg = COMPOSER_INPUTS[event.target.id];
  if (!cfg || event.key !== "Enter" || event.shiftKey) return;
  event.preventDefault();
  handleNamedAction(cfg.action, state, rerender);
}

function bindRootEvents(root, state, rerender) {
  let openerSelector = null;
  root.addEventListener("click", (event) => {
    const actEl = event.target.closest("[data-action]");
    const selector = actEl ? OVERLAY_OPENERS[actEl.dataset.action] : null;
    if (selector) openerSelector = selector;
    handleRootClick(event, state, rerender);
  });
  root.addEventListener("input", (event) => handleInput(event, state, root));
  root.addEventListener("keydown", (event) => handleKeydown(event, state, root, rerender));
  document.addEventListener("keydown", (event) => {
    if (root.hidden) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (state.searchOpen) {
        dismissOverlays(root, state, rerender, openerSelector);
        return;
      }
      openerSelector = OVERLAY_OPENERS["open-search"];
      handleNamedAction("open-search", state, rerender);
      return;
    }
    if (event.key !== "Escape") return;
    if (dismissOverlays(root, state, rerender, openerSelector)) event.preventDefault();
  });
}

function mountV35() {
  const params = window.resolvePrototypeEntry(window.location.search);
  if (params.get("ui") !== "v35") return;
  const root = document.getElementById("v35-root");
  const legacyShell = document.getElementById("app-shell");
  if (!root || !legacyShell) return;

  const theme = params.get("theme");
  if (theme === "dark" || theme === "light") document.documentElement.dataset.tlScheme = theme;
  legacyShell.hidden = true;
  legacyShell.inert = true;
  legacyShell.setAttribute("aria-hidden", "true");
  document.documentElement.classList.add("v35-active");
  document.body.classList.add("is-v35-shell");
  root.hidden = false;

  const state = createV35State({ nav: params.get("nav") });
  const rerender = ({ scrollId = null, focusId = null } = {}) => {
    const snap = getV35Snapshot(state);
    root.innerHTML = `<div class="v35-shell">
      ${renderSidebar(state, snap)}
      <main class="v35-main" aria-label="主工作区">${renderActivePane(state, snap)}</main>
      ${renderSearchPalette(state)}
      <div class="v35-sr-only" aria-live="polite">${escapeHtml(state.announcement)}</div>
    </div>`;
    if (scrollId) {
      const scroller = document.getElementById(scrollId);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    }
    if (focusId) document.getElementById(focusId)?.focus();
  };

  bindRootEvents(root, state, rerender);
  rerender();
}

mountV35();
