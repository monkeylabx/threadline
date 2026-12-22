# V35 Desktop Prototype Handoff

## Identity

- Issue: https://github.com/monkeylabx/threadline/issues/453
- Workstream: product prototype (`docs/prototype/`)
- Branch: `agent/453-v35-prototype`
- Base commit: `b2fb095` (`origin/main`)
- Head commit: recorded on `agent/453-v35-prototype` (this commit)

## Outcome

- Completed:
  - Extracted the approved V35 desktop shell into modular ES modules and scoped offline CSS under `docs/prototype/v35/` without editing `docs/prototype/app.js` or `docs/prototype/styles.css`.
  - Updated `docs/prototype/entry-route.js` so default desktop entries (`""`, `?screen=channel`, `?viewport=desktop`, `?ui=v33`, `?ui=v35`) open V35 (`prototype=v35&ui=v35`) while preserving explicit `?ui=v34`, `test/composer.html`, historical exploration routes (`artifact`, `private-publish`, `classic`, `im-agent-fusion`), domain deep links (`?screen=...`), `?modal=task`, and narrow-viewport routing (`<= 720px` -> `mobile/index.html`).
  - Implemented the user-approved V35 visual & interaction design: compact 232px collapsible left sidebar (no 52px topbar, `[北] 北辰科技` with crisp rotating SVG chevron and org popover without `+`, 3-tab segmented switcher `消息 / 工作 / 待办` with live pending count, section-header `+` for channels/DMs/local drafts, 2-line non-truncated Work & Todo rows without stripped trailing ticket numbers, and pure transparent zero-hover Proposal C bottom user row), centered 760px right panes (`消息` with Proposal C Floating Command Island, `消息 / 交给 Agent` toggle, explicit context scope banner, and contextual approval sheet; `工作` with collapsible Diff artifact and explicit `发布到频道` popover; `待办` with clean document flow, single path/file list card, and bottom unified decision bar), and Light/Dark (`?theme=dark`) support.
  - Added deterministic hermetic tests in `docs/prototype/v35/state.test.mjs` and updated `docs/prototype/entry-route.test.mjs` (10/10 passing).
  - Updated `docs/prototype/README.md` with V35 as the current confirmed desktop baseline.
  - Removed temporary `.worktrees/430-preview` worktree.
- Not completed (explicitly out of scope for this task):
  - Syncing `packages/design-tokens/` semantic tokens and regenerating `docs/prototype/generated/*`.
  - Syncing the V35 shell and Floating Command Island into `apps/desktop/`.
  - Production IM, runtime, connector, or local file operations (all prototype state is in memory).
- Acceptance status: automated tests, workspace checks, design-token verification, and live built-in browser verification (desktop light/dark, interactive flows, single-press Escape with focus restoration, `test/composer.html` `PASS 100%`, and mobile redirect) all passed with 0 console errors and 0 failed network requests.

## Changed Surfaces

- Owned paths:
  - `docs/prototype/entry-route.js`
  - `docs/prototype/entry-route.test.mjs`
  - `docs/prototype/index.html` (+5/-1 mount lines only; `app.js` and `styles.css` untouched)
  - `docs/prototype/README.md`
  - `docs/prototype/handoff-v35.md`
  - `docs/prototype/v35/fixtures.js`
  - `docs/prototype/v35/state.js`
  - `docs/prototype/v35/render-shared.js`
  - `docs/prototype/v35/render-sidebar.js`
  - `docs/prototype/v35/render-messages.js`
  - `docs/prototype/v35/render-work-todo.js`
  - `docs/prototype/v35/boot.js`
  - `docs/prototype/v35/tokens.css`
  - `docs/prototype/v35/v35.css`
  - `docs/prototype/v35/state.test.mjs`
- Contract changes: none.
- Migration changes: none.
- Generated or lockfile changes required from Integration Owner: none.

## Verification

```text
node --check docs/prototype/entry-route.js                  # passed
for f in docs/prototype/v35/*.js; do node --check "$f"; done # passed (7 files)
node --test docs/prototype/entry-route.test.mjs docs/prototype/v35/state.test.mjs  # 10/10 passed
node packages/design-tokens/scripts/design-tokens.mjs verify # Verified schema invariants, contrast, generated outputs, and examples.
node scripts/workspace.mjs verify                            # workspace structure ok (52 required surfaces)
git diff --check                                             # passed
```

Live browser verification (`http://127.0.0.1:4175/`):

- Desktop `1360x840` default entry (`/`): `#v35-root` visible, `#app-shell` hidden, zero horizontal overflow, 0 console errors, 0 failed network requests (50/50 HTTP 200).
- Visual parity confirmed via screenshot inspection: compact sidebar, crisp SVG org chevron, padded segmented tabs, zero-hover transparent bottom user row, bordered `待审批 · ENG-248` pill, solid `#2563EB` `查看审批` button, rounded Floating Command Island with rounded `:focus-within` ring.
- Interactive flows verified: org popover open + single-press `Escape` dismiss & focus restore; `交给 Agent` explicit scope banner + send attaching `@Atlas` and `已附带 2 条授权上下文`; `待审批 · ENG-248` 344px approval sheet (all 3 paths single-line) + single-press `Escape` dismiss & focus restore; `工作` 2-line sidebar + collapsible Diff card + local-only draft; `待办` 2-line sidebar (no trailing ticket IDs) + `批准一次` live-updating `待办 2` -> `待办 1` and moving item to `已处理`; dark mode (`?theme=dark`).
- Backward compatibility verified:
  - `http://127.0.0.1:4175/test/composer.html`: `PASS 100%: rest=78 toolbar=32, eight=195, cap=197 scrolls=true, cleared=78`.
  - Mobile `390x844` at `/`: auto-redirected to `mobile/index.html?view=messages`.

