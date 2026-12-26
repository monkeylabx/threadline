import { CHANNELS } from "./fixtures.js";
import { selectV35Item, selectV35Nav } from "./state.js";

const KIND_NAV = {
  channel: "messages",
  work: "work",
  todo: "todo",
};

export function collectSearchEntries(state) {
  const channels = CHANNELS.map((ch) => ({
    kind: "channel",
    id: ch.id,
    group: "频道",
    label: ch.name,
    meta: `${ch.members}人`,
    unread: ch.unread,
  }));
  const works = state.works.map((work) => ({
    kind: "work",
    id: work.id,
    group: "私人工作",
    label: work.title,
    meta: work.publishedTo ? `已发 ${work.publishedTo}` : "本地草稿",
    unread: 0,
  }));
  const todos = state.todos.map((todo) => ({
    kind: "todo",
    id: todo.id,
    group: "审批与待办",
    label: todo.title,
    meta: `${todo.source} · ${todo.kindLabel}`,
    unread: 0,
  }));
  return [...channels, ...works, ...todos];
}

export function filterSearchEntries(state, query = state.searchQuery) {
  const needle = String(query ?? "").trim().toLowerCase();
  const entries = collectSearchEntries(state);
  if (!needle) return entries;
  return entries.filter(
    (entry) => entry.label.toLowerCase().includes(needle) || entry.meta.toLowerCase().includes(needle),
  );
}

export function clampSearchIndex(index, count) {
  if (count <= 0) return -1;
  if (index < 0) return 0;
  return index >= count ? count - 1 : index;
}

export function moveSearchIndex(index, delta, count) {
  if (count <= 0) return -1;
  const current = clampSearchIndex(index, count);
  return (current + delta + count) % count;
}

export function activateSearchEntry(state, kind, id) {
  const targetNav = KIND_NAV[kind];
  if (!targetNav) return false;
  const exists = collectSearchEntries(state).some((entry) => entry.kind === kind && entry.id === id);
  if (!exists) return false;
  selectV35Nav(state, targetNav);
  selectV35Item(state, kind, id);
  state.searchOpen = false;
  state.searchQuery = "";
  state.searchIndex = 0;
  return true;
}
