import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { FixtureRepository } from "../src/repository.ts";
import { Shell } from "../src/shell/Shell.tsx";

afterEach(cleanup);

async function openShell() {
  render(<Shell repository={new FixtureRepository({ autoCommit: false })} />);
  await screen.findByRole("heading", { level: 1, name: "产品研发" });
}

test("quick switcher opens from topbar icon, filters modal results, and clears on Escape", async () => {
  await openShell();
  expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "打开快速搜索" }));
  const dialog = screen.getByRole("dialog", { name: "快速跳转" });
  const search = within(dialog).getByRole("searchbox", { name: "搜索频道" });
  fireEvent.change(search, { target: { value: " 客户端 " } });
  expect(within(dialog).queryByRole("button", { name: /产品研发/ })).toBeNull();
  expect(screen.getByRole("heading", { name: "产品研发" })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: /客户端体验/ }));
  await screen.findByRole("heading", { name: "客户端体验" });
  expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "打开快速搜索" }));
  const reopened = screen.getByRole("dialog", { name: "快速跳转" });
  const reopenedSearch = within(reopened).getByRole("searchbox", { name: "搜索频道" });
  fireEvent.change(reopenedSearch, { target: { value: "不存在" } });
  expect(within(reopened).getByText("没有匹配的频道")).toBeTruthy();
  fireEvent.keyDown(reopenedSearch, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "快速跳转" })).toBeNull();
  expect(screen.getByRole("button", { name: "产品研发" })).toBeTruthy();
});