## AI-Auditable Metrics (`docs/agents/ai-auditable-coding.md`)

Manual counts via Node line/function inspection (excluding blank lines and `//` or `/*` comments):

| File | Role | Non-comment lines | Functions | Max fn lines | Max params | Max est. CC |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `docs/prototype/entry-route.js` | Entry routing policy | 19 | 1 | 19 | 1 | 9 |
| `docs/prototype/v35/state.js` | Pure in-memory state & invariants | 175 | 10 | 23 | 3 | 7 |
| `docs/prototype/v35/render-shared.js` | Shared HTML escape & traffic-light helpers | 27 | 3 | 9 | 1 | 2 |
| `docs/prototype/v35/render-sidebar.js` | Pure sidebar HTML renderer | 162 | 6 | 47 | 2 | 3 |
| `docs/prototype/v35/render-messages.js` | Pure Messages & Island renderer | 131 | 5 | 36 | 2 | 3 |
| `docs/prototype/v35/render-work-todo.js` | Pure Work & Todo renderer | 187 | 8 | 38 | 2 | 3 |
| `docs/prototype/v35/boot.js` | DOM mount & event delegation | 160 | 10 | 31 | 4 | 9 |
| `docs/prototype/v35/fixtures.js` | Declarative demo fixtures & SVG table (§7) | 214 | 0 | — | — | — |
| `docs/prototype/v35/tokens.css` | Declarative light/dark CSS tokens (§7) | 90 | 0 | — | — | — |
| `docs/prototype/v35/v35.css` | Scoped offline layout & component CSS | 250 | 0 | — | — | — |
| `docs/prototype/v35/state.test.mjs` | Hermetic unit & render tests | 101 | 0 | — | — | — |
| `docs/prototype/entry-route.test.mjs` | Routing unit tests | 44 | 0 | — | — | — |

- Every new handwritten JS module and function satisfies all project limits (`<= 300` file lines, `<= 11` functions, `<= 60` function lines, `<= 40` statements, `<= 10` cyclomatic complexity, `<= 15` cognitive complexity, `<= 3` nesting depth, `<= 5` parameters).
- Documented scoped exceptions (§7–8):
  - `docs/prototype/index.html` is a legacy 804-line HTML entry file; this task adds 4 net lines (`+5/-1`) solely to link `./v35/v35.css`, mount `<div id="v35-root">`, apply the anti-FOUC `.v35-active` class, and load `./v35/boot.js`. `docs/prototype/app.js` (851 lines) and `docs/prototype/styles.css` (1579 lines) are untouched. Owner: `monkey-lab-x`. Removal condition: retire legacy inline V34/historical shell sections once Desktop migration no longer references them.
  - Total new lines across the change set exceed 800 only when combining handwritten JS modules (~861 lines including `entry-route.js` and 6 cohesive V35 modules), offline CSS (~340 lines split into `tokens.css` + `v35.css`), declarative demo fixtures/SVGs (`fixtures.js`, 214 lines, §7), tests (145 lines), and documentation. Splitting the V35 shell across multiple PRs before activation would leave an unused or broken default entry; keeping `v35/` isolated under a single directory makes the entire change independently revertable via `entry-route.js`. Owner: `monkey-lab-x`. Compensating evidence: 10 deterministic tests + end-to-end browser verification + 0 edits to legacy JS/CSS.

## Security And Data

- Permissions or trust-boundary impact: none. Prototype runs strictly in browser memory with zero network calls, zero local filesystem access, and zero runtime execution.
- Message, file, prompt, token, or key handling impact: all rendered user/draft/fixture strings pass through `escapeHtml` (verified by XSS regression test in `state.test.mjs`). Product boundaries are preserved in UI semantics: Agent mode displays explicit scoped context (`仅授权最近 2 条消息给 Atlas`), private work drafts never auto-publish to channels, and approvals require explicit confirmation.
- Logging and telemetry review: no logging or telemetry added.

## Risks And Decisions

- Known risks:
  - V35 color tokens live temporarily in `docs/prototype/v35/tokens.css` so `packages/design-tokens/` and `docs/prototype/generated/*` remain untouched within this task's ownership boundary. They will drift only if not synced in the follow-up Design Tokens task.
  - `docs/prototype/tools/accessibility-audit.cjs` was not run because pinned local `CHROME_PATH` / `CHROMEDRIVER_PATH` and external `axe-core` were not installed in this environment; manual keyboard Escape/focus-restoration and visual checks were executed in the built-in browser instead.
- Failed approaches worth preserving:
  - Initial `.v35-root button` reset had specificity `(0, 1, 1)` which shadowed single-class button styles `(0, 1, 0)`; fixed with zero-specificity `:where(.v35-root) :where(button)`.
  - Initial `Escape` listener on `#v35-root` failed after `rerender()` replaced `innerHTML` and reset focus to `document.body`; fixed with a `document`-level `Escape` listener and opener-selector focus restoration.
- ADR or follow-up required: no ADR required; follow-up tasks needed for Design Tokens sync and Desktop implementation.

## Next

- Issues unblocked: Design Tokens V35 alignment and Desktop V35 shell/composer implementation.
- Blocking condition and owner, if any: maintainer review and PR squash merge for `#453` (`monkey-lab-x`).
- Recommended next task:
  1. Sync V35 surface/accent/island tokens into `packages/design-tokens/` and regenerate `docs/prototype/generated/*` + Desktop token outputs.
  2. Implement the V35 sidebar, Work/Todo views, and Floating Command Island composer in `apps/desktop/`.
