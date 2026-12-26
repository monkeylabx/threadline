/** Opt-in browser integration fixture. No host IPC, network or native session. */
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { FixtureRepository } from "../src/repository.ts";
import { Shell } from "../src/shell/Shell.tsx";
import type { WindowChromeSource } from "../src/shell/window-chrome.ts";
import { applyTokens } from "../src/tokens.ts";
import "../src/shell/shell.css";
import "./layout.css";
import { composerGeometryChecks, composerGrowthChecks } from "./composer-geometry.ts";

const scenario = new URLSearchParams(location.search).get("scenario") ?? "empty";
class LayoutRepository extends FixtureRepository {
  override async listMessages(channelId: string) {
    const messages = await super.listMessages(channelId);
    if (scenario === "empty") return [];
    if (scenario !== "long") return messages;
    return messages.flatMap((message, index) => Array.from({ length: 30 }, (_, copy) => ({
      ...message, eventId: `layout-${index}-${copy}`,
      body: `第 ${index * 30 + copy + 1} 条消息。` + "用于验证长历史内部滚动和消息换行。".repeat(4),
    })));
  }
}
const repository = new LayoutRepository({ connection: scenario === "offline" ? "offline" : "online" });

type Check = readonly [boolean, string];
function violations(checks: readonly Check[]) {
  return checks.filter(([valid]) => !valid).map(([, message]) => message);
}
function viewportChecks(shell: HTMLElement, composer: HTMLElement): readonly Check[] {
  const height = document.documentElement.clientHeight;
  const input = composer.getBoundingClientRect();
  const panel = composer.closest(".tl-workspace")?.getBoundingClientRect();
  return [
    [Math.abs(shell.getBoundingClientRect().height - height) <= 1, "shell must fill viewport"],
    [panel !== undefined && Math.abs(input.bottom - panel.bottom) <= 1, "composer must remain at conversation bottom"],
    [input.top >= height / 2, "composer moved into upper half"],
    [document.documentElement.scrollHeight <= height + 1, "document must not scroll"],
  ];
}
function canScroll(timeline: HTMLElement) {
  const allowed = ["auto", "scroll"].includes(getComputedStyle(timeline).overflowY);
  const previous = timeline.scrollTop;
  timeline.scrollTop = previous > 40 ? 40 : 120;
  const moved = timeline.scrollTop !== previous;
  timeline.scrollTop = previous;
  return allowed && moved;
}
function timelineChecks(timeline: HTMLElement, composer: HTMLElement): readonly Check[] {
  const list = timeline.getBoundingClientRect();
  const overflow = timeline.scrollHeight > timeline.clientHeight + 1;
  const scaled = document.querySelector('[data-layout-text-scale="true"]') !== null;
  const checks: Check[] = [
    [Math.abs(list.bottom - composer.getBoundingClientRect().top) <= 1, "timeline must precede composer"],
    [list.height > 1, "timeline needs flexible space"],
    [scenario === "long" ? overflow : scaled || !overflow, "history overflow must stay in timeline"],
    [!overflow || canScroll(timeline), "long timeline must be independently scrollable"],
  ];
  if (scenario === "long") {
    const distance = timeline.scrollHeight - (timeline.scrollTop + timeline.clientHeight);
    checks.push([distance <= 24, "long timeline must open pinned at the newest message"]);
  }
  return checks;
}
function textReflowChecks(): readonly Check[] {
  const heading = document.querySelector<HTMLElement>(".tl-workspace-header");
  const title = heading?.querySelector<HTMLElement>(".tl-heading-group");
  if (!heading || !title) return [[false, "text fixture is not ready"]];
  const titleBox = title.getBoundingClientRect(), headerBox = heading.getBoundingClientRect();
  return [
    [titleBox.top >= headerBox.top - 1 && titleBox.bottom <= headerBox.bottom + 1, "conversation title must reflow within its heading"],
  ];
}

/** Checks real geometry in a browser; the mutation control proves a red result. */
async function checkLayout() {
  const shell = document.querySelector<HTMLElement>(".tl-shell");
  const timeline = document.querySelector<HTMLElement>(".tl-timeline");
  const composer = document.querySelector<HTMLElement>(".tl-composer");
  if (!shell || !timeline || !composer) return "FAIL fixture is not ready";
  const checks = [...viewportChecks(shell, composer), ...timelineChecks(timeline, composer), ...textReflowChecks(), ...composerGeometryChecks()];
  if (scenario === "offline") {
    const banner = document.querySelector<HTMLElement>(".tl-banner");
    checks.push([banner !== null && banner.getBoundingClientRect().bottom <= timeline.getBoundingClientRect().top + 1, "offline banner must precede timeline"]);
  }
  checks.push(...await composerGrowthChecks());
  if (scenario === "long") {
    const distanceAfterGrowth = timeline.scrollHeight - (timeline.scrollTop + timeline.clientHeight);
    checks.push([distanceAfterGrowth <= 24, "pinned timeline must stay at bottom across composer growth"]);
  }
  const errors = violations(checks);
  return `${errors.length ? "FAIL" : "PASS"} ${scenario}: ${errors.join("; ") || "composer at conversation bottom; timeline flexes; viewport contained"}`;
}

function LayoutFixture() {
  const [report, setReport] = useState("选择场景后运行布局验收");
  const [legacy, setLegacy] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [oldComposer, setOldComposer] = useState(false);
  const [fullscreenChrome, setFullscreenChrome] = useState(false);
  const chrome = useMemo<WindowChromeSource | undefined>(() => (
    fullscreenChrome
      ? { isMac: false, isFullscreen: () => Promise.resolve(true), subscribeResize: () => Promise.resolve(() => undefined) }
      : undefined
  ), [fullscreenChrome]);
  return <div data-layout-legacy={legacy} data-layout-text-scale={largeText} data-layout-composer-legacy={oldComposer}>
    <Shell repository={repository} chrome={chrome} />
    <aside className="layout-controls" aria-label="布局验收控制">
      <nav aria-label="验收场景">{["empty", "short", "long", "offline"].map((name) => <a key={name} href={`?scenario=${name}`}>{name}</a>)}</nav>
      <label><input type="checkbox" checked={legacy} onChange={(event) => setLegacy(event.target.checked)} />模拟旧版网格缺陷</label>
      <label><input type="checkbox" checked={largeText} onChange={(event) => setLargeText(event.target.checked)} />2 倍文字</label>
      <label><input type="checkbox" checked={oldComposer} onChange={(event) => setOldComposer(event.target.checked)} />模拟旧输入框样式</label>
      <label><input type="checkbox" checked={fullscreenChrome} onChange={(event) => setFullscreenChrome(event.target.checked)} />模拟全屏无红绿灯</label>
      <button type="button" onClick={() => void checkLayout().then(setReport)}>运行布局验收</button>
      <output aria-live="polite">{report}</output>
    </aside>
  </div>;
}
applyTokens(document.documentElement, "light");
const root = document.getElementById("root");
if (root === null) throw new Error("layout fixture root is missing");
createRoot(root).render(<LayoutFixture />);