test("V35 shell omits the redundant topbar and supports sidebar collapse and restore", async () => {
  await openShell();
  expect(document.querySelector(".tl-topbar")).toBeNull();
  expect(screen.getByRole("navigation", { name: "频道导航" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
  expect(screen.queryByRole("navigation", { name: "频道导航" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "展开侧栏" }));
  expect(screen.getByRole("navigation", { name: "频道导航" })).toBeTruthy();
});

test("segmented application tabs carry honest unavailable states and live unread count", async () => {
  await openShell();
  const appGroup = within(screen.getByRole("group", { name: "应用" }));
  const msg = appGroup.getByRole("button", { name: "消息" });
  expect(msg.getAttribute("aria-pressed")).toBe("true");
  expect(msg.hasAttribute("disabled")).toBe(false);
  expect(screen.getByTestId("message-signal").textContent).toBe("4");

  for (const name of ["私人工作", "待办"]) {
    const button = appGroup.getByRole("button", { name });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("title")).toBeTruthy();
  }
});

test("sidebar resizes within V35 bounds without losing selection", async () => {
  await openShell();
  const separator = screen.getByRole("separator", { name: "调整侧栏宽度" });
  expect(separator.getAttribute("aria-valuenow")).toBe("232");
  for (let index = 0; index < 20; index += 1) fireEvent.keyDown(separator, { key: "ArrowRight" });
  expect(separator.getAttribute("aria-valuenow")).toBe("320");
  for (let index = 0; index < 20; index += 1) fireEvent.keyDown(separator, { key: "ArrowLeft" });
  expect(separator.getAttribute("aria-valuenow")).toBe("208");
  fireEvent.doubleClick(separator);
  expect(separator.getAttribute("aria-valuenow")).toBe("232");
  expect(screen.getByRole("button", { name: "产品研发" }).getAttribute("aria-current")).toBe("true");
});

test("IME confirmation does not send a draft", async () => {
  await openShell();
  const input = screen.getByRole("textbox", { name: "发消息到 产品研发 频道" });
  fireEvent.change(input, { target: { value: "中文输入" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(screen.queryByText("中文输入", { selector: "p" })).toBeNull();
  expect((input as HTMLTextAreaElement).value).toBe("中文输入");
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(screen.queryByText("中文输入", { selector: "p" })).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByText("中文输入", { selector: "p" })).toBeTruthy();
});

test("Cmd+K shortcut opens and focuses quick switcher and unsupported resize keys preserve width", async () => {
  await openShell();
  const composer = screen.getByRole("textbox", { name: /发消息到 产品研发/ });
  fireEvent.keyDown(composer, { key: "k", metaKey: true });
  expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "搜索频道" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  const separator = screen.getByRole("separator");
  fireEvent.keyDown(separator, { key: "a" });
  expect(separator.getAttribute("aria-valuenow")).toBe("232");
  fireEvent.keyDown(separator, { key: "End" });
  expect(separator.getAttribute("aria-valuenow")).toBe("320");
  fireEvent.keyDown(separator, { key: "Home" });
  expect(separator.getAttribute("aria-valuenow")).toBe("208");
});

test("pointer resizing requires capture and clamps to the accepted range", async () => {
  await openShell();
  const separator = screen.getByRole("separator");
  let captured = false;
  Object.assign(separator, { setPointerCapture: () => { captured = true; }, hasPointerCapture: () => captured });
  fireEvent(separator, new MouseEvent("pointermove", { bubbles: true, clientX: 400 }));
  expect(separator.getAttribute("aria-valuenow")).toBe("232");
  fireEvent(separator, new MouseEvent("pointerdown", { bubbles: true, clientX: 232 }));
  fireEvent(separator, new MouseEvent("pointermove", { bubbles: true, clientX: 400 }));
  expect(separator.getAttribute("aria-valuenow")).toBe("320");
  fireEvent(separator, new MouseEvent("pointermove", { bubbles: true, clientX: 100 }));
  expect(separator.getAttribute("aria-valuenow")).toBe("208");
});

test("pointer movement preserves its delta across drag and stops after capture loss", async () => {
  await openShell();
  const separator = screen.getByRole("separator");
  let captured = false;
  Object.assign(separator, { setPointerCapture: () => { captured = true; }, hasPointerCapture: () => captured });
  fireEvent(separator, new MouseEvent("pointerdown", { bubbles: true, clientX: 228 }));
  fireEvent(separator, new MouseEvent("pointermove", { bubbles: true, clientX: 246 }));
  expect(separator.getAttribute("aria-valuenow")).toBe("250");
  fireEvent.lostPointerCapture(separator);
  fireEvent(separator, new MouseEvent("pointermove", { bubbles: true, clientX: 300 }));
  expect(separator.getAttribute("aria-valuenow")).toBe("250");
});

test("unread channels are emphasised and signalled on the message tab even when filtered out", async () => {
  await openShell();
  const rows = screen.getAllByRole("button").filter((button) => button.classList.contains("tl-channel"));
  expect(rows.map((row) => row.getAttribute("data-unread"))).toEqual([null, "true", null]);
  const appGroup = within(screen.getByRole("group", { name: "应用" }));
  expect(screen.getByTestId("message-signal").textContent).toBe("4");
  expect(appGroup.getByRole("button", { name: "消息" }).getAttribute("title")).toBe("消息 · 有未读");
  fireEvent.click(screen.getByRole("button", { name: "打开快速搜索" }));
  const dialog = screen.getByRole("dialog", { name: "快速跳转" });
  fireEvent.change(within(dialog).getByRole("searchbox", { name: "搜索频道" }), { target: { value: "安全" } });
  expect(within(dialog).queryByRole("button", { name: /客户端体验/ })).toBeNull();
  expect(screen.getByTestId("message-signal").textContent).toBe("4");
});

test("the message tab carries no signal when every channel is read", async () => {
  class ReadRepository extends FixtureRepository {
    override async listChannels() {
      return (await super.listChannels()).map((channel) => ({ ...channel, unread: 0 }));
    }
  }
  render(<Shell repository={new ReadRepository({ autoCommit: false })} />);
  await screen.findByRole("heading", { level: 1, name: "产品研发" });
  const appGroup = within(screen.getByRole("group", { name: "应用" }));
  expect(screen.queryByTestId("message-signal")).toBeNull();
  expect(appGroup.getByRole("button", { name: "消息" }).getAttribute("title")).toBe("消息");
  const rows = screen.getAllByRole("button").filter((button) => button.classList.contains("tl-channel"));
  expect(rows.every((row) => !row.hasAttribute("data-unread"))).toBe(true);
});
