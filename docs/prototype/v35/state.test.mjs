import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { renderMessagesPane } from "./render-messages.js";
import { renderSearchPalette, renderSearchResults } from "./render-search.js";
import { renderCollapsedLead } from "./render-shared.js";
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

test("channel message send rejects blank drafts and attaches explicit scope only in agent mode", () => {
  const state = createV35State();
  state.draft = "   \n  ";
  assert.equal(sendChannelMessage(state, "10:30"), null);

  state.draft = "普通频道同步";
  const plain = sendChannelMessage(state, "10:31");
  assert.equal(plain.body, "普通频道同步");
  assert.equal(plain.badge, null);

  applyV35Action(state, "mode-agent");
  state.draft = "检查 reconnect 状态机";
  const scoped = sendChannelMessage(state, "10:32");
  assert.equal(scoped.body, "@Atlas 检查 reconnect 状态机");
  assert.equal(scoped.badge, "已附带 2 条授权上下文");

  applyV35Action(state, "toggle-scope");
  state.draft = "@Atlas 仅看当前指令";
  const unscoped = sendChannelMessage(state, "10:33");
  assert.equal(unscoped.body, "@Atlas 仅看当前指令");
  assert.equal(unscoped.badge, null);
});

test("private work stays local until explicitly published to a valid target channel", () => {
  const state = createV35State({ nav: "work" });
  const initialProductCount = state.messages.product.length;
  const created = createPrivateWork(state, "10:40");
  assert.equal(created.publishedTo, null);
  assert.equal(state.workId, created.id);

  state.workDraft = "   ";
  assert.equal(sendWorkTurn(state, "10:41"), null);

  state.workDraft = "帮我核对重试退避策略";
  assert.ok(sendWorkTurn(state, "10:41"));
  assert.equal(state.messages.product.length, initialProductCount);
  assert.equal(publishPrivateWork(state, "#不存在的频道"), false);
  assert.equal(getV35Snapshot(state).work.publishedTo, null);

  assert.equal(publishPrivateWork(state, "#产品研发"), true);
  assert.equal(getV35Snapshot(state).work.publishedTo, "#产品研发");
});

test("todo decisions update live pending count and reject invalid ids or decisions", () => {
  const state = createV35State({ nav: "todo" });
  assert.equal(getV35Snapshot(state).pendingCount, 2);
  assert.equal(decideTodo(state, "missing", "approved"), false);
  assert.equal(decideTodo(state, "t1", "auto-approve"), false);
  assert.equal(getV35Snapshot(state).pendingCount, 2);

  assert.equal(decideTodo(state, "t1", "approved"), true);
  assert.equal(getV35Snapshot(state).pendingCount, 1);

  assert.equal(decideTodo(state, "t2", "rejected"), true);
  assert.equal(getV35Snapshot(state).pendingCount, 0);

  assert.equal(decideTodo(state, "t1", null), true);
  assert.equal(getV35Snapshot(state).pendingCount, 1);
});

test("navigation, selection, and source jumps validate inputs and clear transient overlays", () => {
  const state = createV35State();
  applyV35Action(state, "toggle-org");
  applyV35Action(state, "open-approval-sheet");
  assert.equal(selectV35Nav(state, "invalid"), false);
  assert.equal(selectV35Item(state, "channel", "unknown"), false);

  assert.equal(selectV35Nav(state, "todo"), true);
  assert.equal(state.orgMenuOpen, false);
  assert.equal(state.approvalSheetOpen, false);

  assert.equal(selectV35Item(state, "todo", "t2"), true);
  assert.equal(applyV35Action(state, "jump-source"), true);
  assert.equal(state.nav, "messages");
  assert.equal(state.channelId, "client");
  assert.equal(applyV35Action(state, "unknown-action"), false);
});

