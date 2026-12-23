type Check = readonly [boolean, string];

function textScale() {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
}

function scaledNear(scale = textScale()) {
  return (actual: number, expected: number) => Math.abs(actual - expected * scale) < 1.5;
}

/** Read-only checks of the real V35 Floating Command Island Composer and its stylesheet. */
export function composerGeometryChecks(): readonly Check[] {
  const form = document.querySelector<HTMLElement>(".tl-composer .tl-island");
  if (!form) return [[false, "composer fixture is not ready"]];
  const field = form.querySelector<HTMLTextAreaElement>("textarea");
  const toolbar = form.querySelector<HTMLElement>(".tl-composer-toolbar");
  const send = form.querySelector<HTMLButtonElement>(".tl-send");
  const panel = document.querySelector<HTMLElement>(".tl-workspace");
  if (!field || !toolbar || !send || !panel) return [[false, "composer fixture is not ready"]];
  const scale = textScale();
  const near = scaledNear(scale);
  const box = form.getBoundingClientRect();
  const parent = panel.getBoundingClientRect();
  const input = getComputedStyle(field);
  const island = getComputedStyle(form);
  return [
    [input.resize === "none", "composer must not expose a native resize handle"],
    [near(Number.parseFloat(island.borderRadius), 18), "floating island radius must match 18px"],
    [box.width <= 760 + 1, "floating island must stay within the 760px reading column"],
    [near(parent.bottom - box.bottom, 20), "composer bottom inset must match 20px"],
    [field.scrollHeight <= field.clientHeight + 1, "resting field must not scroll"],
    [send.getBoundingClientRect().height >= 28, "send pill must remain comfortably clickable"],
    [near(Number.parseFloat(getComputedStyle(toolbar).fontSize), 12), "toolbar must preserve the shared 12px caption minimum"],
  ];
}

const setFieldValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;

/** Types lines into the real Composer the way React observes input, then measures after layout. */
async function typeLines(form: HTMLElement, field: HTMLTextAreaElement, lines: number) {
  setFieldValue?.call(field, Array.from({ length: lines }, (_, index) => `第 ${index + 1} 行`).join("\n"));
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  return { height: form.getBoundingClientRect().height, scrolls: field.scrollHeight > field.clientHeight + 1 };
}

/** Drives the real Composer through growth, the scrolling cap, and clearing. */
export async function composerGrowthChecks(): Promise<readonly Check[]> {
  const form = document.querySelector<HTMLElement>(".tl-composer .tl-island");
  const field = form?.querySelector<HTMLTextAreaElement>("textarea");
  if (!form || !field) return [[false, "composer fixture is not ready"]];
  const rest = await typeLines(form, field, 0);
  const four = await typeLines(form, field, 4);
  const twelve = await typeLines(form, field, 12);
  const cleared = await typeLines(form, field, 0);
  return [
    [!four.scrolls && four.height > rest.height + 10, "composer field must grow with multiline input"],
    [twelve.scrolls && twelve.height >= four.height, "composer field must cap height and scroll past max lines"],
    [Math.abs(cleared.height - rest.height) <= 1.5, "composer must return to its resting height when cleared"],
  ];
}
