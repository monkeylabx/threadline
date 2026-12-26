import {
  CHANNELS,
  INITIAL_MESSAGES,
  INITIAL_TODOS,
  INITIAL_WORKS,
  PUBLISH_TARGETS,
} from "./fixtures.js";

const VALID_NAVS = new Set(["messages", "work", "todo"]);
const VALID_DECISIONS = new Set(["approved", "rejected", null]);

const ACTION_HANDLERS = {
  "toggle-org": (s) => { s.orgMenuOpen = !s.orgMenuOpen; },
  "close-org": (s) => { s.orgMenuOpen = false; },
  "toggle-publish": (s) => { s.publishPopoverOpen = !s.publishPopoverOpen; },
  "close-publish": (s) => { s.publishPopoverOpen = false; },
  "toggle-diff": (s) => { s.diffExpanded = !s.diffExpanded; },
  "open-approval-sheet": (s) => { s.approvalSheetOpen = !s.approvalSheetOpen; },
  "close-approval-sheet": (s) => { s.approvalSheetOpen = false; },
  "toggle-sidebar": (s) => { s.sidebarCollapsed = !s.sidebarCollapsed; },
  "toggle-scope": (s) => { s.scopeAttached = !s.scopeAttached; },
  "mode-message": (s) => { s.composerMode = "message"; },
  "mode-agent": (s) => { s.composerMode = "agent"; s.scopeAttached = true; },
  "attach-scope": (s) => { s.composerMode = "agent"; s.scopeAttached = true; },
  "open-search": (s) => {
    s.searchOpen = true;
    s.searchQuery = "";
    s.searchIndex = 0;
    s.orgMenuOpen = false;
    s.publishPopoverOpen = false;
  },
  "close-search": (s) => {
    s.searchOpen = false;
    s.searchQuery = "";
    s.searchIndex = 0;
  },
  "jump-source": (s) => {
    const todo = s.todos.find((item) => item.id === s.todoId) || s.todos[0];
    s.nav = "messages";
    s.channelId = todo?.sourceChannelId || CHANNELS[0].id;
    s.orgMenuOpen = false;
    s.publishPopoverOpen = false;
    s.searchOpen = false;
    s.searchQuery = "";
    s.searchIndex = 0;
  },
  "close-overlays": (s) => {
    s.orgMenuOpen = false;
    s.publishPopoverOpen = false;
    s.approvalSheetOpen = false;
    s.searchOpen = false;
    s.searchQuery = "";
    s.searchIndex = 0;
  },
};

export function createV35State(options = {}) {
  const nav = VALID_NAVS.has(options.nav) ? options.nav : "messages";
  return {
    nav,
    channelId: CHANNELS[0].id,
    workId: INITIAL_WORKS[0].id,
    todoId: INITIAL_TODOS[0].id,
    draft: "",
    workDraft: "",
    composerMode: "message",
    scopeAttached: true,
    diffExpanded: true,
    approvalSheetOpen: false,
    orgMenuOpen: false,
    publishPopoverOpen: false,
    sidebarCollapsed: false,
    searchOpen: false,
    searchQuery: "",
    searchIndex: 0,
    nextId: 1,
    announcement: "",
    messages: structuredClone(INITIAL_MESSAGES),
    works: structuredClone(INITIAL_WORKS),
    todos: structuredClone(INITIAL_TODOS),
  };
}

export function getV35Snapshot(state) {
  const channel = CHANNELS.find((item) => item.id === state.channelId) || CHANNELS[0];
  const work = state.works.find((item) => item.id === state.workId) || state.works[0];
  const todo = state.todos.find((item) => item.id === state.todoId) || state.todos[0];
  const pendingCount = state.todos.filter((item) => !item.decision).length;
  const unreadCount = CHANNELS.reduce((sum, item) => sum + item.unread, 0);
  return { channel, work, todo, pendingCount, unreadCount };
}

export function selectV35Nav(state, nav) {
  if (!VALID_NAVS.has(nav)) return false;
  state.nav = nav;
  state.orgMenuOpen = false;
  state.publishPopoverOpen = false;
  if (nav !== "messages") state.approvalSheetOpen = false;
  return true;
}

export function selectV35Item(state, kind, id) {
  if (kind === "channel" && CHANNELS.some((item) => item.id === id)) {
    state.channelId = id;
    state.orgMenuOpen = false;
    return true;
  }
  if (kind === "work" && state.works.some((item) => item.id === id)) {
    state.workId = id;
    state.publishPopoverOpen = false;
    return true;
  }
  if (kind === "todo" && state.todos.some((item) => item.id === id)) {
    state.todoId = id;
    return true;
  }
  return false;
}

export function sendChannelMessage(state, timeLabel) {
  const text = state.draft.trim();
  if (!text) return null;
  const list = state.messages[state.channelId] || (state.messages[state.channelId] = []);
  const isAgent = state.composerMode === "agent";
  const body = isAgent && !text.startsWith("@Atlas") ? `@Atlas ${text}` : text;
  const entry = {
    id: `u-${state.nextId++}`,
    author: "林嘉",
    initials: "林",
    color: "var(--tl-color-identity-slate, #315B76)",
    time: timeLabel,
    body,
    badge: isAgent && state.scopeAttached ? "已附带 2 条授权上下文" : null,
  };
  list.push(entry);
  state.draft = "";
  state.announcement = isAgent ? "已向 Atlas 发起显式作用域任务" : "已发送频道消息";
  return entry;
}

export function sendWorkTurn(state, timeLabel) {
  const text = state.workDraft.trim();
  if (!text) return null;
  const work = state.works.find((item) => item.id === state.workId) || state.works[0];
  const userTurn = { role: "user", time: timeLabel, body: text };
  const replyTurn = {
    role: "agent",
    time: timeLabel,
    body: `收到，已基于本地工作区 ${work.workspace} 更新草稿。变动仅保存在本机，未向任何频道发送。`,
  };
  work.turns.push(userTurn, replyTurn);
  work.updated = timeLabel;
  state.workDraft = "";
  state.announcement = "已更新本地私人草稿";
  return userTurn;
}

export function createPrivateWork(state, timeLabel = "刚刚") {
  const id = `w-local-${state.nextId++}`;
  const draft = {
    id,
    title: "新建本地草稿",
    updated: timeLabel,
    workspace: "~/ai/threadline",
    publishedTo: null,
    turns: [
      {
        role: "agent",
        time: timeLabel,
        body: "已开启独立本地草稿，仅保存在本机。告诉我你想排查或起草什么。",
      },
    ],
  };
  state.works.unshift(draft);
  state.workId = id;
  state.publishPopoverOpen = false;
  state.announcement = "已新建本地私人草稿";
  return draft;
}

export function publishPrivateWork(state, target) {
  if (!PUBLISH_TARGETS.includes(target)) return false;
  const work = state.works.find((item) => item.id === state.workId) || state.works[0];
  work.publishedTo = target;
  state.publishPopoverOpen = false;
  state.announcement = `已显式发布成果摘要到 ${target}`;
  return true;
}

export function decideTodo(state, todoId, decision) {
  if (!VALID_DECISIONS.has(decision)) return false;
  const target = state.todos.find((item) => item.id === todoId);
  if (!target) return false;
  target.decision = decision;
  state.announcement = decision === "approved"
    ? `${target.code} 已确认`
    : decision === "rejected"
      ? `${target.code} 已拒绝`
      : `${target.code} 已重置为待确认`;
  return true;
}

export function applyV35Action(state, action) {
  const handler = ACTION_HANDLERS[action];
  if (!handler) return false;
  handler(state);
  return true;
}
