import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("./entry-route.js", import.meta.url), "utf8");
const resolveEntry = runInNewContext(`${source}\nresolvePrototypeEntry;`, { URLSearchParams });

test("default desktop entries select the confirmed V35 shell", () => {
  for (const search of ["", "?screen=channel", "?viewport=desktop", "?ui=v33", "?ui=v35"]) {
    const params = resolveEntry(search);
    assert.equal(params.get("screen"), "channel");
    assert.equal(params.get("prototype"), "v35");
    assert.equal(params.get("ui"), "v35");
  }
});

test("explicit V34 links retain the V34 two-pane route for composer geometry tests", () => {
  const bare = resolveEntry("?ui=v34");
  assert.equal(bare.get("screen"), "channel");
  assert.equal(bare.get("prototype"), "im-agent-fusion");
  assert.equal(bare.get("variant"), "A");
  assert.equal(bare.get("ui"), "v34");

  const composerQuery = "?viewport=desktop&screen=channel&prototype=im-agent-fusion&variant=A&ui=v34";
  assert.equal(resolveEntry(composerQuery).toString(), new URLSearchParams(composerQuery).toString());
});

test("explicit historical prototypes retain their route and variant", () => {
  for (const search of [
    "?prototype=artifact&variant=B&screen=task-result",
    "?prototype=private-publish&variant=C",
    "?prototype=im-agent-fusion&variant=B",
    "?prototype=classic&screen=channel",
  ]) assert.equal(resolveEntry(search).toString(), new URLSearchParams(search).toString());
});

test("domain deep links and task modal remain available", () => {
  for (const search of ["?screen=approvals", "?screen=tasks", "?screen=admin", "?screen=channel&modal=task", "?view=channel"]) {
    assert.equal(resolveEntry(search).toString(), new URLSearchParams(search).toString());
  }
});

test("default selection retains unrelated parameters and is idempotent", () => {
  const first = resolveEntry("?viewport=desktop&nav=todo&theme=dark&review=local");
  assert.equal(first.get("viewport"), "desktop");
  assert.equal(first.get("nav"), "todo");
  assert.equal(first.get("theme"), "dark");
  assert.equal(first.get("review"), "local");
  assert.equal(resolveEntry(first.toString()).toString(), first.toString());
});