test("renderers enforce approved V35 chrome, 2-line todo rows, and HTML escaping", () => {
  const state = createV35State({ nav: "todo" });
  const sidebarHtml = renderSidebar(state, getV35Snapshot(state));
  assert.match(sidebarHtml, /class="v35-user-row"/);
  assert.doesNotMatch(sidebarHtml, /本地节点在线/);
  assert.match(sidebarHtml, /缓存文件删除路径授权/);
  assert.match(sidebarHtml, /#产品研发 · 路径授权/);
  assert.doesNotMatch(sidebarHtml, />248</);

  selectV35Nav(state, "messages");
  applyV35Action(state, "mode-agent");
  state.draft = '<script>alert("xss")</script>';
  sendChannelMessage(state, "10:45");
  const msgHtml = renderMessagesPane(state, getV35Snapshot(state));
  assert.match(msgHtml, /显式作用域：仅授权最近 2 条消息给 Atlas/);
  assert.match(msgHtml, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(msgHtml, /<script>alert/);

  selectV35Nav(state, "work");
  assert.match(renderWorkPane(state, getV35Snapshot(state)), /离线恢复状态机排查/);
  selectV35Nav(state, "todo");
  assert.match(renderTodoPane(state, getV35Snapshot(state)), /精确授权路径（3 项）/);
});

test("V35 prototype tokens bind to generated --tl-color-* variables without raw hex literals", () => {
  const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
  assert.doesNotMatch(tokensCss, /#[0-9A-Fa-f]{3,8}\b/, "tokens.css must bind shared --tl-color-* tokens instead of raw hex");
  for (const role of [
    "--tl-color-canvas",
    "--tl-color-navigation-surface",
    "--tl-color-surface-elevated",
    "--tl-color-control-selected-surface",
    "--tl-color-accent",
    "--tl-color-scope-surface",
    "--tl-color-status-online",
  ]) {
    assert.ok(tokensCss.includes(`var(${role})`), `tokens.css missing ${role}`);
  }
});

test("Scheme C quick switcher filters entries, steps selection, activates valid targets, and rejects invalid ones", () => {
  const state = createV35State();
  applyV35Action(state, "open-search");
  assert.equal(state.searchOpen, true);
  assert.equal(filterSearchEntries(state, "").length, 8);
  assert.deepEqual(
    filterSearchEntries(state, "  客户端 ").map((entry) => entry.id),
    ["client", "w2", "t2"],
  );
  assert.equal(filterSearchEntries(state, "不存在的词").length, 0);
  assert.equal(clampSearchIndex(5, 0), -1);
  assert.equal(moveSearchIndex(0, -1, 3), 2);
  assert.equal(moveSearchIndex(2, 1, 3), 0);
  assert.equal(moveSearchIndex(0, 1, 0), -1);

  assert.equal(activateSearchEntry(state, "channel", "missing"), false);
  assert.equal(activateSearchEntry(state, "invalid", "product"), false);
  assert.equal(state.searchOpen, true);

  assert.equal(activateSearchEntry(state, "todo", "t2"), true);
  assert.equal(state.nav, "todo");
  assert.equal(state.todoId, "t2");
  assert.equal(state.searchOpen, false);

  applyV35Action(state, "open-search");
  assert.equal(activateSearchEntry(state, "work", "w1"), true);
  assert.equal(state.nav, "work");
  assert.equal(state.workId, "w1");
  assert.equal(state.searchOpen, false);
});

test("Scheme C topbar uses minimal transparent search icon and renders escaped modal markup", () => {
  const state = createV35State();
  const sidebarHtml = renderSidebar(state, getV35Snapshot(state));
  assert.doesNotMatch(sidebarHtml, /v35-search-chip/);
  assert.match(sidebarHtml, /data-action="open-search"\s+class="v35-icon-btn"/);

  state.sidebarCollapsed = true;
  const collapsedHtml = renderCollapsedLead(state);
  assert.match(collapsedHtml, /data-action="open-search"/);

  assert.equal(renderSearchPalette(state), "");
  applyV35Action(state, "open-search");
  state.searchQuery = '"><img src=x onerror=alert(1)>';
  const paletteHtml = renderSearchPalette(state);
  assert.match(paletteHtml, /role="dialog" aria-modal="true"/);
  assert.match(paletteHtml, /没有匹配的结果/);
  assert.doesNotMatch(paletteHtml, /<img src=x/);
  assert.match(renderSearchResults({ ...state, searchQuery: "产品研发" }), /data-search-kind="channel"/);
});
